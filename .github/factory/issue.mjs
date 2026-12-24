// Builds the input of the triage (step ①) and the memento change (step ②) from a GitHub issue, and counts the round of the run.
//
// The file holds the title and text of the issue and the comments that followed, oldest first. Only comments
// that the factory can trust are kept: those of the issue author, those of users who can write to the
// repository, and the questions of the factory itself. Status comments of the factory are left out.
//
// The round is 1 + the number of question comments of the factory since the label `factory` was last added:
// adding the label again starts the count again (the earlier questions and answers stay in the file).
//
// Usage: node issue.mjs <issue number> <output file>
// Prints `round=<n>` for $GITHUB_OUTPUT. Environment: GH_TOKEN, GITHUB_REPOSITORY.
import { writeFileSync } from 'node:fs';

const [number, outFile] = process.argv.slice(2);
const { GH_TOKEN, GITHUB_REPOSITORY } = process.env;
export const QUESTIONS_MARKER = '<!-- factory-questions -->';

const api = async (path) => {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${path}`, {
    headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const all = async (path) => {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
};

const issue = await api(`/issues/${number}`);
const comments = await all(`/issues/${number}/comments`);
const events = await all(`/issues/${number}/events`);

const writers = new Map();
async function canWrite(login) {
  if (!writers.has(login)) {
    const { permission } = await api(`/collaborators/${login}/permission`).catch(() => ({ permission: 'none' }));
    writers.set(login, ['admin', 'maintain', 'write'].includes(permission));
  }
  return writers.get(login);
}

const isQuestions = (c) => c.user.type === 'Bot' && c.body?.startsWith(QUESTIONS_MARKER);

const kept = [];
for (const c of comments) {
  if (isQuestions(c)) {
    kept.push({ who: 'the factory (its questions)', body: c.body.replace(QUESTIONS_MARKER, '').trim() });
  } else if (c.user.type !== 'Bot' && (c.user.login === issue.user.login || (await canWrite(c.user.login)))) {
    const role = c.user.login === issue.user.login ? 'the issue author' : 'a maintainer';
    kept.push({ who: `${c.user.login} (${role})`, body: c.body ?? '' });
  }
}

const labelled = events.filter((e) => e.event === 'labeled' && e.label?.name === 'factory').map((e) => e.created_at);
const since = labelled.length ? labelled[labelled.length - 1] : '';
const round = 1 + comments.filter((c) => isQuestions(c) && c.created_at >= since).length;

const text = [
  `# ${issue.title}`,
  '',
  issue.body ?? '',
  ...kept.flatMap((c) => ['', `## Comment by ${c.who}`, '', c.body]),
  '',
].join('\n');
writeFileSync(outFile, text);
console.log(`round=${round}`);
