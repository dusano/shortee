// The labels of the factory, with their exact names, colours and descriptions. Creates the missing ones, updates the
// ones that differ, and renames the labels of earlier versions of the factory (so issues keep them).
//
// Usage: node labels.mjs   (or import { LABELS } from it)
// Environment: GH_TOKEN, GITHUB_REPOSITORY.
import { pathToFileURL } from 'node:url';

export const LABELS = {
  build: {
    name: 'factory:build',
    color: '5319E7',
    description: 'Add to have the factory build this issue. Only the person who adds it can ship the result.',
    was: 'factory',
  },
  ship: {
    name: 'factory:ship',
    color: '5319E7',
    description: 'Add to put what the factory built live. Only the person who added factory:build can.',
  },
  answers: {
    name: 'factory:needs-answers',
    color: 'FBCA04',
    description: 'The factory waits for answers to its questions.',
    was: 'factory:needs-info',
  },
  developer: {
    name: 'factory:needs-developer',
    color: 'D93F0B',
    description: 'The factory handed the issue to a developer.',
  },
};

async function api(path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? {} : res.json();
}

export async function ensureLabels() {
  for (const { name, color, description, was } of Object.values(LABELS)) {
    const path = (n) => `/labels/${encodeURIComponent(n)}`;
    let label = await api(path(name));
    if (!label && was && (await api(path(was)))) {
      label = await api(path(was), { method: 'PATCH', body: JSON.stringify({ new_name: name, color, description }) });
      console.log(`Renamed the label ${was} to ${name}.`);
      continue;
    }
    if (!label) {
      await api('/labels', { method: 'POST', body: JSON.stringify({ name, color, description }) });
      console.log(`Created the label ${name}.`);
    } else if (label.color.toUpperCase() !== color || label.description !== description) {
      await api(path(name), { method: 'PATCH', body: JSON.stringify({ color, description }) });
      console.log(`Updated the label ${name}.`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The labels are a convenience: an error here never stops the factory.
  await ensureLabels().catch((err) => console.log(`::warning::Cannot set up the labels: ${err.message}`));
}
