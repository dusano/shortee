// Tests of where a change goes: order-user.mjs with a stand-in for the GitHub API, and the deployment to Railway
// (.github/actions/deploy-railway/deploy.sh) with a stand-in for curl. Run: node --test .github/factory/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USER = 'k3v9x0m2q8ta';
const OWN = `shortee-${USER}`;

function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'custom-shortee-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(path.join(dir, 'out'), '');
  return (name) => path.join(dir, name);
}

function userOf(t, issue, base = `custom/user-${USER}`) {
  const file = folder(t);
  writeFileSync(file('mock.mjs'), `const issue = ${JSON.stringify(issue)};
    globalThis.fetch = async () => ({ ok: !!issue, status: issue ? 200 : 500, json: async () => issue, text: async () => 'no' });`);
  const r = spawnSync('node', ['--import', pathToFileURL(file('mock.mjs')).href, path.join(HERE, 'order-user.mjs'), '65', base], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_REPOSITORY: 'o/r', GH_TOKEN: 'x', ORDER_DESK_APP: 'desk', DEFAULT_BRANCH: 'main', GITHUB_OUTPUT: file('out') },
  });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(file('out'), 'utf8').trim();
}

test('an order has a user, any other issue has none', (t) => {
  const body = `<!-- Shortee order, user ${USER} -->\n\`\`\`text\nRed\n\`\`\`\n`;
  assert.equal(userOf(t, { user: { login: 'desk[bot]' }, body }), `user=${USER}`);
  assert.equal(userOf(t, { user: { login: 'eva' }, body }, 'main'), 'user=');
});

test('a pull request that goes into another branch is a problem', (t) => {
  const body = `<!-- Shortee order, user ${USER} -->\n\`\`\`text\nRed\n\`\`\`\n`;
  for (const base of ['main', 'custom/user-aaaaaaaaaaaa']) assert.match(userOf(t, { user: { login: 'desk[bot]' }, body }, base), /^problem=it goes into/);
  assert.match(userOf(t, { user: { login: 'eva' }, body }), /^problem=it goes into .*, not into main$/);
});

test('an order without a user, and an issue that cannot be read, are a problem', (t) => {
  for (const body of [null, 'Red', `Red\n<!-- Shortee order, user ${USER} -->\n`, '<!-- Shortee order, user ../x -->\n']) {
    assert.match(userOf(t, { user: { login: 'desk[bot]' }, body }), /^problem=.*whose Shortee/);
  }
  assert.match(userOf(t, null), /^problem=.*could not be read/);
});

// Runs deploy.sh against a stand-in for Railway; `world` is its state, which the calls change.
function deploy(t, env, world) {
  const file = folder(t);
  const w = { services: [{ id: 's1', name: 'shortee' }], volumes: [{ serviceId: 's1', mountPath: '/data' }], deployments: [], image: '', calls: [], ...world };
  writeFileSync(file('world.json'), JSON.stringify(w));
  writeFileSync(file('curl'), `#!/usr/bin/env node
    const fs = require('node:fs');
    const world = ${JSON.stringify(file('world.json'))};
    const w = JSON.parse(fs.readFileSync(world, 'utf8'));
    const args = process.argv.slice(2);
    const done = (text) => { fs.writeFileSync(world, JSON.stringify(w)); process.stdout.write(text); };
    if (!args.includes('-d')) { w.calls.push(['open', args.at(-1)]); done('200'); return; }
    const { query, variables: v } = JSON.parse(args[args.indexOf('-d') + 1]);
    const name = query.match(/projectToken|serviceCreate\\(|volumeCreate\\(|volumeInstances|serviceInstanceUpdate\\(|serviceInstanceDeployV2|deployments\\(|deployment\\(|serviceInstance\\(|services/)[0].replace('(', '');
    const edges = (items) => ({ edges: items.map((node) => ({ node })) });
    const add = (status) => { const d = { id: 'd' + (w.deployments.length + 1), createdAt: '2027-01-02T12:00:0' + w.deployments.length, status }; w.deployments.push(d); return d.id; };
    const answers = {
      projectToken: () => ({ projectToken: { projectId: 'p', environmentId: 'e', project: { name: 'P' }, environment: { name: 'E' } } }),
      services: () => ({ project: { services: edges(w.services) } }),
      serviceCreate: () => { w.services.push({ id: 's2', name: v.i.name }); return { serviceCreate: { id: 's2' } }; },
      volumeInstances: () => w.volumes && { environment: { volumeInstances: edges(w.volumes) } },
      volumeCreate: () => { if (w.noVolumesLeft) return null; w.volumes.push(v.i); w.again = true; return { volumeCreate: { id: 'v' } }; },
      serviceInstanceUpdate: () => { w.image = v.i.source.image; return { serviceInstanceUpdate: true }; },
      serviceInstanceDeployV2: () => { const id = add(w.again ? 'REMOVED' : w.ends ?? 'SUCCESS'); if (w.again) add(w.ends ?? 'SUCCESS'); return { serviceInstanceDeployV2: id }; },
      deployments: () => ({ deployments: edges(w.deployments) }),
      deployment: () => ({ deployment: w.deployments.find(({ id }) => id === v.d) }),
      serviceInstance: () => ({ serviceInstance: { source: { image: w.image }, domains: { customDomains: [], serviceDomains: [] } } }),
    };
    if (/Create|Update|Deploy/.test(name)) w.calls.push([name, v.i ?? v.s]);
    const data = answers[name]();
    done(JSON.stringify(data ? { data } : { errors: [{ message: 'no' }] }));`);
  writeFileSync(file('sleep'), '#!/bin/sh\n');
  for (const name of ['curl', 'sleep']) chmodSync(file(name), 0o755);
  const r = spawnSync('bash', [path.join(HERE, '../actions/deploy-railway/deploy.sh')], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${file('.')}:${process.env.PATH}`, RAILWAY_TOKEN: 'x', IMAGE: 'i@sha256:1', SERVICE: 'shortee',
      URL: 'https://s.example', VOLUME: '/data', CUSTOM_SHORTEE_USER: '', ROUTER_SERVICE: 'router', GITHUB_OUTPUT: file('out'), ...env,
    },
  });
  const { calls } = JSON.parse(readFileSync(file('world.json'), 'utf8'));
  return { ok: r.status === 0, calls, names: calls.map(([name]) => name), printed: r.stdout + r.stderr, out: readFileSync(file('out'), 'utf8') };
}

const EXISTING = { services: [{ id: 's1', name: 'shortee' }, { id: 's2', name: OWN }], volumes: [{ serviceId: 's1', mountPath: '/data' }, { serviceId: 's2', mountPath: '/data' }] };
const DEPLOYED = ['serviceInstanceUpdate', 'serviceInstanceDeployV2'];

test('the first order of a user creates their Shortee, with its volume and variables', (t) => {
  const { ok, calls, names, printed, out } = deploy(t, { CUSTOM_SHORTEE_USER: USER });
  assert.ok(ok, printed);
  assert.deepEqual(names, ['serviceCreate', 'volumeCreate', ...DEPLOYED]);
  assert.deepEqual(calls[0][1], { projectId: 'p', environmentId: 'e', name: OWN, variables: {
    PORT: '8080', NODE_ENV: 'production', RAILWAY_RUN_UID: '0', APP_BASE_URL: 'https://s.example',
    ROUTER_URL: 'http://router.railway.internal:8081', INTERNAL_URL: `http://${OWN}.railway.internal:8080`,
  } });
  assert.deepEqual(calls[1][1], { projectId: 'p', environmentId: 'e', serviceId: 's2', mountPath: '/data' });
  assert.deepEqual(calls[2][1], { source: { image: 'i@sha256:1' }, healthcheckPath: '/' });
  assert.equal(calls[3][1], 's2');
  // The deployment that Railway started by itself counts.
  assert.equal(out, 'url=https://s.example\ndeployment=d2\n');
});

test('a later order only replaces the version', (t) => {
  const { ok, calls, names, printed } = deploy(t, { CUSTOM_SHORTEE_USER: USER }, EXISTING);
  assert.ok(ok, printed);
  assert.deepEqual(names, DEPLOYED);
  assert.equal(calls[1][1], 's2');
});

test('a Shortee that was left without a volume gets one', (t) => {
  assert.deepEqual(deploy(t, { CUSTOM_SHORTEE_USER: USER }, { services: EXISTING.services }).names, ['volumeCreate', ...DEPLOYED]);
});

test('without a volume, nothing is deployed', (t) => {
  for (const world of [{ noVolumesLeft: true }, { volumes: null }]) {
    const { ok, names } = deploy(t, { CUSTOM_SHORTEE_USER: USER }, world);
    assert.equal(ok, false);
    assert.ok(!names.includes('serviceInstanceDeployV2'));
  }
});

test('a version that does not answer fails', (t) => {
  assert.equal(deploy(t, { CUSTOM_SHORTEE_USER: USER }, { ends: 'FAILED' }).ok, false);
});

test('without a valid user, a router or an address, nothing happens', (t) => {
  for (const env of [{ CUSTOM_SHORTEE_USER: 'x' }, { CUSTOM_SHORTEE_USER: 'K3v9x0m2q8ta' }, { CUSTOM_SHORTEE_USER: USER, ROUTER_SERVICE: '' }, { CUSTOM_SHORTEE_USER: USER, URL: '' }]) {
    const { ok, calls } = deploy(t, env);
    assert.deepEqual([ok, calls], [false, []]);
  }
});

test('any other change goes to the default Shortee, which is never created', (t) => {
  const { ok, calls, names, printed } = deploy(t, {});
  assert.ok(ok, printed);
  assert.deepEqual(names, [...DEPLOYED, 'open']);
  assert.deepEqual(calls.map(([, what]) => what), [{ source: { image: 'i@sha256:1' } }, 's1', 'https://s.example']);
  for (const world of [{ services: [] }, { volumes: [] }]) {
    const missing = deploy(t, {}, world);
    assert.deepEqual([missing.ok, missing.calls], [false, []]);
  }
  assert.equal(deploy(t, {}, { ends: 'REMOVED' }).ok, false);
});
