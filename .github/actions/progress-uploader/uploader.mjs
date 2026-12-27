// The progress uploader: reads its configuration (with the runtime token) from stdin, then uploads the files it
// watches as a new artifact of the run whenever they change. Runs until the job ends. See action.yml.
//
// An upload is three calls to the artifact service of the runner (version 4): CreateArtifact gives a signed upload
// address, the zip goes there, and FinalizeArtifact makes the artifact visible.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const config = JSON.parse(readFileSync(0, 'utf8'));
const stamp = () => new Date().toISOString().slice(11, 19);
const say = (text) => console.log(`${stamp()} ${text}`);

// The backend ids of the run and the job are in the scope of the token: Actions.Results:<run>:<job>.
const claims = JSON.parse(Buffer.from(config.token.split('.')[1], 'base64url').toString('utf8'));
const scope = String(claims.scp ?? '').split(' ').find((s) => s.startsWith('Actions.Results:'));
if (!scope) {
  say('The token has no Actions.Results scope: nothing is uploaded.');
  process.exit(0);
}
const [, runId, jobId] = scope.split(':');
const service = new URL('twirp/github.actions.results.api.v1.ArtifactService/', config.resultsUrl);

const twirp = async (method, body) => {
  const res = await fetch(new URL(method, service), {
    method: 'POST',
    headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method}: ${res.status} ${await res.text()}`);
  return res.json();
};

// A zip of the files, stored without compression (the files are small).
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const zip = (entries) => {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
};

const upload = async (name, body) => {
  const ids = { workflow_run_backend_id: runId, workflow_job_run_backend_id: jobId, name };
  const expires = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const created = await twirp('CreateArtifact', { ...ids, version: 4, expires_at: expires });
  if (!created.ok || !created.signed_upload_url) throw new Error(`CreateArtifact: ${JSON.stringify(created)}`);
  const put = await fetch(created.signed_upload_url, {
    method: 'PUT',
    headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': 'application/zip' },
    body,
  });
  if (!put.ok) throw new Error(`upload: ${put.status} ${await put.text()}`);
  const hash = `sha256:${createHash('sha256').update(body).digest('hex')}`;
  const done = await twirp('FinalizeArtifact', { ...ids, size: String(body.length), hash });
  if (!done.ok) throw new Error(`FinalizeArtifact: ${JSON.stringify(done)}`);
};

let last = '';
let count = 0;
say(`Watching ${config.files.join(', ')} every ${config.interval} s.`);
for (;;) {
  try {
    const entries = config.files.filter((f) => existsSync(f)).map((f) => ({ name: basename(f), data: readFileSync(f) }));
    const key = entries.map((e) => `${e.name}:${createHash('sha1').update(e.data).digest('hex')}`).join(',');
    if (entries.length && key !== last) {
      count += 1;
      const name = `${config.prefix}-${String(count).padStart(3, '0')}`;
      await upload(name, zip(entries));
      last = key;
      say(`Uploaded ${name} (${entries.map((e) => e.name).join(', ')}).`);
    }
  } catch (err) {
    say(`Cannot upload: ${err.message}`);
  }
  await new Promise((r) => setTimeout(r, config.interval * 1000));
}
