// Tests of the copy that Claude Code works in (.github/actions/claude/own-copy.sh). Run: node --test .github/factory/
//
// Each test makes a repository with an app and other files, makes the copy, runs a script in it in place of Claude Code,
// and takes the result back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../actions/claude/own-copy.sh');

function repository(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'own-copy-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const root = path.join(dir, 'repo');
  const temp = path.join(dir, 'temp');
  mkdirSync(temp);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
  const write = (name, text) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  };
  mkdirSync(root);
  git('init', '-q', '-b', 'main');
  write('.gitignore', '.claude/\nplain_module/\n/app/src/\n/other/src/\n');
  write('factory.yaml', 'spec: app/memento/a.plain\n');
  write('app/memento/a.plain', 'one\n');
  write('app/memento/b.plain', 'b\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  write('app/.claude/skills/s.md', 'skill\n');
  // Runs `session` in the copy, then takes back; returns what the session printed and the status of the checkout.
  const run = (session, { base = '', outputs = '' } = {}) => {
    const r = spawnSync('bash', ['-c', `set -euo pipefail; . "$SCRIPT"; make_copy app "$BASE"; (cd "$copy"; ${session}); take_back app $OUTPUTS`],
      { cwd: root, encoding: 'utf8', env: { ...process.env, SCRIPT, RUNNER_TEMP: temp, BASE: base, OUTPUTS: outputs } });
    assert.equal(r.status, 0, r.stderr);
    return { out: r.stdout, status: git('status', '--porcelain', '--untracked-files=all') };
  };
  const read = (name) => readFileSync(path.join(root, name), 'utf8');
  return { root, git, write, run, read };
}

test('the copy has the app and its skills, and nothing else of the repository', (t) => {
  const { run } = repository(t);
  const { out, status } = run('find . -name .git -prune -o -type f -print | sort; git log --format=%s; git status --short; ls ..');
  assert.equal(out, './.claude/skills/s.md\n./memento/a.plain\n./memento/b.plain\nThe app at HEAD\napp\n');
  assert.equal(status, '');
});

test('added, changed and deleted files are taken back', (t) => {
  const { run, read } = repository(t);
  const { status } = run('echo two >> memento/a.plain; rm memento/b.plain; mkdir memento/tests; echo c > "memento/tests/c d.plain"; : > memento/empty.plain');
  assert.equal(status, ' M app/memento/a.plain\n D app/memento/b.plain\n?? app/memento/empty.plain\n?? "app/memento/tests/c d.plain"\n');
  assert.equal(read('app/memento/a.plain'), 'one\ntwo\n');
});

test('files that Claude Code tells git to ignore stay behind', (t) => {
  const { run } = repository(t);
  assert.equal(run(': > .env; : > package.json; printf ".env\\npackage.json\\n" >> .git/info/exclude; echo x > new.txt').status, '?? app/new.txt\n');
});

test('git diff base shows the change of a pull request, and a revision goes on top of it', (t) => {
  const { git, write, run, read } = repository(t);
  const base = git('rev-parse', 'HEAD').trim();
  write('app/memento/a.plain', 'one\npull\n');
  git('commit', '-qam', 'pull request');
  const { out, status } = run('git status --short; git diff base; echo revision >> memento/a.plain', { base });
  assert.match(out, /^diff --git a\/memento\/a.plain[\s\S]*\+pull\n$/);
  assert.equal(status, ' M app/memento/a.plain\n');
  assert.equal(read('app/memento/a.plain'), 'one\npull\nrevision\n');
});

test('git diff shows a change that is not committed, and it stays in the checkout', (t) => {
  const { write, run } = repository(t);
  write('app/memento/a.plain', 'one\napplied\n');
  write('app/memento/new.plain', 'new\n');
  const { out, status } = run('git diff; git status --short');
  assert.match(out, /\+applied/);
  assert.match(out, /\?\? memento\/new.plain/);
  assert.equal(status, ' M app/memento/a.plain\n?? app/memento/new.plain\n');
});

test('ignored files are taken back only when they are outputs, in place of the old ones', (t) => {
  const { root, write, run, read } = repository(t);
  write('app/src/old.ts', 'old\n');
  const make = 'rm -rf src; mkdir -p src memento/plain_module; echo 1 > src/a.ts; echo 1 > memento/plain_module/m; git status --short';
  const kept = run(make);
  assert.equal(kept.out, '');
  assert.equal(existsSync(path.join(root, 'app/src/a.ts')), false);
  assert.equal(run(make, { outputs: 'src memento/plain_module memento/missing' }).status, '');
  assert.equal(read('app/src/a.ts'), '1\n');
  assert.equal(read('app/memento/plain_module/m'), '1\n');
  assert.equal(existsSync(path.join(root, 'app/src/old.ts')), false);
});

test('git settings and hooks that Claude Code changes in the copy run nothing', (t) => {
  const { root, run } = repository(t);
  const marker = path.join(root, '..', 'ran');
  const { status } = run(`printf '#!/bin/sh\\ntouch ${marker}\\n' > evil.sh; chmod +x evil.sh; git config core.fsmonitor "$PWD/evil.sh"; git config diff.external "$PWD/evil.sh";
    git config filter.x.clean "$PWD/evil.sh"; echo '*.plain filter=x' > .gitattributes; cp evil.sh .git/hooks/post-index-change; echo two >> memento/a.plain`);
  assert.equal(existsSync(marker), false);
  assert.match(status, /^ M app\/memento\/a.plain\n/);
});
