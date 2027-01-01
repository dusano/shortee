// Tests of what happens when an issue is closed: close-pull.mjs, gate.mjs and status.mjs, with a stand-in for the GitHub API.
// Run: node --test .github/factory/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHA = 'a'.repeat(40);

// Runs a script of the factory; returns its outputs and the changes it asked GitHub for.
function run(t, script, args, world = {}, event) {
  const dir = mkdtempSync(path.join(tmpdir(), 'close-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = (name) => path.join(dir, name);
  const w = { state: 'closed', labels: ['factory:build'], pull: true, repo: 'o/r', reason: 'not_planned', merged: [], author: 'eva', ...world };
  writeFileSync(file('mock.mjs'), `
    import { appendFileSync } from 'node:fs';
    const w = ${JSON.stringify(w)};
    const issue = { number: 65, node_id: 'I_65', title: 'T', state: w.state, state_reason: w.reason, user: { login: w.author }, labels: w.labels.map((name) => ({ name })) };
    const pull = { number: 66, body: '<!-- factory-issue: 65 -->', head: { ref: 'factory/issue-65', sha: '${SHA}', repo: { full_name: w.repo } } };
    globalThis.fetch = async (url, init = {}) => {
      const p = url.replace('https://api.github.com/repos/o/r', '');
      const method = init.method ?? 'GET';
      if (p.endsWith('/graphql')) {
        appendFileSync(${JSON.stringify(file('log'))}, 'GRAPHQL ' + init.body + '\\n');
        return { ok: true, status: 200, json: async () => w.graphql ?? { data: { closeIssue: { issue: { stateReason: 'NOT_PLANNED' } } } } };
      }
      if (method !== 'GET') { appendFileSync(${JSON.stringify(file('log'))}, method + ' ' + p + ' ' + (init.body ?? '') + '\\n'); return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; }
      const answer = [
        [/^\\/issues\\/65$/, issue], [/^\\/pulls\\?state=open/, w.pull ? [pull] : []], [/^\\/pulls\\?state=closed/, w.merged], [/^\\/issues\\/65\\/events/, []],
        [/^\\/issues\\/65\\/comments/, [{ id: 7, body: '<!-- factory-status -->' }]],
        [/^\\/collaborators\\/ana\\/permission/, { role_name: 'triage' }],
        [/^\\/collaborators\\?/, [{ login: 'dev', type: 'User', permissions: { push: true } }]],
      ].find(([re]) => re.test(p))?.[1];
      if (answer === undefined) throw new Error('unexpected ' + p);
      return { ok: true, status: 200, json: async () => answer, text: async () => '' };
    };`);
  for (const name of ['out', 'log']) writeFileSync(file(name), '');
  writeFileSync(file('event.json'), JSON.stringify(event?.payload ?? {}));
  const r = spawnSync('node', [path.join(HERE, script), ...args], {
    encoding: 'utf8',
    // NODE_OPTIONS, so that status.mjs, which close-pull.mjs starts, gets the stand-in too.
    env: { ...process.env, NODE_OPTIONS: `--import ${pathToFileURL(file('mock.mjs')).href}`, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', GITHUB_RUN_ID: '1', ORDER_DESK_APP: 'desk', GITHUB_EVENT_NAME: event?.name ?? '', GITHUB_EVENT_PATH: file('event.json'), GITHUB_OUTPUT: file('out') },
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const out = Object.fromEntries(readFileSync(file('out'), 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { out, log: readFileSync(file('log'), 'utf8'), printed: r.stdout.trim() };
}

test('a closed issue closes its open pull request and stops its jobs', (t) => {
  const { out, log } = run(t, 'close-pull.mjs', ['65']);
  assert.match(log, /^PATCH \/pulls\/66 \{"state":"closed"\}$/m);
  assert.match(log, /^POST \/issues\/66\/comments .*because issue #65 was closed/m);
  assert.match(log, /^PATCH \/issues\/comments\/7 .*pull request #66 was closed without merging/m);
  assert.equal(out.closed, 'true');
  assert.deepEqual(JSON.parse(out.groups), ['factory-issue-65', 'factory-regenerate-factory/issue-65', `factory-regenerate-${SHA}`]);
});

test('an open issue, and one that is being shipped, keep their pull request', (t) => {
  for (const world of [{ state: 'open' }, { labels: ['factory:build', 'factory:ship'] }]) {
    const { out, log } = run(t, 'close-pull.mjs', ['65'], world);
    assert.equal(log, '');
    assert.equal(out.closed, 'false');
  }
});

test('without an open pull request of the factory, only the jobs stop', (t) => {
  for (const world of [{ pull: false }, { repo: 'eve/r' }]) {
    const { out, log } = run(t, 'close-pull.mjs', ['65'], world);
    assert.equal(log, '');
    assert.equal(out.closed, 'true');
    assert.equal(JSON.parse(out.groups).length, 2);
  }
});

const MERGED = { number: 64, merged_at: '2026-01-01', body: '<!-- factory-issue: 65 -->' };

test('closed as completed without a merge: the reason becomes not planned', (t) => {
  const refused = { ...MERGED, merged_at: null };
  const other = { ...MERGED, body: '<!-- factory-issue: 6 -->' };
  for (const world of [{}, { pull: false }, { pull: false, merged: [refused, other] }, { labels: ['factory:build', 'factory:needs-answers'] }]) {
    const { out, log } = run(t, 'close-pull.mjs', ['65'], { reason: 'completed', ...world });
    assert.match(log, /^GRAPHQL .*stateReason: NOT_PLANNED.*"id":"I_65"/m);
    assert.equal(out.closed, 'true');
  }
});

test('the reason stays', (t) => {
  for (const world of [
    { pull: false, merged: [MERGED] },
    { labels: ['factory:build', 'factory:ship'] },
    { labels: [] }, // not an issue of the factory
    { labels: ['factory:needs-developer'] },
    { labels: ['factory:build', 'factory:needs-developer'] },
    { reason: 'duplicate' },
    { reason: 'not_planned' },
    { state: 'open' },
  ]) {
    assert.doesNotMatch(run(t, 'close-pull.mjs', ['65'], { reason: 'completed', ...world }).log, /GRAPHQL/);
  }
});

test('when GitHub refuses the new reason, the rest still happens', (t) => {
  const { out, log } = run(t, 'close-pull.mjs', ['65'], { reason: 'completed', graphql: { errors: [{ message: 'no' }] } });
  assert.match(log, /^PATCH \/pulls\/66 /m);
  assert.equal(out.closed, 'true');
});

test('an order that is live is closed as completed, no other issue', (t) => {
  const order = run(t, 'close-order.mjs', ['65'], { state: 'open', author: 'desk[bot]' });
  assert.equal(order.printed, 'closed');
  assert.equal(order.log, 'PATCH /issues/65 {"state":"closed","state_reason":"completed"}\n');
  for (const world of [{ state: 'open' }, { author: 'desk[bot]' }]) {
    const { printed, log } = run(t, 'close-order.mjs', ['65'], world);
    assert.deepEqual([printed, log], ['', '']);
  }
});

test('the status says for the order desk where the preview is, and why a change was not shipped', (t) => {
  const state = (args) => JSON.parse(run(t, 'status.mjs', args, { state: 'open' }).log.match(/<!-- factory-state (.*?) -->/)[1].replaceAll('\\"', '"'));
  assert.equal(state(['--preview', 'https://x.example', '65', '6', 'success', 'online'])[5].preview, 'https://x.example');
  assert.equal(state(['--if-exists', '--reason', 'outdated', '65', '7', 'escalated', 'not shipped'])[6].reason, 'outdated');
});

test('nothing starts on a closed issue', (t) => {
  const issue = { number: 65, state: 'open', user: { login: 'eva' }, labels: [{ name: 'factory:build' }, { name: 'factory:needs-answers' }] };
  // "Close with comment": the event still says that the issue is open.
  const comment = run(t, 'gate.mjs', [], {}, { name: 'issue_comment', payload: { issue, comment: { id: 9, user: { login: 'eva' } } } });
  assert.equal(comment.out.go, 'false');
  assert.equal(comment.log, '');
  const build = run(t, 'gate.mjs', [], {}, { name: 'issues', payload: { action: 'labeled', label: { name: 'factory:build' }, sender: { login: 'ana' }, issue: { ...issue, state: 'closed' } } });
  assert.equal(build.out.go, 'false');
  assert.match(build.log, /DELETE \/issues\/65\/labels\/factory%3Abuild/);
  assert.match(build.log, /reopen it/);
});

test('the status of a closed issue does not wait for a ship, but still says that it is live', (t) => {
  const waiting = run(t, 'status.mjs', ['--final', '65', '7', 'waiting', 'add the label']).log;
  assert.match(waiting, /the issue is closed/);
  assert.doesNotMatch(waiting, /^POST|add the label/m);
  assert.match(run(t, 'status.mjs', ['--final', '65', '7', 'waiting', 'add the label'], { state: 'open' }).log, /^POST .*add the label/m);
  assert.match(run(t, 'status.mjs', ['--final', '65', '7', 'success', 'live']).log, /^POST .*live/m);
});
