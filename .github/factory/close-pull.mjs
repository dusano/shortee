// Closes the open pull request of the factory for an issue that is closed: nobody waits for it any more.
//
// The job closed of factory-issue runs it when someone closes an issue. A run can be about to open the pull request at that
// moment, so the jobs that open one run it afterwards too: whichever comes last closes the pull request. A ship that is
// refused runs it as well, because of the next rule.
//
// GitHub closes an issue as completed unless the person chooses another reason. When the factory was working on the issue and
// nothing of it was merged, the reason becomes "not planned": "completed" means that the change was made. The order desk shows
// the reason to the user, as done or cancelled. An issue with a developer keeps its reason: they may have solved it themselves.
//
// An issue with the label factory:ship is left alone: the ship merges its pull request, or removes the label when it cannot.
// An issue that is open is left alone too. The branch is kept, so the pull request can be reopened.
//
// Usage: node close-pull.mjs <issue>
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_OUTPUT (gets `closed`: whether the factory stops working on
// the issue; and `groups`: the concurrency groups of the jobs that may still work on it, as JSON).
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { factoryPull, request } from './gate.mjs';
import { LABELS } from './labels.mjs';

const number = process.argv[2];
if (!/^\d+$/.test(number ?? '')) {
  console.error('usage: close-pull.mjs <issue>');
  process.exit(2);
}

const output = (closed, groups = []) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `closed=${closed}\ngroups=${JSON.stringify(groups)}\n`);
};

// Whether a pull request of the factory for the issue was merged.
async function wasMerged() {
  const head = encodeURIComponent(`${process.env.GITHUB_REPOSITORY.split('/')[0]}:factory/issue-${number}`);
  const pulls = await request(`/pulls?state=closed&per_page=100&head=${head}`);
  return pulls.some((p) => p.merged_at && (p.body ?? '').includes(`<!-- factory-issue: ${number} -->`));
}

// The REST API ignores a new reason for an issue that is already closed, so this uses GraphQL.
async function markNotPlanned(id) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: 'mutation($id: ID!) { closeIssue(input: { issueId: $id, stateReason: NOT_PLANNED }) { issue { stateReason } } }',
      variables: { id },
    }),
  });
  const answer = await res.json();
  if (answer.data?.closeIssue?.issue?.stateReason !== 'NOT_PLANNED') throw new Error(JSON.stringify(answer));
}

const issue = await request(`/issues/${number}`);
const has = (label) => issue.labels.some((l) => l.name === label.name);
if (issue.state !== 'closed') {
  console.log(`Issue #${number} is open: its pull request stays open.`);
  output(false);
} else if (has(LABELS.ship)) {
  console.log(`Issue #${number} is closed, but it has the label ${LABELS.ship.name}: the ship decides about its pull request.`);
  output(false);
} else {
  const pull = await factoryPull(number);
  if (pull) {
    await request(`/pulls/${pull.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    console.log(`Closed pull request #${pull.number}.`);
    await request(`/issues/${pull.number}/comments`, {
      method: 'POST',
      body: JSON.stringify({
        body: `⚫ **Closed without merging, because issue #${number} was closed.** The branch \`${pull.head.ref}\` is kept.\n\nTo go on with this change, reopen the issue and this pull request. To start again from the issue, reopen the issue, then remove the label \`${LABELS.build.name}\` if it is there, and add it.`,
      }),
    }).catch((err) => console.log(`::warning::Cannot comment on #${pull.number}: ${err.message}`));
    // ⑦ of its run waited for the merge, which will not come. (status.mjs never fails.)
    const status = path.join(path.dirname(fileURLToPath(import.meta.url)), 'status.mjs');
    spawnSync('node', [status, '--if-exists', number, '7', 'skipped', `pull request #${pull.number} was closed without merging, because the issue was closed`], { stdio: 'inherit' });
  } else {
    console.log(`Issue #${number} has no open pull request of the factory.`);
  }
  // The pull request is closed either way, so a problem here does not stop the rest.
  if (issue.state_reason === 'completed' && has(LABELS.build) && !has(LABELS.developer)) {
    try {
      if (!(await wasMerged())) {
        await markNotPlanned(issue.node_id);
        console.log(`Nothing of issue #${number} was merged: it is now closed as not planned.`);
      }
    } catch (err) {
      console.log(`::warning::Cannot change the reason of issue #${number} to not planned: ${err.message}`);
    }
  }
  // The regeneration runs on the branch, or after an approval on the approved commit.
  output(true, [
    `factory-issue-${number}`,
    `factory-regenerate-factory/issue-${number}`,
    ...(pull ? [`factory-regenerate-${pull.head.sha}`] : []),
  ]);
}
