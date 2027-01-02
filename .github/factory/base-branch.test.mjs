// Tests of where a change starts (base-branch.mjs), with real git repositories and a stand-in for the GitHub API.
// Run: node --test .github/factory/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'base-branch.mjs');
const USER = 'k3v9x0m2q8ta';
const BRANCH = `custom/user-${USER}`;
const ORDER = { number: 65, user: { login: 'desk[bot]' }, body: `<!-- Shortee order, user ${USER} -->\n\`\`\`text\nRed\n\`\`\`\n` };

// GitHub (a bare repository) with a factory, a memento and its test, and the clone of a developer.
function world(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'base-branch-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const github = path.join(dir, 'github.git');
  const clone = path.join(dir, 'clone');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(dir, 'init', '-q', '--bare', '-b', 'main', github);
  git(dir, 'clone', '-q', github, clone);
  git(clone, 'switch', '-q', '-c', 'main');
  // Commits these files (null: deleted) on a branch and pushes it.
  const commit = (branch, files) => {
    git(clone, 'fetch', '-q');
    git(clone, 'switch', '-q', '--detach', `origin/${branch}`);
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(clone, name);
      mkdirSync(path.dirname(file), { recursive: true });
      if (text === null) rmSync(file);
      else writeFileSync(file, text);
    }
    git(clone, 'add', '-A');
    git(clone, 'commit', '-q', '-m', 'change');
    git(clone, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
    return git(clone, 'rev-parse', 'HEAD');
  };
  writeFileSync(path.join(clone, 'factory.yaml'), 'spec: shortee/memento/shortee.plain\ntools:\n  node: "22"\n');
  for (const [name, text] of Object.entries({ 'shortee/memento/shortee.plain': 'v1\n', 'shortee/memento/tests/a.plain': 'a\n', '.github/workflows/w.yml': 'w1\n', 'shortee/README.md': 'r1\n' })) {
    mkdirSync(path.dirname(path.join(clone, name)), { recursive: true });
    writeFileSync(path.join(clone, name), text);
  }
  git(clone, 'add', '-A');
  git(clone, 'commit', '-q', '-m', 'first');
  git(clone, 'push', '-q', 'origin', 'HEAD:refs/heads/main');

  let runs = 0;
  // Runs the script like the job base: in a new checkout of main with all branches.
  const run = (issue, mode = 'issue') => {
    const checkout = path.join(dir, `run${++runs}`);
    git(dir, 'clone', '-q', github, checkout);
    const file = (name) => path.join(dir, `${name}${runs}`);
    writeFileSync(file('out'), '');
    writeFileSync(`${file('mock')}.mjs`, `globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => (${JSON.stringify(issue)}) });`);
    const r = spawnSync('node', ['--import', pathToFileURL(`${file('mock')}.mjs`).href, SCRIPT, '65', mode], {
      cwd: checkout,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', ORDER_DESK_APP: 'desk', DEFAULT_BRANCH: 'main', GITHUB_SHA: git(github, 'rev-parse', 'main'), GITHUB_OUTPUT: file('out') },
    });
    assert.equal(git(checkout, 'status', '--porcelain'), '');
    const out = Object.fromEntries(readFileSync(file('out'), 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split('=')));
    return { ok: r.status === 0, out, printed: r.stdout + r.stderr };
  };
  const head = (branch) => git(github, 'rev-parse', branch);
  const show = (branch, file) => git(github, 'show', `${branch}:${file}`);
  const files = (branch) => git(github, 'ls-tree', '-r', '--name-only', branch).split('\n');
  const hasBranch = () => git(github, 'branch', '--list', BRANCH) !== '';
  return { git, github, commit, run, head, show, files, hasBranch };
}

test('a change that is not an order belongs to main', (t) => {
  const w = world(t);
  const { ok, out } = w.run({ ...ORDER, user: { login: 'eva' } });
  assert.ok(ok);
  assert.deepEqual(out, { branch: 'main', commit: w.head('main') });
  assert.equal(w.hasBranch(), false);
});

test('the first order of a user makes their branch from main', (t) => {
  const w = world(t);
  const { ok, out, printed } = w.run(ORDER);
  assert.ok(ok, printed);
  assert.deepEqual(out, { branch: BRANCH, commit: w.head('main') });
  assert.equal(w.head(BRANCH), w.head('main'));
});

test('without a change of the memento on it, the branch of a user follows main', (t) => {
  const w = world(t);
  w.run(ORDER);
  w.commit('main', { 'shortee/memento/shortee.plain': 'v2\n' });
  assert.equal(w.run(ORDER).out.commit, w.head('main'));
  assert.equal(w.head(BRANCH), w.head('main'));
});

test('the next order builds on the earlier ones', (t) => {
  const w = world(t);
  w.run(ORDER);
  const ordered = w.commit(BRANCH, { 'shortee/memento/shortee.plain': 'mine\n' });
  const { out } = w.run(ORDER);
  assert.deepEqual(out, { branch: BRANCH, commit: ordered });
  assert.equal(w.head(BRANCH), ordered);
  assert.equal(w.show('main', 'shortee/memento/shortee.plain'), 'v1');
});

test('the custom memento stays, and everything else becomes as on main', (t) => {
  const w = world(t);
  w.run(ORDER);
  const ordered = w.commit(BRANCH, { 'shortee/memento/shortee.plain': 'mine\n', 'shortee/memento/tests/a.plain': null, 'shortee/memento/tests/b.plain': 'b\n' });
  w.commit('main', { 'shortee/memento/shortee.plain': 'v2\n', 'shortee/memento/tests/c.plain': 'c\n', '.github/workflows/w.yml': 'w2\n', '.github/new.mjs': 'n\n', 'shortee/README.md': null });
  const { ok, out, printed } = w.run(ORDER);
  assert.ok(ok, printed);
  assert.equal(out.commit, w.head(BRANCH));
  assert.equal(w.git(w.github, 'rev-parse', `${BRANCH}^`), ordered);
  assert.deepEqual(w.files(BRANCH), ['.github/new.mjs', '.github/workflows/w.yml', 'factory.yaml', 'shortee/memento/shortee.plain', 'shortee/memento/tests/b.plain']);
  assert.equal(w.show(BRANCH, 'shortee/memento/shortee.plain'), 'mine');
  assert.equal(w.show(BRANCH, '.github/workflows/w.yml'), 'w2');
  // Nothing more to do the next time.
  assert.equal(w.run(ORDER).out.commit, out.commit);
});

test('a revision and an approval change no branch', (t) => {
  const w = world(t);
  w.run(ORDER);
  const ordered = w.commit(BRANCH, { 'shortee/memento/shortee.plain': 'mine\n' });
  w.commit('main', { '.github/workflows/w.yml': 'w2\n' });
  for (const mode of ['revision', 'approval']) assert.deepEqual(w.run(ORDER, mode).out, { branch: BRANCH });
  assert.equal(w.head(BRANCH), ordered);
});

test('an order that does not name its user starts nothing', (t) => {
  const w = world(t);
  const { ok, out, printed } = w.run({ ...ORDER, body: 'Red' });
  assert.deepEqual([ok, out], [false, {}]);
  assert.match(printed, /::error::.*whose Shortee/);
});
