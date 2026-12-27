// The main of the action progress-uploader: starts uploader.mjs as a detached process with a clean environment, hands
// it the runtime token over stdin, and exits. See action.yml.
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const { ACTIONS_RUNTIME_TOKEN, ACTIONS_RESULTS_URL, RUNNER_TEMP, PATH, HOME, GITHUB_WORKSPACE } = process.env;
if (!ACTIONS_RUNTIME_TOKEN || !ACTIONS_RESULTS_URL) {
  console.log('::warning::No runtime token: the progress is not uploaded.');
  process.exit(0);
}

const config = {
  token: ACTIONS_RUNTIME_TOKEN,
  resultsUrl: ACTIONS_RESULTS_URL,
  files: input('files').split('\n').map((f) => f.trim()).filter(Boolean),
  prefix: input('prefix') || 'progress',
  interval: Number(input('interval')) || 10,
};
const log = join(RUNNER_TEMP, `${config.prefix}-uploader.log`);
const out = openSync(log, 'a');
const child = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'uploader.mjs')], {
  // A clean environment: no token, nothing of the runner but what the uploader needs.
  env: { PATH, HOME, RUNNER_TEMP, GITHUB_WORKSPACE },
  cwd: GITHUB_WORKSPACE,
  detached: true,
  stdio: ['pipe', out, out],
});
child.stdin.end(JSON.stringify(config));
child.unref();
console.log(`The progress uploader runs (pid ${child.pid}); it uploads ${config.files.join(', ')} as ${config.prefix}-NNN. Its log: ${log}`);
