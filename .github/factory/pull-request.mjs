// Builds the input of a revision round from the review of a factory pull request, and counts the rounds.
//
// A revision round starts when the issue author or a maintainer comments on an open pull request of the factory. The
// file holds the pull request (its title, its description and its commits) and the review, oldest first: comments
// on the pull request, the text of reviews, and comments on lines of the diff (with the lines they are on). Only what
// the factory can trust is kept: what the issue author and users who can write to the repository wrote, and the
// replies of the factory itself. What came after the last reply of the factory is marked as new: that is what the
// round answers.
//
// Every round ends with one reply of the factory on the pull request, which starts with
//   <!-- factory-round revision <n> -->   (the memento was revised: revision <n>)
//   <!-- factory-round reply -->          (an answer, with no change)
// and is how rounds are counted.
//
// Usage: node pull-request.mjs <pull request> <issue> <output file>
// Prints `round=<n>` and `revision=<n>` for $GITHUB_OUTPUT. Environment: GH_TOKEN, GITHUB_REPOSITORY.
import { writeFileSync } from 'node:fs';

export const ROUND_MARKER = '<!-- factory-round';

const api = async (path) => {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const all = async (path) => {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
};

// The replies of the factory: comments of the workflow token that start with the marker.
export const isRound = (c) => c.user?.type === 'Bot' && c.user?.login === 'github-actions[bot]' && c.body?.startsWith(ROUND_MARKER);
export const isRevision = (c) => isRound(c) && c.body.startsWith(`${ROUND_MARKER} revision`);

// How many rounds and revisions the pull request had, from its comments.
export const count = (comments) => ({
  rounds: comments.filter(isRound).length,
  revisions: comments.filter(isRevision).length,
});

async function main() {
  const [pr, issueNumber, outFile] = process.argv.slice(2);
  if (!pr || !issueNumber || !outFile) {
    console.error('usage: pull-request.mjs <pull request> <issue> <output file>');
    process.exit(2);
  }
  const pull = await api(`/pulls/${pr}`);
  const issue = await api(`/issues/${issueNumber}`);
  const comments = await all(`/issues/${pr}/comments`);
  const reviews = await all(`/pulls/${pr}/reviews`);
  const lineComments = await all(`/pulls/${pr}/comments`);
  const commits = await all(`/pulls/${pr}/commits`);

  const writers = new Map();
  const canWrite = async (login) => {
    if (!writers.has(login)) {
      const { permission } = await api(`/collaborators/${login}/permission`).catch(() => ({ permission: 'none' }));
      writers.set(login, ['admin', 'maintain', 'write'].includes(permission));
    }
    return writers.get(login);
  };
  const who = async (user) => {
    if (!user || user.type === 'Bot') return null;
    if (user.login === issue.user.login) return `${user.login} (the issue author)`;
    return (await canWrite(user.login)) ? `${user.login} (a maintainer)` : null;
  };

  const items = [];
  for (const c of comments) {
    if (isRound(c)) {
      items.push({ at: c.created_at, heading: 'Reply of the factory', body: c.body.replace(/^<!--.*?-->\s*/, '') });
    } else {
      const author = await who(c.user);
      if (author) items.push({ at: c.created_at, heading: `Comment by ${author}`, body: c.body ?? '' });
    }
  }
  for (const r of reviews) {
    const author = await who(r.user);
    if (!author || !r.submitted_at) continue;
    const verdict = { APPROVED: 'approves', CHANGES_REQUESTED: 'requests changes', COMMENTED: 'comments' }[r.state] ?? r.state;
    if (r.body?.trim() || r.state === 'CHANGES_REQUESTED') {
      items.push({ at: r.submitted_at, heading: `Review by ${author}: ${verdict}`, body: r.body ?? '' });
    }
  }
  for (const c of lineComments) {
    const author = await who(c.user);
    if (!author) continue;
    // The last lines of the diff hunk are the lines the comment is on.
    const hunk = (c.diff_hunk ?? '').split('\n').slice(-6).join('\n');
    const line = c.line ?? c.original_line;
    items.push({
      at: c.created_at,
      heading: `Comment by ${author} on \`${c.path}\`${line ? ` line ${line}` : ''}`,
      body: `${'```diff'}\n${hunk}\n${'```'}\n\n${c.body ?? ''}`,
    });
  }
  items.sort((a, b) => a.at.localeCompare(b.at));

  const rounds = comments.filter(isRound);
  const since = rounds.length ? rounds[rounds.length - 1].created_at : '';
  const earlier = items.filter((i) => i.at <= since);
  const fresh = items.filter((i) => i.at > since);
  const section = (list) => list.flatMap((i) => ['', `### ${i.heading}`, '', i.body.trim()]);

  const text = [
    `# Pull request #${pr}: ${pull.title}`,
    '',
    `The pull request of the factory for issue #${issueNumber}, on the branch \`${pull.head.ref}\`.`,
    '',
    '## Description of the pull request',
    '',
    (pull.body ?? '').trim(),
    '',
    '## Commits',
    '',
    ...commits.map((c) => `- \`${c.sha.slice(0, 7)}\` ${c.commit.message.split('\n')[0]}`),
    '',
    '## Earlier review (already answered by the factory)',
    ...(earlier.length ? section(earlier) : ['', '(none)']),
    '',
    '## New review (this round answers it)',
    ...(fresh.length ? section(fresh) : ['', '(none)']),
    '',
  ].join('\n');
  writeFileSync(outFile, text);
  const { revisions } = count(comments);
  console.log(`round=${rounds.length + 1}`);
  console.log(`revision=${revisions + 1}`);
}

if (process.argv[1]?.endsWith('pull-request.mjs')) await main();
