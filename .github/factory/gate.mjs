// The gate of factory-issue: decides whether an event starts a factory run, and which kind.
//
// - The label factory:build on an issue, added by a person who can add labels (the role triage or higher): a run on the
//   issue. That person is the starter.
// - The label factory:ship on an issue: the factory merges its pull request and deploys it. Only the starter can ship;
//   for anyone else, or when there is nothing to ship, the factory removes the label and says why.
// - A comment on an issue that waits for answers (factory:needs-answers): the next round of the triage.
// - A comment on the open pull request of the factory, or on its issue: a revision round.
// - An approval (a review) of the open pull request of the factory, while its issue is with a developer
//   (factory:needs-developer): the factory goes on with exactly the approved commit. Only the developer can approve
//   (developer.mjs).
//
// The comments that count in a round are those of the issue author and of the starter. Anything else ends here without an
// error: people comment for many reasons.
//
// Usage: node gate.mjs   (in a step of the job gate)
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_OUTPUT, MAX_REVISION_ROUNDS,
// FACTORY_DEVELOPER.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assignDeveloper, findDeveloper } from './developer.mjs';
import { handOver, howToApprove } from './hand-over.mjs';
import { LABELS } from './labels.mjs';

export const ROLES_THAT_CAN_LABEL = ['admin', 'maintain', 'write', 'triage'];
export const ROUND_MARKER = '<!-- factory-round';

const env = process.env;
const repo = env.GITHUB_REPOSITORY;

async function request(path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? {} : res.json();
}

async function all(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await request(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

const same = (a, b) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase() && !!a;
const hasLabel = (issue, name) => (issue.labels ?? []).some((l) => (l.name ?? l) === name);

// The repository role of a user: admin, maintain, write, triage, read or none.
export async function roleOf(login) {
  try {
    const p = await request(`/collaborators/${encodeURIComponent(login)}/permission`);
    return p.role_name ?? p.permission ?? 'none';
  } catch {
    return 'none';
  }
}

// Who last added factory:build to the issue. (After an approval, the factory adds it back itself: that does not count.)
export async function starterOf(issue) {
  const events = await all(`/issues/${issue}/events`);
  const added = events.filter((e) => e.event === 'labeled' && e.label?.name === LABELS.build.name && e.actor?.type !== 'Bot');
  return added.length ? (added[added.length - 1].actor?.login ?? '') : '';
}

// The open pull request of the factory for the issue: on its branch in this repository, naming the issue.
export async function factoryPull(issue) {
  const owner = repo.split('/')[0];
  const pulls = await all(`/pulls?state=open&head=${encodeURIComponent(`${owner}:factory/issue-${issue}`)}`);
  return pulls.find((p) => p.head.repo?.full_name === repo && (p.body ?? '').includes(`<!-- factory-issue: ${issue} -->`)) ?? null;
}

// The commits of the pull request by people: work that a new run on the issue would overwrite.
export async function commitsByPeople(pull) {
  const commits = await all(`/pulls/${pull}/commits`);
  return commits.filter((c) => c.author?.login !== 'github-actions[bot]' && c.commit?.author?.name !== 'github-actions[bot]');
}

// The rounds of revision so far: the replies of the factory, on the pull request and on its issue.
export function countRounds(...lists) {
  return lists
    .flat()
    .filter((c) => c.user?.login === 'github-actions[bot]' && (c.body ?? '').startsWith(ROUND_MARKER)).length;
}

async function main() {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const out = { go: 'false', mode: '', issue: '', pr: '', reply: '', starter: '', commit: '', approver: '', reviewed: '' };
  const finish = () => {
    for (const [k, v] of Object.entries(out)) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
    process.exit(0);
  };
  const skip = (why) => {
    console.log(`::notice::${why}`);
    finish();
  };
  const comment = (number, body) => request(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  const go = (fields) => {
    Object.assign(out, { go: 'true' }, fields);
    console.log(`Go: ${JSON.stringify(out)}`);
    finish();
  };

  if (env.GITHUB_EVENT_NAME === 'issues') {
    const issue = event.issue;
    const actor = event.sender.login;
    const label = event.label?.name;

    if (label === LABELS.build.name) {
      const role = await roleOf(actor);
      console.log(`${actor}: ${role}`);
      if (!ROLES_THAT_CAN_LABEL.includes(role)) {
        console.log(`::error::${actor} cannot start the factory on this issue.`);
        process.exit(1);
      }
      // A new run replaces the branch of the pull request: not when a developer worked on it.
      const pull = await factoryPull(issue.number);
      if (pull && (await commitsByPeople(pull.number)).length) {
        await request(`/issues/${issue.number}/labels/${encodeURIComponent(LABELS.build.name)}`, { method: 'DELETE' }).catch(() => {});
        await comment(issue.number, `🚫 **Not started.** Pull request #${pull.number} for this issue has commits by a developer, which a new run would overwrite. To start again from the issue, close the pull request first.`);
        skip(`#${pull.number} has commits by a developer.`);
      }
      go({ mode: 'issue', issue: issue.number, reply: issue.number, starter: actor });
    }

    if (label === LABELS.ship.name) {
      const refuse = async (why) => {
        await request(`/issues/${issue.number}/labels/${encodeURIComponent(LABELS.ship.name)}`, { method: 'DELETE' }).catch(() => {});
        await comment(issue.number, `🚫 **Not shipped.** ${why}`);
        skip(`Not shipped: ${why}`);
      };
      const starter = await starterOf(issue.number);
      if (!hasLabel(issue, LABELS.build.name) || !starter) {
        await refuse(`The factory is not working on this issue: add the label \`${LABELS.build.name}\` first.`);
      }
      if (!same(actor, starter)) {
        await refuse(`Only ${starter}, who started the factory on this issue (with the label \`${LABELS.build.name}\`), can ship it.`);
      }
      if (!ROLES_THAT_CAN_LABEL.includes(await roleOf(actor))) {
        await refuse(`${actor} can no longer add labels in this repository.`);
      }
      const pull = await factoryPull(issue.number);
      if (!pull) await refuse('The factory has no open pull request for this issue yet: wait until its preview is ready.');
      go({ mode: 'ship', issue: issue.number, pr: pull.number, reply: issue.number, starter });
    }
    skip(`The label ${label} starts nothing.`);
  }

  if (env.GITHUB_EVENT_NAME === 'pull_request_review') {
    const actor = event.review.user.login;
    if (event.review.state !== 'approved') skip('Only an approval makes the factory go on.');
    const pr = await request(`/pulls/${event.pull_request.number}`);
    const number = (pr.head.ref.match(/^factory\/issue-(\d+)$/) ?? [])[1];
    if (!number || pr.head.repo?.full_name !== repo || !(pr.body ?? '').includes(`<!-- factory-issue: ${number} -->`)) {
      skip(`#${pr.number} is not a pull request of the factory.`);
    }
    if (pr.state !== 'open') skip(`#${pr.number} is not open.`);
    const issue = await request(`/issues/${number}`);
    if (!hasLabel(issue, LABELS.developer.name)) skip(`Issue #${number} is not with a developer: there is nothing to approve.`);
    const developer = await findDeveloper(env);
    if (!same(actor, developer)) {
      const why = `Only ${developer || 'the developer in the repository variable `FACTORY_DEVELOPER`'} can approve this change for the factory.`;
      // Anyone can review a pull request of a public repository: only the people of this one get an answer.
      if (ROLES_THAT_CAN_LABEL.includes(await roleOf(actor))) await comment(pr.number, `🚫 **The factory does not go on.** ${why}`);
      skip(`${actor} approved #${pr.number}. ${why}`);
    }
    const commit = event.review.commit_id;
    if (commit !== pr.head.sha) {
      await comment(pr.number, `🚫 **The factory does not go on.** You approved \`${commit.slice(0, 7)}\`, but the last commit is \`${pr.head.sha.slice(0, 7)}\`: look at it and approve again.`);
      skip(`#${pr.number} changed after the approval.`);
    }
    // Approved again after the review of the factory found problems with this very commit: the developer overrules it.
    const reviewed = (await all(`/issues/${pr.number}/comments`)).some(
      (c) => c.user?.login === 'github-actions[bot]' && (c.body ?? '').startsWith(`<!-- factory-reviewed ${commit} -->`),
    );
    const starter = await starterOf(number);
    go({ mode: 'approval', issue: number, pr: pr.number, reply: pr.number, starter, commit, approver: actor, reviewed });
  }

  if (env.GITHUB_EVENT_NAME === 'issue_comment') {
    const actor = event.comment.user.login;
    let issue;
    let pull;
    let reply;
    if (event.issue.pull_request) {
      // A comment on a pull request: only the open pull request of the factory, for an issue it still works on.
      const pr = await request(`/pulls/${event.issue.number}`);
      const number = (pr.head.ref.match(/^factory\/issue-(\d+)$/) ?? [])[1];
      if (!number || pr.head.repo?.full_name !== repo) skip(`#${pr.number} is not a pull request of the factory.`);
      if (pr.state !== 'open') skip(`#${pr.number} is not open.`);
      if (!(pr.body ?? '').includes(`<!-- factory-issue: ${number} -->`)) skip(`#${pr.number} is not the pull request of issue #${number}.`);
      issue = await request(`/issues/${number}`);
      pull = pr;
      reply = pr.number;
    } else {
      issue = event.issue;
      reply = issue.number;
    }

    const starter = await starterOf(issue.number);
    if (!same(actor, issue.user.login) && !same(actor, starter)) {
      skip(`${actor} is neither the author of issue #${issue.number} nor the person who started the factory on it.`);
    }

    // An answer to the questions of the factory.
    if (!pull && hasLabel(issue, LABELS.answers.name)) {
      go({ mode: 'issue', issue: issue.number, reply: issue.number, starter });
    }

    if (!hasLabel(issue, LABELS.build.name)) {
      skip(`Issue #${issue.number} has no label ${LABELS.build.name}: the factory handed it over, or was stopped.`);
    }
    pull ??= await factoryPull(issue.number);
    if (!pull) skip(`Issue #${issue.number} has no open pull request of the factory: nothing to revise.`);

    // A revision round, at most MAX_REVISION_ROUNDS per pull request.
    const max = Number(env.MAX_REVISION_ROUNDS ?? 5);
    const since = pull.created_at;
    const rounds = countRounds(
      await all(`/issues/${pull.number}/comments`),
      (await all(`/issues/${issue.number}/comments`)).filter((c) => c.created_at >= since),
    );
    console.log(`Rounds so far: ${rounds} of ${max}`);
    if (rounds >= max) {
      await comment(
        reply,
        handOver({
          author: issue.user.login,
          pr: pull.number,
          assigned: await assignDeveloper(issue.number, env),
          why: `the factory has revised this change ${rounds} times, the most it does for one request.`,
          developer: `${howToApprove(pull.number)}\n\nOr close the pull request and open a new issue.`,
        }),
      );
      await request(`/issues/${issue.number}/labels/${encodeURIComponent(LABELS.build.name)}`, { method: 'DELETE' }).catch(() => {});
      await request(`/issues/${issue.number}/labels`, { method: 'POST', body: JSON.stringify({ labels: [LABELS.developer.name] }) });
      skip(`#${pull.number} had ${rounds} rounds.`);
    }
    // The factory has seen the comment.
    await request(`/issues/comments/${event.comment.id}/reactions`, { method: 'POST', body: JSON.stringify({ content: 'eyes' }) }).catch(() => {});
    go({ mode: 'revision', issue: issue.number, pr: pull.number, reply, starter });
  }

  skip(`The event ${env.GITHUB_EVENT_NAME} starts nothing.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
