// Shows the regeneration live in the pull request, and in short on its issue, from a job next to the job regenerate.
//
// It waits until the job regenerate starts, writes the section `Regeneration` with a link to its live log, and then,
// until that job ends, rewrites the section whenever the job uploads a new artifact `progress-NNN` (the progress
// uploader puts claude-progress.json and regeneration-plan.md there). With an issue, it also writes the progress into
// step ⑤ of the issue's status, with the modules and the last step indented under it (an edit, which notifies
// nobody), at most every ISSUE_EVERY_S seconds.
// When the job ends, the job report writes the final section and status.
//
// The progress comes from the job in which Claude Code runs, so it is shown, never trusted: the module names, counts
// and statuses are checked against fixed forms, and the text of the current step is shown as code. The elapsed time
// comes from GitHub (when the job started), not from the job.
//
// Usage: node regeneration-watch.mjs <pull request> [issue]
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_SERVER_URL.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeSection } from './pr-section.mjs';

const [pr, issue] = process.argv.slice(2);
const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT = '1', GITHUB_SERVER_URL = 'https://github.com' } =
  process.env;
const RUN_URL = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
const ICONS = { done: '✅', failed: '❌', todo: '⚪', 'in progress': '🟡', retrying: '🟡' };
const POLL_S = 10;
const ISSUE_EVERY_S = 30;
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const api = async (path) => {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${path}`, {
    headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return res;
};

// The files of a zip that the progress uploader wrote (stored, without compression).
const unzip = (buf) => {
  const files = {};
  for (let at = 0; buf.readUInt32LE(at) === 0x04034b50; ) {
    const method = buf.readUInt16LE(at + 8);
    const size = buf.readUInt32LE(at + 18);
    const nameLength = buf.readUInt16LE(at + 26);
    const extra = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    if (method === 0) files[name] = buf.subarray(start, start + size).toString('utf8');
    at = start + size;
  }
  return files;
};

// The modules of the plan's table: | order | module | ... | functional reqs | status |
const planModules = (plan = '') =>
  plan
    .split('\n')
    .map((line) => line.split('|').slice(1, -1).map((c) => c.trim()))
    .filter((cells) => cells.length >= 3 && /^\d+$/.test(cells[0]))
    .slice(0, 50)
    .map((cells) => ({
      name: /^[\w.-]{1,60}$/.test(cells[1]) ? cells[1] : '?',
      specs: /^\d{1,4}$/.test(cells[cells.length - 2]) ? cells[cells.length - 2] : '?',
      status: ICONS[cells[cells.length - 1].toLowerCase()] ? cells[cells.length - 1].toLowerCase() : 'todo',
    }));

const asCode = (text = '') => `\`${String(text).replace(/[`\r\n]/g, ' ').slice(0, 140)}\``;
const elapsed = (since) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(since)) / 1000));
  return (s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`).replaceAll(' ', '&nbsp;');
};

export function liveSection({ jobUrl, startedAt, files }) {
  const progress = (() => {
    try {
      return JSON.parse(files['claude-progress.json'] ?? '{}');
    } catch {
      return {};
    }
  })();
  const modules = planModules(files['regeneration-plan.md']);
  const now = progress.step || progress.last;
  const lines = [
    `> 🟡 **The code is being regenerated** · ${elapsed(startedAt)} · [live log](${jobUrl})`,
  ];
  if (now) lines.push('>', `> Now: ${asCode(now)}`);
  if (modules.length) {
    lines.push('', '| Module | Functional specs | Status |', '|---|---|---|');
    for (const m of modules) lines.push(`| \`${m.name}\` | ${m.specs} | ${ICONS[m.status]} ${m.status} |`);
  }
  lines.push('', `<sub>Updated ${new Date().toISOString().slice(11, 19)} UTC</sub>`);
  return lines.join('\n');
}

const minutes = (since) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(since)) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`;
};

// The progress for step ⑤ of the issue's status: a note, and the lines under it (each module, then the last step).
export function issueProgress({ startedAt, files, pr }) {
  let progress = {};
  try {
    progress = JSON.parse(files['claude-progress.json'] ?? '{}');
  } catch {
    // No progress yet: the note says only how long it has been.
  }
  const modules = planModules(files['regeneration-plan.md']);
  const details = modules.map((m) => `${ICONS[m.status]} \`${m.name}\`: ${m.specs} functional specs, ${m.status}`);
  const now = progress.step || progress.last;
  if (now) details.push(`Last step: ${asCode(now)}`);
  const done = modules.filter((m) => m.status === 'done').length;
  const count = modules.length ? `, ${done} of ${modules.length} modules done` : '';
  return { note: `the code is being regenerated (${minutes(startedAt)}${count}); details in pull request #${pr}`, details };
}

const status = ({ note, details }) => {
  try {
    const script = fileURLToPath(new URL('./status.mjs', import.meta.url));
    const lines = details.flatMap((line) => ['--detail', line]);
    execFileSync('node', [script, ...lines, issue, '5', 'started', note], { stdio: 'inherit' });
  } catch (err) {
    console.log(`Cannot write the status: ${err.message}`);
  }
};

const placeholder = (url) =>
  `> ⏳ **The code is being regenerated.** [Follow the progress](${url}): the log shows each step of Claude Code as it goes.`;

async function main() {
  const deadline = Date.now() + 130 * 60 * 1000;
  let job = null;
  let shown = '';
  let lastArtifact = 0;
  let waitedForStart = 0;
  let files = {};
  let issueAt = 0;
  let issueShown = '';
  while (Date.now() < deadline) {
    try {
      const { jobs } = await (await api(`/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100`)).json();
      job = jobs.find((j) => /(^|\/ )regenerate$/.test(j.name)) ?? null;
    } catch (err) {
      console.log(`Cannot read the jobs: ${err.message}`);
    }
    if (job?.status === 'completed') break;
    if (job?.status !== 'in_progress') {
      // The job waits for a runner, or does not run at all.
      waitedForStart += POLL_S;
      if (waitedForStart > 15 * 60) break;
      await sleep(POLL_S);
      continue;
    }
    if (!shown) {
      await writeSection(pr, 'regeneration', 'Regeneration', placeholder(job.html_url));
      shown = 'placeholder';
    }
    try {
      const { artifacts } = await (await api(`/actions/runs/${GITHUB_RUN_ID}/artifacts?per_page=100`)).json();
      const newest = artifacts
        .map((a) => ({ a, n: Number(a.name.match(/^progress-(\d+)$/)?.[1] ?? 0) }))
        .filter((x) => x.n > lastArtifact && !x.a.expired)
        .sort((x, y) => y.n - x.n)[0];
      if (newest) {
        const zip = Buffer.from(await (await api(`/actions/artifacts/${newest.a.id}/zip`)).arrayBuffer());
        files = unzip(zip);
        const section = liveSection({ jobUrl: job.html_url, startedAt: job.started_at, files });
        await writeSection(pr, 'regeneration', 'Regeneration', section);
        lastArtifact = newest.n;
      }
    } catch (err) {
      console.log(`Cannot show the progress: ${err.message}`);
    }
    if (issue && Date.now() - issueAt >= ISSUE_EVERY_S * 1000) {
      const shown = issueProgress({ startedAt: job.started_at, files, pr });
      const key = JSON.stringify(shown);
      if (key !== issueShown) {
        status(shown);
        issueShown = key;
      }
      issueAt = Date.now();
    }
    await sleep(POLL_S);
  }
  console.log(`The job regenerate is ${job?.status ?? 'not found'}: the job report writes the final section.`);
}

if (process.argv[1]?.endsWith('regeneration-watch.mjs')) await main();
