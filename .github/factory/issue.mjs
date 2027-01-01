// Builds the input of the triage (step ①) and the memento change (step ②) from a GitHub issue, and counts the round of the run.
//
// The file holds the title and text of the issue and the comments that followed, oldest first. Only comments
// that the factory can trust are kept: those of the issue author, of the starter (who last started the factory with the
// label factory:build, turn.mjs) and of the developers, and the questions of the factory itself. Status comments of the factory are left out.
//
// The round is 1 + the number of question comments of the factory since the label factory:build was last added:
// adding the label again starts the count again (the earlier questions and answers stay in the file).
//
// Usage: node issue.mjs <issue number> <output file>
// Prints `round=<n>` for $GITHUB_OUTPUT. Environment: GH_TOKEN, GITHUB_REPOSITORY, DEVELOPERS (their GitHub usernames,
// separated by commas), ORDER_DESK_APP.
import { writeFileSync } from 'node:fs';
import { isIn, orderDeskIn, same, turnOf } from './turn.mjs';

const [number, outFile] = process.argv.slice(2);
const { GH_TOKEN, GITHUB_REPOSITORY } = process.env;
const developers = (process.env.DEVELOPERS ?? '').split(',');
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

const { starter, startedAt } = turnOf(events, developers, orderDeskIn(process.env));

const roleOf = (login) => {
  const roles = [];
  if (same(login, issue.user.login)) roles.push('the issue author');
  else if (same(login, starter)) roles.push('who started the factory on the issue');
  if (isIn(developers, login)) roles.push('a developer');
  return roles.join(', ');
};

const isQuestions = (c) => c.user.type === 'Bot' && c.body?.startsWith(QUESTIONS_MARKER);

const kept = [];
for (const c of comments) {
  if (isQuestions(c)) {
    kept.push({ who: 'the factory (its questions)', body: c.body.replace(QUESTIONS_MARKER, '').trim() });
  } else if (c.user.type !== 'Bot' && roleOf(c.user.login)) {
    kept.push({ who: `${c.user.login} (${roleOf(c.user.login)})`, body: c.body ?? '' });
  }
}

const round = 1 + comments.filter((c) => isQuestions(c) && c.created_at >= startedAt).length;

const text = [
  `# ${issue.title}`,
  '',
  issue.body ?? '',
  ...kept.flatMap((c) => ['', `## Comment by ${c.who}`, '', c.body]),
  '',
].join('\n');
writeFileSync(outFile, text);
console.log(`round=${round}`);
