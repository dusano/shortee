// Reads the stream-json output of `claude -p` from stdin. Prints one line per tool call and message, as they come
// (the tool, and the command, file or skill it is for; never the contents of files or the output of commands) and
// the last message of Claude Code in full, which says what it did or why it stopped. Writes the session as a JSON
// array to the file given as the argument. Exits 1 when the session ends with an
// error or without a result.
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';

const [out] = process.argv.slice(2);
const started = Date.now();
const messages = [];
let result = null;

const clock = () => {
  const s = Math.round((Date.now() - started) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const short = (text, n = 160) => {
  const line = String(text ?? '').split('\n').find((l) => l.trim()) ?? '';
  return line.length > n ? `${line.slice(0, n)}…` : line;
};
const describe = (tool) => {
  const i = tool.input ?? {};
  switch (tool.name) {
    case 'Bash': return short(i.command);
    case 'Read': case 'Write': case 'Edit': return i.file_path ?? '';
    case 'Glob': case 'Grep': return short(i.pattern);
    case 'Skill': return i.skill ?? i.command ?? '';
    case 'TodoWrite': {
      const doing = (i.todos ?? []).find((t) => t.status === 'in_progress');
      return doing ? `now: ${short(doing.content ?? doing.activeForm)}` : '';
    }
    default: return '';
  }
};

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    console.log(line);
    continue;
  }
  messages.push(m);
  if (m.type === 'system' && m.subtype === 'init') console.log(`[${clock()}] Claude Code started (${m.model ?? 'model unknown'})`);
  if (m.type === 'assistant') {
    for (const c of m.message?.content ?? []) {
      if (c.type === 'tool_use') console.log(`[${clock()}] ${c.name} ${describe(c)}`.trimEnd());
      if (c.type === 'text' && c.text.trim()) console.log(`[${clock()}] » ${short(c.text)}`);
    }
  }
  if (m.type === 'result') result = m;
}

writeFileSync(out, JSON.stringify(messages, null, 2));
if (!result) {
  console.log(`::error::Claude Code ended without a result.`);
  process.exit(1);
}
// The last message says what Claude Code did, or why it stopped: a session can end with success without doing its
// work, and the checks after it then need this to explain their failure.
if (result.result?.trim()) {
  console.log('::group::The last message of Claude Code');
  console.log(result.result.trim());
  console.log('::endgroup::');
}
const cost = typeof result.total_cost_usd === 'number' ? `, $${result.total_cost_usd.toFixed(2)}` : '';
console.log(`[${clock()}] ${result.subtype}: ${result.num_turns} turns${cost}, ${result.permission_denials?.length ?? result.permission_denials_count ?? 0} denied tool call(s)`);
if (result.is_error || result.subtype !== 'success') {
  console.log(`::error::Claude Code failed (${result.subtype}): ${short(result.result ?? '', 500)}`);
  process.exit(1);
}
