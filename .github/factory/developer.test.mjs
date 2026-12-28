// Tests of developer.mjs, with a stand-in for the GitHub API. Run: node --test .github/factory/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignDeveloper } from './developer.mjs';
import { handOver } from './hand-over.mjs';

const ENV = { GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x' };
const ADMINS = [{ login: 'young', id: 9, type: 'User' }, { login: 'bot', id: 1, type: 'Bot' }, { login: 'Old', id: 2, type: 'User' }];

// GitHub: the people in `assignable` can be assigned; `admins` null: the token may not list them.
function github({ assignable = ['ana', 'Old', 'young'], admins = ADMINS, broken = false } = {}) {
  const asked = [];
  const answer = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => 'no\nway' });
  const fetcher = async (url, init = {}) => {
    if (url.includes('/collaborators')) return admins ? answer(200, admins) : answer(403);
    const [login] = JSON.parse(init.body).assignees;
    asked.push(login);
    if (broken) return answer(500);
    const found = assignable.find((a) => a.toLowerCase() === login.toLowerCase());
    return answer(201, { assignees: found ? [{ login: found }] : [] });
  };
  return { fetcher, asked };
}

test('the person in FACTORY_DEVELOPER, in any case, with or without @', async () => {
  for (const FACTORY_DEVELOPER of ['ana', ' @Ana ']) {
    const { fetcher, asked } = github();
    assert.deepEqual(await assignDeveloper(65, { ...ENV, FACTORY_DEVELOPER }, fetcher), { login: 'ana', note: '' });
    assert.equal(asked.length, 1);
  }
});

test('not set: the admin with the oldest account, and how to set it', async () => {
  const { login, note } = await assignDeveloper(65, { ...ENV, FACTORY_DEVELOPER: '' }, github().fetcher);
  assert.equal(login, 'Old');
  assert.match(note, /Assigned to \*\*Old\*\*, the first admin, because `FACTORY_DEVELOPER` is not set\./);
  assert.match(note, /https:\/\/github\.com\/o\/r\/settings\/variables\/actions/);
});

test('a person who cannot be assigned: the first admin, and the note names the person', async () => {
  const { login, note } = await assignDeveloper(65, { ...ENV, FACTORY_DEVELOPER: 'typo' }, github().fetcher);
  assert.equal(login, 'Old');
  assert.match(note, /could not assign `typo`/);
});

test('admins cannot be listed, or GitHub fails: nobody, without an error', async () => {
  for (const options of [{ admins: null }, { admins: [] }, { broken: true }]) {
    const { login, note } = await assignDeveloper(65, ENV, github(options).fetcher);
    assert.equal(login, '');
    assert.match(note, /^Assigned to nobody, because/);
  }
});

test('the comment names the developer, and the note is only in the folded part', () => {
  const base = { author: 'eva', pr: '', why: 'why.', developer: 'reasons' };
  const [top, folded] = handOver({ ...base, assigned: { login: 'ana', note: 'NOTE' } }).split('<details>');
  assert.match(top, /\*\*ana\*\* will take over this issue and get back to you here/);
  assert.doesNotMatch(top, /NOTE/);
  assert.match(folded, /reasons\n\nNOTE\n\n<\/details>/);
  assert.match(handOver({ ...base, assigned: { login: '', note: 'NOTE' } }), /A developer will take over this issue/);
});

test('a developer who asked is told that it is theirs', () => {
  const text = handOver({ author: 'Ana', pr: '', why: 'why.', developer: 'd', assigned: { login: 'ana', note: '' } });
  assert.match(text, /It is yours to take over/);
  assert.doesNotMatch(text, /nothing you need to do/);
});
