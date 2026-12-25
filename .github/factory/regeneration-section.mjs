// Writes the section `Regeneration` of the pull request, as markdown on stdout: the result, the commit of the memento,
// the time of the regeneration, the tests, and a table of the modules.
//
// Usage: node regeneration-section.mjs
// Environment: RESULT (the result of the job regenerate: success, failure or cancelled), SUMMARY (the JSON of
// regeneration-summary.mjs), SHA, UNIT, CONFORMANCE, RUN_URL.
const { RESULT = '', SUMMARY = '', SHA = '', UNIT = '', CONFORMANCE = '', RUN_URL = '' } = process.env;
const ICONS = { done: '✅', failed: '❌', todo: '⚪', 'in progress': '🟡', retrying: '🟡', unknown: '❔' };

let summary = { modules: [], duration_ms: null, error: null };
try {
  if (SUMMARY) summary = { ...summary, ...JSON.parse(SUMMARY) };
} catch {
  // An unreadable summary shows as a regeneration without modules.
}

const nbsp = (text) => text.replaceAll(' ', '&nbsp;');
const duration = (ms) => {
  const s = Math.round(ms / 1000);
  return nbsp(s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`);
};
const commit = SHA ? ` from the memento at \`${SHA.slice(0, 7)}\`` : '';
const time = typeof summary.duration_ms === 'number' ? ` in ${duration(summary.duration_ms)}` : '';
const modules = summary.modules;
const done = modules.filter((m) => m.status === 'done').length;
const specs = modules.reduce((n, m) => n + m.specs, 0);
const counts = `${done} of ${modules.length} modules, ${specs} functional specs`;
const tests = [UNIT && `${UNIT} unit tests`, CONFORMANCE && `${CONFORMANCE} conformance tests`].filter(Boolean).join(' and ');

const lines = [];
if (RESULT === 'success') {
  lines.push(`> ✅ **${counts}.** The code was regenerated${commit}${time}.${tests ? ` ${tests} pass.` : ''}`);
} else if (RESULT === 'cancelled') {
  lines.push(`> ⚫ **The regeneration was cancelled** by a newer run.`);
} else {
  lines.push(`> ❌ **The regeneration failed: ${done} of ${modules.length} modules done.** See [the run](${RUN_URL}): the last message of Claude Code says why.`);
}
if (summary.error) lines.push('', `> ${summary.error}`);
if (modules.length) {
  lines.push('', '| Module | Functional specs | Status |', '|---|---|---|');
  for (const m of modules) lines.push(`| \`${m.name}\` | ${m.specs} | ${ICONS[m.status] ?? '❔'} ${m.status} |`);
}
console.log(lines.join('\n'));
