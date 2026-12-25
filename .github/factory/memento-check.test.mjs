// Tests of memento-check.mjs. Run: node --test .github/factory/ (needs git and plain-parser on the PATH)
//
// Each test makes a temporary git repository with a small memento, changes it, runs memento-check on the change
// and checks its result (the JSON of --json and the exit code).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'memento-check.mjs');

const FILES = {
  'factory.yaml': 'spec: memento/app.plain\n',
  '.gitignore': 'memento/plain_module/\n',
  'memento/config.yaml': 'tests-folder: tests\ntemplate-dir: template\nbuild-dest: ../src\n',
  'memento/app.plain': `---
description: The app.
imports:
  - stack
---

***definitions***

- :Item: is a thing with a name.

- :ItemSchema: is defined by [resources/item.schema.json](resources/item.schema.json).

***implementation reqs***

- Items live in memory, as described in [impl](resources/impl.md).

- :UnitTests: run with [run_tests.sh](test_scripts/run_tests.sh).

***test reqs***

- Tests call the app over HTTP.

***functional specs***

# add-item
\`POST /items\` adds an :Item:.
- The name is required.

# list-items
\`GET /items\` lists the :Item: items.
`,
  'memento/template/stack.plain': `***definitions***

- :App: is the web app.

***implementation reqs***

- Node.js with Express.

***test reqs***

- Vitest.
`,
  'memento/tests/app/add-item.plain': `---
module: app
func_id: add-item
---

***conformance tests***

# add-one
Adding an item returns 201.

***acceptance tests***
`,
  'memento/tests/app/list-items.plain': `---
module: app
func_id: list-items
---

***conformance tests***

# list-empty
Listing with no items returns an empty list.

***acceptance tests***
`,
  'memento/resources/item.schema.json': '{"type":"object"}\n',
  'memento/resources/impl.md': 'Use a Map.\n',
  'memento/test_scripts/run_tests.sh': '#!/bin/bash\necho run\n',
};

function git(dir, ...args) {
  return execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { cwd: dir, encoding: 'utf8' });
}

// A repository with the memento above in its first commit.
function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'memento-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  for (const [file, text] of Object.entries(FILES)) write(dir, file, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'base');
  return dir;
}

function write(dir, file, text) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

function edit(dir, file, from, to) {
  const text = readFileSync(path.join(dir, file), 'utf8');
  assert.ok(text.includes(from), `${file} has no ${JSON.stringify(from)}`);
  writeFileSync(path.join(dir, file), text.replace(from, to));
}

function remove(dir, file) {
  rmSync(path.join(dir, file));
}

// Runs memento-check in the repository; returns its exit code, output and JSON result.
function check(dir, ...args) {
  const json = path.join(dir, '..', `${path.basename(dir)}.json`);
  rmSync(json, { force: true });
  const run = spawnSync('node', [TOOL, ...args, '--json', json], { cwd: dir, encoding: 'utf8' });
  const result = existsSync(json) ? JSON.parse(readFileSync(json, 'utf8')) : null;
  rmSync(json, { force: true });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr, result };
}

function counts(result) {
  const f = result.functionalities;
  return { new: f.new, changed: f.changed, deleted: f.deleted, tests: f.tests };
}

function passes(run) {
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.deepEqual(run.result.violations, []);
}

// The check fails with one violation for each pattern, in any order.
function fails(run, patterns) {
  assert.equal(run.code, 1, run.stdout + run.stderr);
  const violations = [...run.result.violations];
  assert.equal(violations.length, patterns.length, violations.join('\n'));
  for (const pattern of patterns) {
    const i = violations.findIndex((v) => pattern.test(v));
    assert.ok(i >= 0, `no violation matches ${pattern}:\n${violations.join('\n')}`);
    violations.splice(i, 1);
  }
}

function testFile(func, scenario) {
  return `---\nmodule: app\nfunc_id: ${func}\n---\n\n***conformance tests***\n\n# ${scenario}\nIt works.\n\n***acceptance tests***\n`;
}

const NO_CHANGE = { new: [], changed: [], deleted: [], tests: [] };
const LIST_ITEMS = '# list-items\n`GET /items` lists the :Item: items.\n';

// Allowed changes

test('no change passes', (t) => {
  const run = check(repo(t));
  passes(run);
  assert.deepEqual(counts(run.result), NO_CHANGE);
  assert.deepEqual(run.result.resources, []);
});

test('a new functionality with its test plain file passes and is counted', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', LIST_ITEMS, `${LIST_ITEMS}\n# count-items\nThe page shows the number of items.\n`);
  write(dir, 'memento/tests/app/count-items.plain', testFile('count-items', 'count'));
  const run = check(dir);
  passes(run);
  assert.deepEqual(counts(run.result), { ...NO_CHANGE, new: ['app:count-items'] });
});

test('changed definitions, and new, changed and deleted functionalities and tests pass', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', 'is a thing with a name.', 'is a thing with a name and a size.');
  edit(dir, 'memento/app.plain', '- The name is required.', '- The name and the size are required.');
  edit(dir, 'memento/app.plain', LIST_ITEMS, '# find-item\n`GET /items/<name>` returns one :Item:.\n');
  remove(dir, 'memento/tests/app/list-items.plain');
  edit(dir, 'memento/tests/app/add-item.plain', 'returns 201.', 'returns 201 with the size.');
  write(dir, 'memento/tests/app/find-item.plain', testFile('find-item', 'find'));
  const run = check(dir);
  passes(run);
  assert.deepEqual(counts(run.result), { new: ['app:find-item'], changed: ['app:add-item'], deleted: ['app:list-items'], tests: ['app:add-item'] });
  assert.deepEqual(run.result.definitions, { added: 1, removed: 1 });
});

test('a change of tests alone is counted as tests, not as a changed functionality', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/tests/app/list-items.plain', 'returns an empty list.', 'returns `[]`.');
  const run = check(dir);
  passes(run);
  assert.deepEqual(counts(run.result), { ...NO_CHANGE, tests: ['app:list-items'] });
});

test('the same change between two commits gives the same result', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', '- The name is required.', '- The name is required and unique.');
  git(dir, 'commit', '-qam', 'change');
  const run = check(dir, '--base', 'HEAD~1', '--head', 'HEAD');
  passes(run);
  assert.deepEqual(counts(run.result), { ...NO_CHANGE, changed: ['app:add-item'] });
});

// Only the content counts, not the files

test('a changed description in the frontmatter passes', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', 'description: The app.', 'description: The app, with items.');
  const run = check(dir);
  passes(run);
  assert.deepEqual(counts(run.result), NO_CHANGE);
});

test('an implementation req moved to the imported module passes', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', '- Items live in memory, as described in [impl](resources/impl.md).\n\n', '');
  edit(dir, 'memento/template/stack.plain', '- Node.js with Express.', '- Node.js with Express.\n\n- Items live in memory, as described in [impl](../resources/impl.md).');
  passes(check(dir));
});

test('reordered or re-wrapped reqs pass', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain',
    '- Items live in memory, as described in [impl](resources/impl.md).\n\n- :UnitTests: run with [run_tests.sh](test_scripts/run_tests.sh).',
    '- :UnitTests: run with [run_tests.sh](test_scripts/run_tests.sh).   \n\n- Items live in memory, as described in [impl](resources/impl.md).');
  passes(check(dir));
});

test('a functionality in a new module of the base chain passes and is counted', (t) => {
  const dir = repo(t);
  write(dir, 'memento/extra.plain', '---\nimports:\n  - stack\n---\n\n***functional specs***\n\n# export-items\n`GET /items.csv` exports all items as CSV.\n');
  write(dir, 'memento/tests/extra/export-items.plain', testFile('export-items', 'export').replace('module: app', 'module: extra'));
  edit(dir, 'memento/app.plain', 'imports:\n  - stack\n', 'imports:\n  - stack\nbase:\n  - extra\n');
  const run = check(dir);
  passes(run);
  assert.deepEqual(counts(run.result), { ...NO_CHANGE, new: ['extra:export-items'] });
});

test('files that git ignores are left out', (t) => {
  const dir = repo(t);
  write(dir, 'memento/plain_module/code/app.js', 'console.log(1);\n');
  passes(check(dir));
});

// Files that are not part of the memento

test('a changed config.yaml fails, even when the content stays the same', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/config.yaml', 'build-dest: ../src', 'build-dest: ../dist');
  fails(check(dir), [/^memento\/config\.yaml: changed, but it is not part of the memento/]);
});

test('a changed test script that only config.yaml names fails', (t) => {
  const dir = repo(t);
  write(dir, 'memento/test_scripts/prepare.sh', '#!/bin/bash\necho prepare\n');
  edit(dir, 'memento/config.yaml', 'tests-folder: tests', 'tests-folder: tests\nprepare-environment-script: test_scripts/prepare.sh');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'script');
  edit(dir, 'memento/test_scripts/prepare.sh', 'echo prepare', 'echo prepare more');
  fails(check(dir), [/^memento\/test_scripts\/prepare\.sh: changed, but it is not part of the memento/]);
});

test('a new file that nothing links to fails', (t) => {
  const dir = repo(t);
  write(dir, 'memento/notes.md', 'Some notes.\n');
  fails(check(dir), [/^memento\/notes\.md: new, but it is not part of the memento/]);
});

test('a changed file outside the memento folder fails', (t) => {
  const dir = repo(t);
  write(dir, 'src/app.js', 'console.log(1);\n');
  write(dir, 'factory.yaml', 'spec: memento/app.plain\n# a comment\n');
  fails(check(dir), [/^factory\.yaml: changed/, /^src\/app\.js: new/]);
});

// Resources

test('a new resource linked from a definition passes', (t) => {
  const dir = repo(t);
  write(dir, 'memento/resources/size.md', 'Sizes are S, M and L.\n');
  edit(dir, 'memento/app.plain', '- :Item: is a thing with a name.', '- :Item: is a thing with a name and a [size](resources/size.md).');
  const run = check(dir);
  passes(run);
  assert.deepEqual(run.result.resources, [{ file: 'resources/size.md', kind: 'new' }]);
});

test('a new resource linked from a functional spec passes', (t) => {
  const dir = repo(t);
  write(dir, 'memento/resources/item.json', '{"name":"a"}\n');
  edit(dir, 'memento/app.plain', '- The name is required.', '- The name is required, as in [item](resources/item.json).');
  const run = check(dir);
  passes(run);
  assert.deepEqual(run.result.resources, [{ file: 'resources/item.json', kind: 'new' }]);
  assert.deepEqual(counts(run.result), { ...NO_CHANGE, changed: ['app:add-item'] });
});

test('a changed resource of a definition passes', (t) => {
  const dir = repo(t);
  write(dir, 'memento/resources/item.schema.json', '{"type":"object","required":["name"]}\n');
  const run = check(dir);
  passes(run);
  assert.deepEqual(run.result.resources, [{ file: 'resources/item.schema.json', kind: 'changed' }]);
});

test('a resource deleted together with its link passes', (t) => {
  const dir = repo(t);
  remove(dir, 'memento/resources/item.schema.json');
  edit(dir, 'memento/app.plain', '- :ItemSchema: is defined by [resources/item.schema.json](resources/item.schema.json).\n\n', '');
  const run = check(dir);
  passes(run);
  assert.deepEqual(run.result.resources, [{ file: 'resources/item.schema.json', kind: 'deleted' }]);
});

test('a new resource that is not text fails', (t) => {
  const dir = repo(t);
  write(dir, 'memento/resources/logo.png', 'PNG\0\0binary');
  edit(dir, 'memento/app.plain', '- :Item: is a thing with a name.', '- :Item: is a thing with a name, shown with the [logo](resources/logo.png).');
  fails(check(dir), [/resources\/logo\.png: new resource that is not a text file/]);
});

test('a changed resource of an implementation req fails', (t) => {
  const dir = repo(t);
  write(dir, 'memento/resources/impl.md', 'Use a Map, keyed by name.\n');
  fails(check(dir), [/resources\/impl\.md: changed, but an implementation req or a test req links to it/]);
});

test('a changed test script fails', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/test_scripts/run_tests.sh', 'echo run', 'echo run all');
  fails(check(dir), [/test_scripts\/run_tests\.sh: changed/]);
});

// Changes that fail

test('a changed implementation req fails', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', '- Items live in memory', '- Items live in a database');
  fails(check(dir), [/^implementation reqs: added or changed: - Items live in a database/, /^implementation reqs: removed or changed: - Items live in memory/]);
});

test('a changed test req in the imported module fails', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/template/stack.plain', '- Vitest.', '- Jest.');
  fails(check(dir), [/^test reqs: added or changed: - Jest\./, /^test reqs: removed or changed: - Vitest\./]);
});

test('an imported module that brings implementation reqs fails', (t) => {
  const dir = repo(t);
  write(dir, 'memento/template/db.plain', '***implementation reqs***\n\n- Items are stored in PostgreSQL.\n');
  edit(dir, 'memento/app.plain', '  - stack', '  - stack\n  - db');
  fails(check(dir), [/^implementation reqs: added or changed: - Items are stored in PostgreSQL\./]);
});

test('a memento that plain-parser cannot read fails', (t) => {
  const dir = repo(t);
  edit(dir, 'memento/app.plain', LIST_ITEMS, `${LIST_ITEMS}\n# add-item\nA second functionality with the same id.\n`);
  fails(check(dir), [/^plain-parser cannot read the memento/]);
});

// Errors

test('an unknown commit is an error (exit 2)', (t) => {
  const run = check(repo(t), '--base', 'no-such-commit');
  assert.equal(run.code, 2);
  assert.match(run.stderr, /unknown commit: no-such-commit/);
});

test('a wrong argument is an error (exit 2)', (t) => {
  const run = check(repo(t), '--nope', 'x');
  assert.equal(run.code, 2);
  assert.match(run.stderr, /usage/);
});
