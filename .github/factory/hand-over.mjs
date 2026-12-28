// The comment with which the factory hands an issue to a developer.
//
// The first reader is the person who asked, who may not know how the factory works: the comment starts with what
// happens next, in plain words. What the developer needs (the reasons, and how to see the drafted change) is folded
// below it.
//
// Usage: node hand-over.mjs <triage|memento|check|review> <folder>   (assigns the issue, then prints the comment)
// The folder holds the files of the step that hands over: decision.json, memento.json, check.json and check.txt, or
// memento.json and review.json.
// Environment: GH_TOKEN, FACTORY_DEVELOPER, ISSUE, PR (in a revision round or after an approval), DRAFT_PR (the pull
// request with a change that memento-check refused), COMMIT (the reviewed one, after an approval), AUTHOR (of the issue), GITHUB_REPOSITORY,
// GITHUB_SERVER_URL, GITHUB_RUN_ID.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assignDeveloper } from './developer.mjs';

const list = (items) => items.map((item) => `- ${item}`).join('\n');

// The comment: why (for the person who asked), what happens next, and the folded part for the developer. `assigned` is
// what assignDeveloper returns.
export function handOver({ author, pr, why, developer, assigned = { login: '', note: '' } }) {
  const what = pr ? `pull request #${pr}` : 'this issue';
  const { login, note } = assigned;
  const next = login && login.toLowerCase() === author?.toLowerCase()
    ? `It is yours to take over: the issue is assigned to you, and what ${what} needs is below.`
    : `There is nothing you need to do now. ${login ? `**${login}**` : 'A developer'} will take over ${what} and get back to you here once it is done, or if anything needs to be clarified.`;
  return [
    `👩‍💻 **${pr ? 'This change' : 'This one'} needs a developer**`,
    '',
    `${author ? `@${author}, ` : ''}${why}`,
    '',
    next,
    '',
    '<details><summary><b>For the developer</b></summary>',
    '',
    developer,
    ...(note ? ['', note] : []),
    '',
    '</details>',
  ].join('\n');
}

// What the developer does with a pull request of the factory (.github/factory/gate.mjs starts the factory again).
export const howToApprove = (pr) => [
  `**Go on in pull request #${pr}:**`,
  '',
  '1. Change anything in the memento there, if you like. You can edit the files on GitHub or push to the branch.',
  '2. Approve it: **Files changed** → **Review changes** → **Approve**. The factory then goes on with exactly the commit you approved. After a later commit, approve again.',
  '',
  'If GitHub shows conflicts with the main branch, resolve them first: until then, an approval may start nothing.',
].join('\n');

const REQS = { 'implementation reqs': 'Implementation requirement', 'test reqs': 'Test requirement' };

// "test reqs: added or changed: - The text" as "**Test requirement, added or changed:** The text".
function readable(violation) {
  const m = violation.match(/^(implementation reqs|test reqs): ([^:]+): (?:- )?(.*)$/s);
  return m ? `**${REQS[m[1]]}, ${m[2]}:** ${m[3]}` : violation;
}

export function comment(kind, folder, env, assigned) {
  const json = (name) => JSON.parse(readFileSync(path.join(folder, name), 'utf8'));
  const { ISSUE: issue, PR: pr, AUTHOR: author, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = env;
  const runUrl = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${run}`;
  const decision = 'your request needs a decision that the factory does not make on its own.';
  const drafted = () => `the factory drafted a change for your request ("${json('memento.json').title}")`;
  const draft = env.DRAFT_PR || pr;
  // A revision that the review stopped is not on the pull request: its change is only in the artifact.
  const diff = env.DRAFT_PR || env.COMMIT ? howToApprove(draft) : [
    '**See the drafted change:**',
    '',
    '```sh',
    `gh run download ${run} -R ${repo} -n memento -D issue-${issue}`,
    `less issue-${issue}/memento.patch`,
    '```',
    '',
    `Or download the artifact \`memento\` from [the run](${runUrl}).`,
  ].join('\n');

  if (kind === 'triage') {
    const d = json('decision.json');
    return handOver({ author, pr, assigned, why: decision, developer: `${d.summary}\n\n${d.explanation}\n\n[The run](${runUrl})${pr ? `\n\n${howToApprove(pr)}` : ''}` });
  }
  if (kind === 'memento') {
    return handOver({ author, pr, assigned, why: decision, developer: `${json('memento.json').explanation}\n\n[The run](${runUrl})${pr ? `\n\n${howToApprove(pr)}` : ''}` });
  }
  if (kind === 'check') {
    const { violations } = json('check.json');
    const onlyReqs = violations.length > 0 && violations.every((v) => /^(implementation|test) reqs: /.test(v));
    const why = onlyReqs
      ? `your request is fine. ${drafted().replace(/^t/, 'T')}, but it also affects how the app is built or tested, and that is for a developer to decide.`
      : `${drafted()}, but the draft did not pass the factory's own check.`;
    // plain-parser check can fail with no violation: its output is in check.txt.
    const reasons = violations.length
      ? `**What the factory may not change itself:**\n\n${list(violations.map(readable))}`
      : `**The check:**\n\n\`\`\`\n${readFileSync(path.join(folder, 'check.txt'), 'utf8').trim()}\n\`\`\``;
    return handOver({ author, pr, assigned, why, developer: `${reasons}\n\n${diff}` });
  }
  if (kind === 'review') {
    const { problems, notes = [] } = json('review.json');
    const reasons = [`**Problems the review found:**\n\n${list(problems)}`];
    if (notes.length) reasons.push(`**Notes:**\n\n${list(notes)}`);
    if (env.COMMIT) {
      // After an approval. The marker tells gate.mjs that the developer knows these problems when they approve again.
      reasons.push(`If you do not agree, approve the same commit (\`${env.COMMIT.slice(0, 7)}\`) again: the factory then goes on without another review.`);
      return `<!-- factory-reviewed ${env.COMMIT} -->\n${handOver({
        author,
        pr,
        assigned,
        why: 'a developer approved the change for your request, but the review of the factory found something that they should look at once more.',
        developer: [...reasons, diff].join('\n\n'),
      })}`;
    }
    return handOver({
      author,
      pr,
      assigned,
      why: `${drafted()}, but its own review found something that a developer should look at first.`,
      developer: [...reasons, diff].join('\n\n'),
    });
  }
  throw new Error('usage: hand-over.mjs <triage|memento|check|review> <folder>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [kind, folder] = process.argv.slice(2);
  comment(kind, folder, process.env); // an error in the files stops here, before anybody is assigned
  console.log(comment(kind, folder, process.env, await assignDeveloper(process.env.ISSUE, process.env)));
}
