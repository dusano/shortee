// Finds the branch that a change starts from and goes into.
//
// - The change of an order (an issue that the order desk created) belongs to the custom memento of its user, on the branch
//   custom/user-<ID of the user>. Each order builds on the earlier ones of this user, and main never has any of them.
// - Any other change belongs to the default branch.
//
// For a new change (mode issue), it also prepares the branch of a user:
// - Without a change of the memento on it, it is the same as the default branch. The first order makes it.
// - Otherwise it keeps its memento, and everything else becomes the same as on the default branch, in a commit of its own, so
//   that the factory always works with its current scripts and workflows. Nothing is force-pushed.
//
// Usage: node base-branch.mjs <issue> <mode of the gate>   (in a checkout of the run's commit with all branches)
// Writes `branch` and, for the mode issue, `commit`, where the change starts, to GITHUB_OUTPUT.
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT, GITHUB_SHA, ORDER_DESK_APP, DEFAULT_BRANCH.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from './gate.mjs';
import { orderDeskIn, same } from './turn.mjs';

export const customBranch = (user) => `custom/user-${user}`;

// The ID of the user of an order; empty for an issue that is not an order. Throws for an order that does not name its user.
export function orderUser(issue, env = process.env) {
  if (!same(orderDeskIn(env), issue.user.login)) return '';
  // The order desk writes this line first (toIssue in the code of the order desk).
  const user = /^<!-- Shortee order, user ([a-z0-9]{12}) -->\r?\n/.exec(issue.body ?? '')?.[1];
  if (!user) throw new Error(`the order #${issue.number} does not say whose Shortee it is for`);
  return user;
}

const git = (args, env = {}) => execFileSync('git', args, { encoding: 'utf8', env: { ...process.env, ...env } }).trim();

const commitOf = (ref) => {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

// Brings the branch of a user up to date with the commit `main`, and returns its commit.
export function prepare(branch, main) {
  const tip = commitOf(`refs/remotes/origin/${branch}`);
  const memento = path.posix.dirname(git(['show', `${main}:factory.yaml`]).match(/^spec:\s*["']?([^\s"'#]+)/m)[1]);
  const isCustom = tip && git(['rev-list', '-1', tip, `^${main}`, '--', memento]);
  const commit = isCustom ? withMementoOf(tip, main, memento) : main;
  if (commit !== tip) git(['push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`]);
  return commit;
}

// The commit `tip`, or when anything but its memento differs from `main`, a commit on top of it where it does not.
function withMementoOf(tip, main, memento) {
  const dir = mkdtempSync(path.join(tmpdir(), 'base-branch-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
    git(['read-tree', main], env);
    git(['rm', '-r', '-q', '--cached', '--', memento], env);
    git(['read-tree', `--prefix=${memento}/`, `${tip}:${memento}`], env);
    const tree = git(['write-tree'], env);
    if (tree === git(['rev-parse', `${tip}^{tree}`])) return tip;
    const name = 'github-actions[bot]';
    const email = '41898282+github-actions[bot]@users.noreply.github.com';
    return git(
      ['commit-tree', tree, '-p', tip, '-m', 'Bring the factory up to date', '-m', `Everything but ${memento} is now as on the default branch at ${main.slice(0, 7)}.`],
      { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email },
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
}

async function main() {
  const [number, mode] = process.argv.slice(2);
  if (!/^\d+$/.test(number ?? '') || !mode) {
    console.error('usage: base-branch.mjs <issue> <mode>');
    process.exit(2);
  }
  const user = orderUser(await request(`/issues/${number}`));
  const branch = user ? customBranch(user) : process.env.DEFAULT_BRANCH;
  const lines = [`branch=${branch}`];
  if (mode === 'issue') lines.push(`commit=${user ? prepare(branch, process.env.GITHUB_SHA) : process.env.GITHUB_SHA}`);
  console.log(lines.join('\n'));
  appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.log(`::error::${error.message}`);
    process.exit(1);
  });
}
