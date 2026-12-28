// Tests of hand-over.mjs. Run: node --test .github/factory/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { comment } from './hand-over.mjs';

const ENV = { ISSUE: '65', PR: '', AUTHOR: 'ana', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '7' };
const MEMENTO = { title: 'The app offers a QR code', explanation: 'Two specs conflict.' };

function run(t, kind, files, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hand-over-'));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
  }
  const text = comment(kind, dir, { ...ENV, ...env });
  const [forAuthor, forDeveloper] = text.split('<details>');
  assert.match(forAuthor, /^👩‍💻 \*\*This (one|change) needs a developer\*\*\n\n@ana, /);
  assert.match(forAuthor, /A developer will take over .* and get back to you here/);
  assert.match(forDeveloper, /<\/summary>\n\n/); // GitHub needs the empty line to show Markdown inside
  return { forAuthor, forDeveloper };
}

test('check: changed reqs are shown in full, and the request is fine', (t) => {
  const text = `QR codes come from \`qrcode\`, ${'very '.repeat(40)}long`;
  const c = run(t, 'check', { 'memento.json': MEMENTO, 'check.json': { violations: [`implementation reqs: added or changed: - ${text}`] } });
  assert.match(c.forAuthor, /your request is fine\. The factory drafted .*"The app offers a QR code"/);
  assert.ok(c.forDeveloper.includes(`- **Implementation requirement, added or changed:** ${text}`));
  assert.ok(c.forDeveloper.includes('gh run download 7 -R o/r -n memento -D issue-65'));
});

test('check: another violation does not say that the request is fine', (t) => {
  const c = run(t, 'check', { 'memento.json': MEMENTO, 'check.json': { violations: ['x.sh: new, but it is not part of the memento'] } });
  assert.doesNotMatch(c.forAuthor, /is fine/);
  assert.match(c.forDeveloper, /- x\.sh: new/);
});

test('check: a failure of plain-parser shows its output', (t) => {
  const c = run(t, 'check', { 'memento.json': MEMENTO, 'check.json': { violations: [] }, 'check.txt': 'plain-parser check:\nbad link\n' });
  assert.match(c.forDeveloper, /```\nplain-parser check:\nbad link\n```/);
});

test('review: the problems and the notes', (t) => {
  const files = { 'memento.json': MEMENTO, 'review.json': { problems: ['P1', 'P2'], notes: ['N1'] } };
  const c = run(t, 'review', files);
  assert.doesNotMatch(c.forAuthor, /P1|is fine/);
  assert.match(c.forDeveloper, /- P1\n- P2\n\n\*\*Notes:\*\*\n\n- N1/);
  files['review.json'].notes = [];
  assert.doesNotMatch(run(t, 'review', files).forDeveloper, /Notes/);
});

test('triage and memento: the explanation, and no drafted change', (t) => {
  const triage = run(t, 'triage', { 'decision.json': { summary: 'Asks for accounts.', explanation: 'Needs a login.' } });
  assert.match(triage.forDeveloper, /Asks for accounts\.\n\nNeeds a login\./);
  const memento = run(t, 'memento', { 'memento.json': MEMENTO });
  assert.match(memento.forDeveloper, /Two specs conflict\./);
  for (const c of [triage, memento]) assert.doesNotMatch(c.forDeveloper, /memento\.patch/);
});

test('a revision round names the pull request', (t) => {
  const c = run(t, 'memento', { 'memento.json': MEMENTO }, { PR: '64' });
  assert.match(c.forAuthor, /This change needs a developer/);
  assert.match(c.forAuthor, /take over pull request #64 and/);
});
