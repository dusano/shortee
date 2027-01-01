// Writes the status of a factory run to an issue (or, for a pull request with no issue, to the pull request).
//
// The first comment of the factory on the issue is the status of the run: one line per step
// (① triage, ② memento change, ③ memento check, ④ memento review, ⑤ regeneration, ⑥ preview, ⑦ production).
// Each call edits that comment, which notifies nobody. A new comment, which notifies everyone who follows the
// issue, is posted only when the run ends: when a step fails, or with --final, which the step that ends a
// successful run passes (with success, skipped when the step has nothing to do, or waiting, like ⑦ production, which
// waits for the pull request to be merged). (Questions and hand-overs to a developer are comments of their own.)
//
// With --if-exists, an issue with no status comment is left alone (for steps after the run, such as a merge of the
// pull request, which also come for pull requests of older runs).
//
// Both comments also serve as the notification email, for a developer who knows the repository but not this issue.
// GitHub writes the email from the comment as it is a moment after it was created, so each comment is complete when
// created: the status comment starts with the context of the issue (its title, author and description) above the
// list of steps, and the final comment gives the outcome of every step that ran.
//
// With --detail <line> (repeated), the step gets indented lines under it, such as the modules of a regeneration; a
// later status of the same step without them removes them. The final comment shows them too.
//
// The order desk reads the state of the steps from the status comment (order-desk/memento). Two flags are for it: with
// --preview <address>, step ⑥ says where the preview is; with --reason outdated, step ⑦ says that the change was not shipped
// because the app changed after the run started.
//
// Usage: node status.mjs [--final] [--if-exists] [--detail <line> ...] [--preview <address>] [--reason <word>] <number> <step 1-7> <started|success|failure|skipped|waiting|escalated> [note]
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID.

const args = process.argv.slice(2);
const flags = new Set();
const details = [];
const extra = {};
while (args[0]?.startsWith('--')) {
  const flag = args.shift();
  if (flag === '--detail') details.push(String(args.shift() ?? '').replace(/[\r\n]+/g, ' ').slice(0, 300));
  else if (flag === '--preview' || flag === '--reason') extra[flag.slice(2)] = String(args.shift() ?? '');
  else flags.add(flag);
}
const final = flags.has('--final');
const ifExists = flags.has('--if-exists');
const [number, stepArg] = args;
let [, , state, note = ''] = args;
const step = Number(stepArg);
const STEPS = ['triage', 'memento change', 'memento check', 'memento review', 'regeneration', 'preview', 'production'];
const MARKS = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
const ICONS = { pending: '⚪', started: '🟡', success: '🟢', failure: '🔴', skipped: '⚫', waiting: '⏸️', escalated: '🟣' };
const MARKER = '<!-- factory-status -->';

if (!number || !(step >= 1 && step <= STEPS.length) || !(state in ICONS) || state === 'pending') {
  console.error('usage: status.mjs [--final] [--if-exists] <number> <step 1-7> <started|success|failure|skipped|waiting|escalated> [note]');
  process.exit(2);
}

const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL = 'https://github.com', GITHUB_RUN_ID } = process.env;
const api = async (path, init = {}) => {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

const runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;

// The state of the run is kept in the comment itself, as JSON in an HTML comment.
const readState = (body) => {
  const m = body.match(/<!-- factory-state (.*?) -->/s);
  return m ? JSON.parse(m[1]) : null;
};

const render = (steps, item) =>
  [
    MARKER,
    `<!-- factory-state ${JSON.stringify(steps)} -->`,
    ...context(item),
    '',
    ...steps.flatMap((s, i) => {
      const detail = [s.note, s.run ? `[run](${s.run})` : ''].filter(Boolean).join(' · ');
      return [
        `${ICONS[s.state]} ${MARKS[i]} ${STEPS[i]}${detail ? ` — ${detail}` : ''}`,
        ...(s.details ?? []).slice(0, 30).map((line) => `&emsp;&emsp;${line}`),
      ];
    }),
  ].join('\n');

async function findStatusComment() {
  for (let page = 1; ; page++) {
    const comments = await api(`/issues/${number}/comments?per_page=100&page=${page}`);
    const found = comments.find((c) => c.body?.startsWith(MARKER));
    if (found || comments.length < 100) return found;
  }
}

// The context of the issue, at the top of the status comment: what it asks and who asked.
function context(item) {
  const kind = item.pull_request ? 'Pull request' : 'Issue';
  // The request is quoted with its mentions defused, so the quote notifies nobody again.
  let request = (item.body ?? '').trim().replace(/@(?=[\w-])/g, '@\u200b');
  if (request.length > 600) request = `${request.slice(0, 600).trimEnd()} …`;
  const quote = request ? request.split('\n').map((line) => `> ${line}`).join('\n') : '> (no description)';
  return [
    `🏭 **Factory run on #${number}: ${item.title}**`,
    '',
    `${kind} by @${item.user?.login ?? 'someone'}:`,
    '',
    quote,
  ];
}

// The final comment: the issue, and the outcome of every step that ran (the pull request, the notes of the
// review, the tests, or the step that failed).
function endEmail(item, steps) {
  const kind = item.pull_request ? 'Pull request' : 'Issue';
  const heading = state === 'failure'
    ? `🔴 **The factory run failed on #${number}: ${item.title}**`
    : `🟢 **The factory is done with #${number}: ${item.title}**`;
  return [
    heading,
    '',
    `${kind} by @${item.user?.login ?? 'someone'}.`,
    '',
    ...steps.flatMap((s, i) =>
      s.state === 'pending'
        ? []
        : [
            `${ICONS[s.state]} ${MARKS[i]} ${STEPS[i]}${s.note ? ` — ${s.note}` : ''}  `,
            ...(s.details ?? []).slice(0, 30).map((line) => `&emsp;&emsp;${line}  `),
          ],
    ),
    '',
    `[See the run](${runUrl})`,
  ].join('\n');
}

try {
  const existing = await findStatusComment();
  if (!existing && ifExists) {
    console.log(`#${number} has no status of the factory: ${MARKS[step - 1]} ${STEPS[step - 1]} is not written.`);
    process.exit(0);
  }
  const fresh = STEPS.map(() => ({ state: 'pending', note: '', run: '' }));
  // A new triage starts a new run: the later steps go back to pending.
  let steps = existing ? readState(existing.body) ?? fresh : fresh;
  // A status written with fewer steps (an older version of the factory) gets the missing ones as pending.
  steps = fresh.map((empty, i) => steps[i] ?? empty);
  if (step === 1 && state === 'started') steps = fresh;
  const item = await api(`/issues/${number}`);
  // The issue was closed while the factory worked on it: nothing waits for a ship, and nobody is told to ship.
  const dropped = state === 'waiting' && item.state === 'closed';
  if (dropped) [state, note] = ['skipped', 'the issue is closed'];
  steps[step - 1] = { state, note, run: runUrl, ...(details.length ? { details } : {}), ...extra };

  const body = render(steps, item);
  if (existing) {
    await api(`/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
  } else {
    await api(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  }

  // The run ends: one comment, so that whoever follows the issue hears of it once.
  if (state === 'failure' || (final && !dropped && ['success', 'skipped', 'waiting'].includes(state))) {
    await api(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: endEmail(item, steps) }) });
  }
  console.log(`#${number}: ${MARKS[step - 1]} ${STEPS[step - 1]} ${state}${note ? ` (${note})` : ''}`);
} catch (err) {
  // The status is a report: an error here never fails the factory.
  console.log(`::warning::Cannot write the status to #${number}: ${err.message}`);
}
