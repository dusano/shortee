// Summarizes a regeneration for the pull request: its modules in regeneration order, the functional specs of each,
// the status of each, and the time of the Claude Code session. Prints the summary as JSON.
//
// The modules and their functional specs come from plain-parser, which reads the memento itself. Only the status of
// each module comes from the regeneration plan that Claude Code wrote (the factory's own tests check the result).
//
// Usage: node regeneration-summary.mjs <spec> <regeneration-plan.md> <claude-execution-output.json>
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

const [spec, planFile, executionFile] = process.argv.slice(2);
const STATUSES = new Set(['todo', 'in progress', 'retrying', 'done', 'failed']);
const summary = { modules: [], duration_ms: null, error: null };

// The status of each module, from the rows of the plan's table: | order | module | ... | status |
const statuses = new Map();
if (planFile && existsSync(planFile)) {
  for (const line of readFileSync(planFile, 'utf8').split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length >= 3 && /^\d+$/.test(cells[0])) {
      const status = cells[cells.length - 1].toLowerCase();
      statuses.set(cells[1], STATUSES.has(status) ? status : 'unknown');
    }
  }
}

try {
  const out = execFileSync('plain-parser', ['parse', basename(spec)], {
    cwd: dirname(spec),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsed = JSON.parse(out);
  summary.modules = parsed.modules.map((m) => ({
    name: m.module,
    specs: (m.tree?.['functional specs'] ?? []).length,
    status: statuses.get(m.module) ?? 'unknown',
  }));
} catch (err) {
  summary.error = `plain-parser cannot read the memento: ${String(err.message).split('\n')[0]}`;
}

if (executionFile && existsSync(executionFile)) {
  try {
    const result = JSON.parse(readFileSync(executionFile, 'utf8')).find((m) => m.type === 'result');
    if (typeof result?.duration_ms === 'number') summary.duration_ms = result.duration_ms;
  } catch {
    // No time: the summary leaves it out.
  }
}

console.log(JSON.stringify(summary));
