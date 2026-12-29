// Writes the prompt of a Claude Code session of the factory from its template.
//
// Every {{KEY}} becomes its value. A part only for issues, only for revision rounds or only for a change that a developer
// approved stands between <!-- issue --> and <!-- /issue --> (or revision, or approval): the part of the mode is kept
// (without its markers), the others are left out. With the mode none (a prompt without such parts), all are left out.
//
// Usage: node prompt.mjs <template> <output> <issue|revision|approval|none> [KEY=VALUE ...]
import { readFileSync, writeFileSync } from 'node:fs';

export function render(template, mode, values) {
  let text = template;
  for (const block of ['issue', 'revision', 'approval']) {
    const re = new RegExp(`<!-- ${block} -->\\n?([\\s\\S]*?)<!-- /${block} -->\\n?`, 'g');
    text = text.replace(re, (_, body) => (block === mode ? body : ''));
  }
  for (const [key, value] of Object.entries(values)) text = text.replaceAll(`{{${key}}}`, value);
  const left = text.match(/\{\{[A-Z_]+\}\}/);
  if (left) throw new Error(`No value for ${left[0]}`);
  return text;
}

if (process.argv[1]?.endsWith('prompt.mjs')) {
  const [template, output, mode, ...pairs] = process.argv.slice(2);
  if (!template || !output || !['issue', 'revision', 'approval', 'none'].includes(mode)) {
    console.error('usage: prompt.mjs <template> <output> <issue|revision|approval|none> [KEY=VALUE ...]');
    process.exit(2);
  }
  const values = Object.fromEntries(pairs.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
  writeFileSync(output, render(readFileSync(template, 'utf8'), mode, values));
}
