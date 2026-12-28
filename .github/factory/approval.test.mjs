// Tests of the approval of a refused change: gate.mjs, draft-review.mjs, pull-request.mjs, developer.mjs and
// hand-over.mjs, with a stand-in for the GitHub API. Run: node --test .github/factory/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findDeveloper } from './developer.mjs';
import { addedLines, askForReview, marks } from './draft-review.mjs';
import { comment } from './hand-over.mjs';
import { approvedCommit } from './pull-request.mjs';

const GATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gate.mjs');
const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const BOT = { login: 'github-actions[bot]', type: 'Bot' };

// Runs gate.mjs on an event. `world` is what GitHub answers; returns the outputs and the changes it asked for.
function gate(t, name, event, world = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gate-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const data = {
    head: SHA, state: 'open', labels: ['factory:needs-developer'], comments: [], roles: { dev: 'admin', tia: 'triage' }, pulls: true,
    commits: [{ author: BOT, commit: { author: { name: BOT.login } } }],
    events: [{ event: 'labeled', label: { name: 'factory:build' }, actor: { login: 'ana', type: 'User' } },
      { event: 'labeled', label: { name: 'factory:build' }, actor: BOT }],
    ...world,
  };
  writeFileSync(path.join(dir, 'mock.mjs'), `
    import { appendFileSync } from 'node:fs';
    const w = ${JSON.stringify(data)};
    const pull = { number: 66, state: w.state, body: '<!-- factory-issue: 65 -->', created_at: '2026-01-01', head: { ref: w.ref ?? 'factory/issue-65', sha: w.head, repo: { full_name: 'o/r' } } };
    globalThis.fetch = async (url, init = {}) => {
      const p = url.replace('https://api.github.com/repos/o/r', '');
      const method = init.method ?? 'GET';
      if (method !== 'GET') { appendFileSync(${JSON.stringify(path.join(dir, 'log'))}, method + ' ' + p + ' ' + (init.body ?? '') + '\\n'); return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; }
      const role = p.match(/^\\/collaborators\\/([^/]+)\\/permission/);
      const known = [
        [/^\\/pulls\\/66$/, pull], [/^\\/pulls\\/66\\/commits/, w.commits], [/^\\/pulls\\?/, w.pulls ? [pull] : []],
        [/^\\/issues\\/65$/, { number: 65, user: { login: 'eva' }, labels: w.labels.map((name) => ({ name })) }],
        [/^\\/issues\\/65\\/events/, w.events], [/^\\/issues\\/66\\/comments/, w.comments], [/^\\/assignees\\//, {}],
      ].find(([re]) => re.test(p));
      const answer = role ? { role_name: w.roles[role[1]] ?? 'read' } : known?.[1];
      if (answer === undefined) throw new Error('unexpected ' + p);
      return { ok: true, status: 200, json: async () => answer, text: async () => '' };
    };`);
  writeFileSync(path.join(dir, 'event.json'), JSON.stringify(event));
  writeFileSync(path.join(dir, 'out'), '');
  writeFileSync(path.join(dir, 'log'), '');
  const run = spawnSync('node', ['--import', pathToFileURL(path.join(dir, 'mock.mjs')).href, GATE], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', FACTORY_DEVELOPER: 'dev', GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_OUTPUT: path.join(dir, 'out') },
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const out = Object.fromEntries(readFileSync(path.join(dir, 'out'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { out, log: readFileSync(path.join(dir, 'log'), 'utf8') };
}
const review = (login, commit = SHA, state = 'approved') => ({ review: { state, commit_id: commit, user: { login } }, pull_request: { number: 66 } });

test('the approval of the developer goes on with the approved commit; the starter stays who asked', (t) => {
  const { out, log } = gate(t, 'pull_request_review', review('Dev'));
  assert.deepEqual(out, { go: 'true', mode: 'approval', issue: '65', pr: '66', reply: '66', starter: 'ana', commit: SHA, approver: 'Dev', reviewed: 'false' });
  assert.equal(log, '');
});

test('a second approval of a commit with known problems overrules the review, of another commit does not', (t) => {
  const marker = (sha, user = BOT) => ({ user, body: `<!-- factory-reviewed ${sha} -->\ntext` });
  assert.equal(gate(t, 'pull_request_review', review('dev'), { comments: [marker(SHA)] }).out.reviewed, 'true');
  assert.equal(gate(t, 'pull_request_review', review('dev'), { comments: [marker(OLD)] }).out.reviewed, 'false');
  assert.equal(gate(t, 'pull_request_review', review('dev'), { comments: [marker(SHA, { login: 'eve' })] }).out.reviewed, 'false');
});

test('approvals that start nothing', (t) => {
  const stranger = gate(t, 'pull_request_review', review('eve'));
  assert.equal(stranger.out.go, 'false');
  assert.equal(stranger.log, ''); // no answer to people from outside
  const colleague = gate(t, 'pull_request_review', review('tia'));
  assert.equal(colleague.out.go, 'false');
  assert.match(colleague.log, /Only dev can approve/);
  const old = gate(t, 'pull_request_review', review('dev', OLD));
  assert.equal(old.out.go, 'false');
  assert.match(old.log, /look at it and approve again/);
  for (const world of [{ labels: ['factory:build'] }, { state: 'closed' }, { ref: 'feat/x' }]) {
    const quiet = gate(t, 'pull_request_review', review('dev'), world);
    assert.equal(quiet.out.go, 'false');
    assert.equal(quiet.log, '');
  }
  assert.equal(gate(t, 'pull_request_review', review('dev', SHA, 'commented')).out.go, 'false');
});

test('factory:build does not overwrite the commits of a developer', (t) => {
  const event = { issue: { number: 65, labels: [{ name: 'factory:build' }] }, sender: { login: 'tia' }, label: { name: 'factory:build' } };
  assert.equal(gate(t, 'issues', event).out.go, 'true');
  assert.equal(gate(t, 'issues', event, { pulls: false }).out.go, 'true');
  const stopped = gate(t, 'issues', event, { commits: [{ author: { login: 'dev' }, commit: { author: { name: 'D' } } }] });
  assert.equal(stopped.out.go, 'false');
  assert.match(stopped.log, /DELETE .*factory%3Abuild[\s\S]*has commits by a developer/);
});

const PATCH = `diff --git a/memento/app.plain b/memento/app.plain
--- a/memento/app.plain
+++ b/memento/app.plain
@@ -10,3 +10,7 @@ base:
 
-- Old
+- New with \`lib\`,
+  on two lines.
+
+- ++ odd
 ***test reqs***
 
@@ -30 +34,2 @@
 last
+- Tests use \`x\`.
diff --git a/memento/tests/a.plain b/memento/tests/a.plain
new file mode 100644
--- /dev/null
+++ b/memento/tests/a.plain
@@ -0,0 +1 @@
+- New
`;

test('the refused lines are marked where they are in the new file', () => {
  assert.deepEqual(addedLines(PATCH).map((a) => `${a.path}:${a.line}`), ['memento/app.plain:11', 'memento/app.plain:12', 'memento/app.plain:13', 'memento/app.plain:14', 'memento/app.plain:35', 'memento/tests/a.plain:1']);
  const found = marks(PATCH, [
    'implementation reqs: added or changed: - New with `lib`, on two lines.',
    'implementation reqs: removed or changed: - Old',
    'test reqs: added or changed: - Tests use `x`.',
    'x.sh: new, but it is not part of the memento',
  ]);
  assert.deepEqual(found.map((m) => [m.path, m.line]), [['memento/app.plain', 11], ['memento/app.plain', 35]]);
});

test('the review is requested from the developer, also when the marks fail', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'draft-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(path.join(dir, 'full.patch'), PATCH);
  writeFileSync(path.join(dir, 'check.json'), JSON.stringify({ violations: ['test reqs: added or changed: - Tests use `x`.'] }));
  const sent = [];
  const fetcher = async (url, init = {}) => {
    if (init.method) sent.push([url.split('/').pop(), JSON.parse(init.body)]);
    const ok = !url.endsWith('/reviews');
    return { ok, status: ok ? 200 : 422, json: async () => ({}), text: async () => 'no' };
  };
  await askForReview('66', SHA, dir, { GITHUB_REPOSITORY: 'o/r', FACTORY_DEVELOPER: 'dev' }, fetcher);
  assert.equal(sent[0][1].commit_id, SHA);
  assert.deepEqual(sent[1], ['requested_reviewers', { reviewers: ['dev'] }]);
});

test('findDeveloper: the variable, else the first admin, else nobody', async () => {
  const github = ({ assignable = true, admins = [{ login: 'b', id: 2, type: 'User' }, { login: 'a', id: 1, type: 'User' }] }) => async (url) => {
    const ok = url.includes('/assignees/') ? assignable : !!admins;
    return { ok, status: ok ? 200 : 404, json: async () => admins, text: async () => '' };
  };
  const env = { GITHUB_REPOSITORY: 'o/r', FACTORY_DEVELOPER: '@dev' };
  assert.equal(await findDeveloper(env, github({})), 'dev');
  assert.equal(await findDeveloper(env, github({ assignable: false })), 'a');
  assert.equal(await findDeveloper({ GITHUB_REPOSITORY: 'o/r' }, github({ admins: null })), '');
});

test('the approved commit comes only from the comments of the factory, the last one counts', () => {
  const c = (sha, user = BOT) => ({ user, body: `<!-- factory-approved ${sha} -->\nok` });
  assert.equal(approvedCommit([c(OLD), c(SHA), { user: BOT, body: 'x' }]), SHA);
  assert.equal(approvedCommit([c(SHA, { login: 'eve', type: 'User' })]), '');
});

test('the hand-over leads to the pull request, and after an approval says how to overrule the review', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hand-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(path.join(dir, 'memento.json'), JSON.stringify({ title: 'T' }));
  writeFileSync(path.join(dir, 'check.json'), JSON.stringify({ violations: ['test reqs: added or changed: - X'] }));
  writeFileSync(path.join(dir, 'review.json'), JSON.stringify({ problems: ['P'], notes: [] }));
  const env = { ISSUE: '65', PR: '', AUTHOR: 'eva', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '7' };
  const check = comment('check', dir, { ...env, DRAFT_PR: '66' });
  assert.match(check, /Go on in pull request #66[\s\S]*Approve/);
  assert.match(check, /will take over this issue/);
  assert.doesNotMatch(check, /gh run download/);
  const again = comment('review', dir, { ...env, PR: '66', COMMIT: SHA });
  assert.ok(again.startsWith(`<!-- factory-reviewed ${SHA} -->\n`));
  assert.match(again, /approve the same commit \(`aaaaaaa`\) again/);
  assert.match(comment('review', dir, env), /gh run download/);
});
