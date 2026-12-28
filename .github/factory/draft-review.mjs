// Asks the developer to review the pull request with a memento change that the factory may not make itself: requests
// their review, and marks each refused line in the diff.
//
// Usage: node draft-review.mjs <pull request> <commit> <folder>   (the folder holds full.patch and check.json)
// Environment: GH_TOKEN, FACTORY_DEVELOPER, GITHUB_REPOSITORY.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findDeveloper } from './developer.mjs';

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

// The added lines of a patch: [{ path, line, text }], with the line numbers of the new file.
export function addedLines(patch) {
  const added = [];
  let file = null;
  let line = 0;
  let left = 0; // lines of the new file still to come in the hunk
  let old = 0; // and of the old file
  for (const row of patch.split('\n')) {
    if (left > 0 || old > 0) {
      if (row[0] === '+') added.push({ path: file, line, text: row.slice(1) });
      if (row[0] === '+' || row[0] === ' ') { line++; left--; }
      if (row[0] === '-' || row[0] === ' ') old--;
      continue;
    }
    if (row.startsWith('diff --git ')) file = null;
    if (row.startsWith('+++ b/')) file = row.slice(6);
    const m = row.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (m) {
      old = Number(m[1] ?? 1);
      line = Number(m[2]);
      left = Number(m[3] ?? 1);
    }
  }
  return added;
}

// Where the refused additions start in the diff. (A removed or changed item without a line of its own has no mark: the
// comment of the hand-over lists every one.)
export function marks(patch, violations) {
  const added = addedLines(patch);
  const used = new Set();
  const found = [];
  for (const violation of violations) {
    const m = violation.match(/^(implementation reqs|test reqs): added or changed: (.*)$/s);
    if (!m) continue;
    const at = added.findIndex((a, i) => !used.has(i) && a.path?.endsWith('.plain') && /^- /.test(a.text) && oneLine(m[2]).startsWith(oneLine(a.text)));
    if (at === -1) continue;
    used.add(at);
    const kind = m[1] === 'test reqs' ? 'test requirement' : 'implementation requirement';
    found.push({ path: added[at].path, line: added[at].line, side: 'RIGHT', body: `The factory may not add or change this ${kind} itself: your approval decides.` });
  }
  return found;
}

export async function askForReview(pr, commit, folder, env, fetcher = fetch) {
  const post = async (route, body) => {
    const res = await fetcher(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/pulls/${pr}/${route}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${route}: ${res.status} ${await res.text()}`);
  };
  // Both are a help for the developer, who is also assigned to the issue: an error here never stops the hand-over.
  const attempt = async (what, action) => {
    try {
      await action();
    } catch (err) {
      console.log(`::warning::Cannot ${what} pull request #${pr}: ${err.message.replace(/\s+/g, ' ')}`);
    }
  };
  const comments = marks(readFileSync(path.join(folder, 'full.patch'), 'utf8'), JSON.parse(readFileSync(path.join(folder, 'check.json'), 'utf8')).violations);
  if (comments.length) await attempt('mark the refused lines of', () => post('reviews', { commit_id: commit, event: 'COMMENT', comments }));
  const developer = await findDeveloper(env, fetcher);
  if (developer) await attempt('ask for a review of', () => post('requested_reviewers', { reviewers: [developer] }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await askForReview(...process.argv.slice(2, 5), process.env);
}
