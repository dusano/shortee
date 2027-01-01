// Tests of whose turn it is on an issue, and of the approval of a refused change: turn.mjs, gate.mjs, issue.mjs, draft-review.mjs, pull-request.mjs, developer.mjs and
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
import { LABELS } from './labels.mjs';
import { approvedCommit } from './pull-request.mjs';
import { BUILD, developersIn, NEEDS_DEVELOPER, orderDeskIn, turnOf } from './turn.mjs';

const GATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gate.mjs');
const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const BOT = { login: 'github-actions[bot]', type: 'Bot' };

// Runs gate.mjs on an event. `world` is what GitHub answers; returns the outputs and the changes it asked for.
function gate(t, name, event, world = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gate-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const data = {
    head: SHA, state: 'open', labels: ['factory:needs-developer'], comments: [], roles: { dev: 'admin', max: 'write', tia: 'triage' }, pulls: true,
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
        [/^\\/issues\\/65\\/events/, w.events], [/^\\/issues\\/66\\/comments/, w.comments], [/^\\/issues\\/65\\/comments/, w.issueComments ?? []], [/^\\/assignees\\//, {}],
        [/^\\/collaborators\\?/, Object.entries(w.roles).map(([login, role]) => ({ login, type: 'User', permissions: { push: ['write', 'maintain', 'admin'].includes(role) } }))],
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
    env: { ...process.env, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', FACTORY_DEVELOPER: 'dev', ORDER_DESK_APP: world.orderDesk ?? '', GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_OUTPUT: path.join(dir, 'out') },
  });
  assert.equal(run.status, world.fails ? 1 : 0, run.stderr + run.stdout);
  const out = Object.fromEntries(readFileSync(path.join(dir, 'out'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { out, log: readFileSync(path.join(dir, 'log'), 'utf8') };
}
const review = (login, commit = SHA, state = 'approved') => ({ review: { state, commit_id: commit, user: { login } }, pull_request: { number: 66 } });

test('the approval of the developer goes on with the approved commit', (t) => {
  const { out, log } = gate(t, 'pull_request_review', review('Dev'));
  assert.deepEqual(out, { go: 'true', mode: 'approval', issue: '65', pr: '66', reply: '66', shipper: '', developers: 'dev,max', commit: SHA, approver: 'Dev', reviewed: 'false' });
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
  assert.match(colleague.log, /Only a developer, a person with write access to this repository, can approve/);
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

// The history of the labels of an issue: add(who, label) and remove(who, label).
const actor = (login) => (login === 'bot' ? BOT : { login, type: 'User' });
const add = (who, name, at = '2026-01-01') => ({ event: 'labeled', label: { name }, actor: actor(who), created_at: at });
const remove = (who, name) => ({ event: 'unlabeled', label: { name }, actor: actor(who) });
const HANDED_OVER = [add('ana', BUILD), remove('bot', BUILD), add('bot', NEEDS_DEVELOPER)];
const APPROVED = [...HANDED_OVER, remove('bot', NEEDS_DEVELOPER), add('bot', BUILD)];
const ROLES = { dev: 'admin', max: 'write', ana: 'triage', eva: 'triage', tia: 'triage' };
const labelEvent = (who, name, labels, action = 'labeled') => ({
  action, issue: { number: 65, state: 'open', user: { login: 'eva' }, labels: labels.map((l) => ({ name: l })) }, sender: { login: who }, label: { name },
});
const commentEvent = (who, labels) => ({
  issue: { number: 65, user: { login: 'eva' }, labels: labels.map((name) => ({ name })) }, comment: { id: 9, user: { login: who } },
});

test('turnOf: only the developer and the factory give an issue back', () => {
  assert.equal(turnOf(HANDED_OVER, ['dev', 'max']).withDeveloper, true);
  assert.equal(turnOf([...HANDED_OVER, remove('ana', NEEDS_DEVELOPER)], ['dev', 'max']).withDeveloper, true);
  assert.equal(turnOf([...HANDED_OVER, remove('Dev', NEEDS_DEVELOPER)], ['dev', 'max']).withDeveloper, false);
  assert.equal(turnOf(APPROVED, ['dev', 'max']).withDeveloper, false);
  assert.equal(turnOf([...APPROVED, add('dev', NEEDS_DEVELOPER)], ['dev', 'max']).withDeveloper, true);
  assert.equal(turnOf([...HANDED_OVER, remove('ana', NEEDS_DEVELOPER)], []).withDeveloper, true); // no developer is known
});

test('a developer is anyone with write access, not only the person in FACTORY_DEVELOPER', (t) => {
  const people = [['w', 'User', true], ['t', 'User', false], ['app[bot]', 'Bot', true]].map(([login, type, push]) => ({ login, type, permissions: { push } }));
  assert.deepEqual(developersIn(people), ['w']);
  assert.equal(gate(t, 'pull_request_review', review('max')).out.mode, 'approval');
  assert.equal(gate(t, 'issues', labelEvent('max', BUILD, [BUILD]), { events: [...HANDED_OVER, add('max', BUILD)], roles: ROLES }).out.mode, 'issue');
  const back = gate(t, 'issues', labelEvent('max', NEEDS_DEVELOPER, [], 'unlabeled'), { events: [...HANDED_OVER, remove('max', NEEDS_DEVELOPER)] });
  assert.equal(back.log, '');
});

test('turnOf: a refused factory:build does not make a starter', () => {
  assert.equal(turnOf(APPROVED, ['dev', 'max']).starter, 'ana');
  assert.equal(turnOf([...HANDED_OVER, add('tia', BUILD), remove('bot', BUILD), ...APPROVED.slice(3)], ['dev', 'max']).starter, 'ana');
  assert.equal(turnOf([...HANDED_OVER, remove('tia', NEEDS_DEVELOPER), add('tia', BUILD)], ['dev', 'max']).starter, 'ana');
  assert.deepEqual(turnOf([...HANDED_OVER, add('dev', BUILD, '2026-02-02')], ['dev', 'max']), { withDeveloper: true, starter: 'dev', startedAt: '2026-02-02' });
  assert.deepEqual(turnOf([], ['dev', 'max']), { withDeveloper: false, starter: '', startedAt: '' });
});

test('with the developer: nobody else starts or ships, also not by removing the label first', (t) => {
  for (const events of [HANDED_OVER, [...HANDED_OVER, remove('eva', NEEDS_DEVELOPER)]]) {
    for (const [name, says] of [[BUILD, 'Not started'], ['factory:ship', 'Not shipped']]) {
      const { out, log } = gate(t, 'issues', labelEvent('eva', name, [name, BUILD]), { events, roles: ROLES });
      assert.equal(out.go, 'false');
      assert.match(log, new RegExp(`DELETE /issues/65/labels/${encodeURIComponent(name)}`));
      assert.match(log, /POST \/issues\/65\/labels .*needs-developer/);
      assert.match(log, new RegExp(`${says}.*This issue is with a developer, who`));
    }
  }
});

test('with the developer: the developer starts the factory, which gives the issue back, and ships', (t) => {
  const start = gate(t, 'issues', labelEvent('dev', BUILD, [BUILD, NEEDS_DEVELOPER]), { events: [...HANDED_OVER, add('dev', BUILD)], roles: ROLES });
  assert.equal(start.out.mode, 'issue');
  assert.equal(start.out.developers, 'dev,max');
  assert.match(start.log, /^DELETE \/issues\/65\/labels\/factory%3Aneeds-developer \n$/);
  const ship = gate(t, 'issues', labelEvent('dev', 'factory:ship', [BUILD, NEEDS_DEVELOPER]), { events: [...APPROVED, add('dev', NEEDS_DEVELOPER)], roles: ROLES });
  assert.equal(ship.out.mode, 'ship');
});

const DESK = { login: 'desk[bot]', type: 'Bot' };
const order = (name, sender = DESK.login, author = DESK.login) => {
  const event = labelEvent(sender, name, [BUILD, name]);
  return { ...event, issue: { ...event.issue, user: { login: author } } };
};
const ORDERED = [{ event: 'labeled', label: { name: BUILD }, actor: DESK, created_at: '2026-01-01' }];

test('the order desk starts the factory on its own issues, and is the only bot that can', (t) => {
  const world = { events: ORDERED, roles: { ...ROLES, 'desk%5Bbot%5D': 'none' }, orderDesk: 'desk', pulls: false };
  const { out, log } = gate(t, 'issues', order(BUILD), world);
  assert.deepEqual([out.go, out.mode, out.issue], ['true', 'issue', '65']);
  assert.equal(log, '');
  for (const [event, other] of [
    [order(BUILD), { orderDesk: '' }], // not set up
    [order(BUILD), { orderDesk: 'other' }],
    [order(BUILD, DESK.login, 'eva'), {}], // the issue of someone else
    [order(BUILD, 'eve'), {}], // not the order desk
  ]) {
    const refused = gate(t, 'issues', event, { ...world, roles: { ...world.roles, 'desk%5Bbot%5D': 'none', eve: 'read' }, ...other, fails: true });
    assert.notEqual(refused.out.go, 'true');
  }
});

test('the order desk ships its own orders, not while a developer has them', (t) => {
  const world = { events: ORDERED, roles: { ...ROLES, 'desk%5Bbot%5D': 'none' }, orderDesk: 'desk' };
  const { out, log } = gate(t, 'issues', order('factory:ship'), world);
  assert.deepEqual([out.go, out.mode, out.pr, out.shipper, log], ['true', 'ship', '66', 'desk[bot]', '']);
  const handedOver = gate(t, 'issues', order('factory:ship'), { ...world, events: [...ORDERED, add('bot', NEEDS_DEVELOPER)] });
  assert.equal(handedOver.out.go, 'false');
  assert.match(handedOver.log, /Not shipped.*This issue is with a developer/);
  for (const [event, other] of [[order('factory:ship'), { orderDesk: '' }], [order('factory:ship', DESK.login, 'eva'), {}]]) {
    assert.equal(gate(t, 'issues', event, { ...world, ...other }).out.go, 'false');
  }
});

test('a developer ships an order', (t) => {
  const world = { events: ORDERED, roles: ROLES, orderDesk: 'desk' };
  assert.equal(gate(t, 'issues', order('factory:ship', 'dev'), world).out.mode, 'ship');
  assert.match(gate(t, 'issues', order('factory:ship', 'tia'), world).log, /Only the issue author \(desk\[bot\]\)/);
});

test('turnOf and orderDeskIn: the order desk is a starter, other bots are not', () => {
  assert.deepEqual(turnOf(ORDERED, ['dev'], 'desk[bot]'), { withDeveloper: false, starter: 'desk[bot]', startedAt: '2026-01-01' });
  assert.equal(turnOf(ORDERED, ['dev']).starter, '');
  assert.equal(turnOf([...ORDERED, add('bot', BUILD, '2026-02-02')], ['dev'], 'desk[bot]').startedAt, '2026-01-01');
  for (const ORDER_DESK_APP of ['desk', ' desk ', '@desk', 'desk[bot]']) assert.equal(orderDeskIn({ ORDER_DESK_APP }), 'desk[bot]');
  for (const ORDER_DESK_APP of [undefined, '', ' ']) assert.equal(orderDeskIn({ ORDER_DESK_APP }), '');
});

test('given back: the author, the starter and the developer ship, nobody else', (t) => {
  for (const who of ['eva', 'ana', 'dev', 'max']) {
    const { out, log } = gate(t, 'issues', labelEvent(who, 'factory:ship', [BUILD, 'factory:ship']), { events: APPROVED, roles: ROLES });
    assert.deepEqual([out.go, out.mode, out.pr, out.shipper], ['true', 'ship', '66', who]);
    assert.equal(log, '');
  }
  const other = gate(t, 'issues', labelEvent('tia', 'factory:ship', [BUILD, 'factory:ship']), { events: APPROVED, roles: ROLES });
  assert.equal(other.out.go, 'false');
  assert.match(other.log, /Only the issue author \(eva\), the starter \(ana\) and developers \(people with write access to this repository\) can ship it/);
  const gone = gate(t, 'issues', labelEvent('eva', 'factory:ship', [BUILD, 'factory:ship']), { events: APPROVED, roles: { ...ROLES, eva: 'read' } });
  assert.equal(gone.out.go, 'false');
});

test('the label factory:needs-developer: put back when someone else removes it, not for the developer', (t) => {
  const other = gate(t, 'issues', labelEvent('eva', NEEDS_DEVELOPER, [], 'unlabeled'), { events: [...HANDED_OVER, remove('eva', NEEDS_DEVELOPER)] });
  assert.equal(other.out.go, 'false');
  assert.match(other.log, /POST \/issues\/65\/labels .*needs-developer[\s\S]*Only a developer can remove/);
  const developer = gate(t, 'issues', labelEvent('dev', NEEDS_DEVELOPER, [], 'unlabeled'), { events: [...HANDED_OVER, remove('dev', NEEDS_DEVELOPER)] });
  assert.equal(developer.out.go, 'false');
  assert.equal(developer.log, '');
});

test('comments start something only from whose turn it is', (t) => {
  const run = (who, events) => gate(t, 'issue_comment', commentEvent(who, [BUILD]), { events, roles: ROLES }).out;
  for (const who of ['eva', 'ana']) assert.equal(run(who, APPROVED).mode, 'revision');
  for (const who of ['dev', 'max', 'tia']) assert.equal(run(who, APPROVED).go, 'false');
  // A developer who started the factory for someone else is still a developer; one who opened the issue is its author.
  const restarted = [...HANDED_OVER, add('dev', BUILD), remove('bot', NEEDS_DEVELOPER)];
  assert.equal(run('dev', restarted).go, 'false');
  assert.equal(run('eva', restarted).mode, 'revision');
  assert.equal(gate(t, 'issue_comment', commentEvent('eva', [BUILD]), { events: APPROVED, roles: { ...ROLES, eva: 'admin' } }).out.mode, 'revision');
  // The same for the answers to questions.
  const answer = (who) => gate(t, 'issue_comment', commentEvent(who, [BUILD, 'factory:needs-answers']), { events: APPROVED, roles: ROLES }).out;
  assert.equal(answer('eva').mode, 'issue');
  assert.equal(answer('dev').go, 'false');
  const again = [...APPROVED, add('dev', NEEDS_DEVELOPER)];
  for (const who of ['eva', 'ana']) assert.equal(run(who, again).go, 'false');
  for (const who of ['dev', 'max']) assert.equal(run(who, again).mode, 'revision');
});

test('issue.mjs keeps the comments of the developer, and leaves out those of others', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'issue-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const c = (login, body, at = '2026-01-02') => ({ user: login === 'bot' ? BOT : { login, type: 'User' }, body, created_at: at });
  const answers = {
    '/issues/65': { title: 'T', body: 'B', user: { login: 'eva' } },
    '/issues/65/events': [add('dev', BUILD, '2026-01-01'), ...HANDED_OVER.map((e) => ({ ...e, created_at: '2026-01-03' }))],
    '/issues/65/comments': [c('bot', '<!-- factory-questions -->\nOld?'), c('eva', 'E'), c('dev', 'D'), c('ana', 'A'), c('tia', 'X'), c('bot', 'S'), c('bot', '<!-- factory-questions -->\nNew?', '2026-01-04')],
  };
  writeFileSync(path.join(dir, 'mock.mjs'), `const a = ${JSON.stringify(answers)};
    globalThis.fetch = async (url) => ({ ok: true, json: async () => a[url.replace('https://api.github.com/repos/o/r', '').replace(/\\?.*/, '')] });`);
  const run = spawnSync('node', ['--import', pathToFileURL(path.join(dir, 'mock.mjs')).href, path.join(path.dirname(GATE), 'issue.mjs'), '65', path.join(dir, 'issue.md')], {
    encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', DEVELOPERS: 'max,dev' },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'round=2');
  const headings = readFileSync(path.join(dir, 'issue.md'), 'utf8').match(/^## .*/gm);
  assert.deepEqual(headings, ['## Comment by the factory (its questions)', '## Comment by eva (the issue author)', '## Comment by dev (a developer)',
    '## Comment by ana (who started the factory on the issue)', '## Comment by the factory (its questions)']);
});

test('GitHub accepts the descriptions of the labels (at most 100 characters)', () => {
  assert.equal(LABELS.build.name, BUILD);
  assert.equal(LABELS.developer.name, NEEDS_DEVELOPER);
  for (const { description } of Object.values(LABELS)) assert.ok(description.length <= 100, description);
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
