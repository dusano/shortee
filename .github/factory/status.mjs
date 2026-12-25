// Writes the status of a factory run to an issue (or, for a pull request with no issue, to the pull request).
//
// The first comment of the factory on the issue is the status of the run: one line per step
// (① triage, ② memento change, ③ memento check, ④ memento review, ⑤ regeneration, ⑥ preview, ⑦ production).
// Each call edits that comment, which notifies nobody. A new comment, which notifies everyone who follows the
// issue, is posted only when the run ends: when a step fails, or with --final, which the step that ends a
// successful run passes. (Questions and hand-overs to a developer are comments of their own.)
//
// Both comments are written for the notification email first, for a developer who knows the repository but not
// this issue. The status comment is created with the context of the issue (title, author, description) and becomes
// the list of steps at the next call: `--list` from a job right after the gate, or the next step. GitHub writes the
// email shortly after a comment is created, so it may show either version; both read well. The final comment gives
// the outcome of every step that ran, and stays as it is.
//
// Usage: node status.mjs [--final] <number> <step 1-7> <started|success|failure|skipped|waiting|escalated> [note]
//        node status.mjs --list <number>   (turns the status comment into the list of steps; changes no step)
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID.

const args = process.argv.slice(2);
const listOnly = args[0] === '--list';
const final = args[0] === '--final';
if (listOnly || final) args.shift();
const [number, stepArg, state, note = ''] = args;
const step = Number(stepArg);
const STEPS = ['triage', 'memento change', 'memento check', 'memento review', 'regeneration', 'preview', 'production'];
const MARKS = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
const ICONS = { pending: '⚪', started: '🟡', success: '🟢', failure: '🔴', skipped: '⚫', waiting: '⏸️', escalated: '🟣' };
const MARKER = '<!-- factory-status -->';

if (!listOnly && (!number || !(step >= 1 && step <= STEPS.length) || !(state in ICONS) || state === 'pending')) {
  console.error('usage: status.mjs [--final] <number> <step 1-7> <started|success|failure|skipped|waiting|escalated> [note]');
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

const render = (steps) =>
  [
    MARKER,
    `<!-- factory-state ${JSON.stringify(steps)} -->`,
    '**Factory run**',
    '',
    ...steps.map((s, i) => {
      const detail = [s.note, s.run ? `[run](${s.run})` : ''].filter(Boolean).join(' · ');
      return `${ICONS[s.state]} ${MARKS[i]} ${STEPS[i]}${detail ? ` — ${detail}` : ''}`;
    }),
  ].join('\n');

async function findStatusComment() {
  for (let page = 1; ; page++) {
    const comments = await api(`/issues/${number}/comments?per_page=100&page=${page}`);
    const found = comments.find((c) => c.body?.startsWith(MARKER));
    if (found || comments.length < 100) return found;
  }
}

// The email of the status comment: what the issue asks and who asked.
function startEmail(item, steps) {
  const kind = item.pull_request ? 'pull request' : 'issue';
  const author = item.user?.login ?? 'someone';
  // The request is quoted with its mentions defused, so the quote notifies nobody again.
  let request = (item.body ?? '').trim().replace(/@(?=[\w-])/g, '@\u200b');
  if (request.length > 600) request = `${request.slice(0, 600).trimEnd()} …`;
  const quote = request ? request.split('\n').map((line) => `> ${line}`).join('\n') : '> (no description)';
  return [
    MARKER,
    `<!-- factory-state ${JSON.stringify(steps)} -->`,
    `🏭 **The factory started on #${number}: ${item.title}**`,
    '',
    `${kind[0].toUpperCase()}${kind.slice(1)} by @${author}:`,
    '',
    quote,
    '',
    `[Follow the run](${runUrl})`,
  ].join('\n');
}

// The email of the final comment: the issue, and the outcome of every step that ran (the pull request, the notes of the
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
    ...steps.flatMap((s, i) => (s.state === 'pending' ? [] : [`${ICONS[s.state]} ${MARKS[i]} ${STEPS[i]}${s.note ? ` — ${s.note}` : ''}  `])),
    '',
    `[See the run](${runUrl})`,
  ].join('\n');
}

try {
  const existing = await findStatusComment();
  if (listOnly) {
    const steps = existing && readState(existing.body);
    if (steps) await api(`/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body: render(steps) }) });
    console.log(`#${number}: ${steps ? 'the status shows the list of steps' : 'no status comment'}`);
  } else {
    await writeStatus(existing);
  }
} catch (err) {
  // The status is a report: an error here never fails the factory.
  console.log(`::warning::Cannot write the status to #${number}: ${err.message}`);
}

// Writes one step to the status comment, and the final comment when the run ends.
async function writeStatus(existing) {
  const fresh = STEPS.map(() => ({ state: 'pending', note: '', run: '' }));
  // A new triage starts a new run: the later steps go back to pending.
  let steps = existing ? readState(existing.body) ?? fresh : fresh;
  // A status written with fewer steps (an older version of the factory) gets the missing ones as pending.
  steps = fresh.map((empty, i) => steps[i] ?? empty);
  if (step === 1 && state === 'started') steps = fresh;
  steps[step - 1] = { state, note, run: runUrl };

  if (existing) {
    await api(`/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body: render(steps) }) });
  } else {
    // A new status comment is the message for the email; it becomes the list at the next call.
    const item = await api(`/issues/${number}`);
    await api(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: startEmail(item, steps) }) });
  }

  // The run ends: one comment, so that whoever follows the issue hears of it once.
  if (state === 'failure' || (final && state === 'success')) {
    const item = await api(`/issues/${number}`);
    await api(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: endEmail(item, steps) }) });
  }
  console.log(`#${number}: ${MARKS[step - 1]} ${STEPS[step - 1]} ${state}${note ? ` (${note})` : ''}`);
}
