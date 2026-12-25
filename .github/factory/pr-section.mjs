// Writes one section of the text of a pull request, between <!-- factory:<name> --> and <!-- /factory:<name> -->, and
// leaves the rest of the text as it is. A section that is not there yet goes before the line `Closes #<n>`, under a
// heading of its own. The content comes from stdin.
//
// Usage: node pr-section.mjs <pull request> <name> <heading>   (content on stdin)
//        or import { writeSection } from it.
// Environment: GH_TOKEN, GITHUB_REPOSITORY.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const { GH_TOKEN, GITHUB_REPOSITORY } = process.env;

const api = async (path, init = {}) => {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};

export function replaceSection(body, name, heading, content) {
  const open = `<!-- factory:${name} -->`;
  const close = `<!-- /factory:${name} -->`;
  const block = `${open}\n${content}\n${close}`;
  const start = body.indexOf(open);
  const end = body.indexOf(close);
  if (start !== -1 && end > start) return body.slice(0, start) + block + body.slice(end + close.length);
  const section = `## ${heading}\n\n${block}\n\n`;
  const closes = body.search(/^Closes #\d+/m);
  if (closes !== -1) return body.slice(0, closes) + section + body.slice(closes);
  return `${body.trimEnd()}\n\n${section}`.trimEnd();
}

export async function writeSection(pr, name, heading, content) {
  try {
    const { body } = await api(`/pulls/${pr}`);
    const next = replaceSection(body ?? '', name, heading, content.trim());
    if (next !== body) await api(`/pulls/${pr}`, { method: 'PATCH', body: JSON.stringify({ body: next }) });
    console.log(`#${pr}: the section ${name} is written`);
  } catch (err) {
    // The section is a report: an error here never fails the factory.
    console.log(`::warning::Cannot write the section ${name} of #${pr}: ${err.message}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pr, name, heading] = process.argv.slice(2);
  if (!pr || !name || !heading) {
    console.error('usage: pr-section.mjs <pull request> <name> <heading>   (content on stdin)');
    process.exit(2);
  }
  await writeSection(pr, name, heading, readFileSync(0, 'utf8'));
}
