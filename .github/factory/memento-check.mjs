// Checks a change of the memento: only its definitions, functional specs and tests may change.
//
// The check compares the content of the memento, not its files. The content is what `plain-parser parse` reads
// from the top module of factory.yaml (key `spec`): every module of its base chain with its imported modules and
// Liquid templates resolved, the test plain files, and the files that the specs link to. How the content is laid
// out in files (frontmatter, modules, imports, config.yaml) does not matter, only the content it gives.
//
// Allowed: any change of the definitions, the functional specs (new, changed or deleted functionalities), the
// conformance and acceptance tests, and the resources that only they link to.
// Not allowed: any change of the implementation reqs and the test reqs (an added, removed or changed req), and of
// a file that one of them links to (such as a test script). A memento that plain-parser cannot read fails too.
//
// Besides the content, no other file of the repository may change: a changed, new or deleted file must be a
// .plain file in the folder of the top module, or a resource that only the parts above link to. So config.yaml,
// the test scripts, factory.yaml and any file outside the memento fail (files that git ignores are left out).
//
// It prints the changes: definitions, functionalities (`<module>:<func-id>`: new, changed, deleted, and those
// whose tests changed) and resources.
//
// Usage: node memento-check.mjs [--base <commit>] [--head <commit>] [--json <file>]
//   --base  the commit before the change (default HEAD)
//   --head  the commit with the change (default: the working tree)
//   --json  also write the result as JSON to this file
// Exit code: 0 the change is allowed, 1 it is not, 2 the check could not run.
// Needs git and plain-parser (installed with rs-toolkit) on the PATH.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const FORMAT_VERSION = 2; // the version of the JSON of plain-parser parse that this check reads
const FIXED_SECTIONS = ['implementation reqs', 'test reqs'];
const TEST_KINDS = ['conformance_tests', 'acceptance_tests'];

class CheckError extends Error {}

function parseArgs(argv) {
  const args = { base: 'HEAD', head: null, json: null };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in args) || argv[i + 1] === undefined) {
      throw new CheckError('usage: memento-check.mjs [--base <commit>] [--head <commit>] [--json <file>]');
    }
    args[key] = argv[++i];
  }
  return args;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

// The files of the repository that differ between base and head (head null: the working tree, with its
// untracked files): [{ file, kind }].
function changedFiles(base, head) {
  const diff = head === null
    ? git('diff', '--name-status', '-z', '--no-renames', base)
    : git('diff', '--name-status', '-z', '--no-renames', base, head);
  const fields = diff.split('\0').filter(Boolean);
  const files = [];
  const kinds = { A: 'new', D: 'deleted' };
  for (let i = 0; i + 1 < fields.length; i += 2) files.push({ file: fields[i + 1], kind: kinds[fields[i][0]] ?? 'changed' });
  if (head === null) {
    for (const file of git('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean)) {
      files.push({ file, kind: 'new' });
    }
  }
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

// A folder with the files of a commit (removed at the end), or the working tree for null.
function tree(commit, cleanup) {
  if (commit === null) return process.cwd();
  try {
    git('rev-parse', '--verify', '--quiet', `${commit}^{commit}`);
  } catch {
    throw new CheckError(`unknown commit: ${commit}`);
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'memento-check-'));
  cleanup.push(dir);
  execFileSync('sh', ['-c', 'git archive "$1" | tar -x -C "$2"', 'sh', commit, dir]);
  return dir;
}

// The value of a top-level key of a simple YAML file.
function yamlValue(text, key) {
  const match = text.match(new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm'));
  return match ? match[1].replace(/^["']|["']$/g, '') : null;
}

// Whitespace at the ends of lines and at the end does not count as a change.
function normalize(text) {
  return (text ?? '').split('\n').map((line) => line.trimEnd()).join('\n').trim();
}

// The files that an item links to, as paths from the folder of the top module: plain-parser resolves each
// target (relative to the file that links it) in its map `resources`.
function targets(item, resources) {
  return (item.linked_resources ?? []).map(({ target }) => path.posix.normalize(resources[target] ?? target));
}

// The content of the memento in a folder: what plain-parser parse reads from its top module.
function content(root, label) {
  const factory = path.join(root, 'factory.yaml');
  if (!existsSync(factory)) throw new CheckError(`${label}: factory.yaml not found`);
  const spec = yamlValue(readFileSync(factory, 'utf8'), 'spec');
  if (!spec) throw new CheckError(`${label}: factory.yaml has no key spec`);
  const dir = path.join(root, path.dirname(spec));
  const run = spawnSync('plain-parser', ['parse', path.basename(spec)], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw new CheckError(`plain-parser cannot run: ${run.error.message}`);
  if (run.status !== 0) return { spec, error: (run.stderr || run.stdout).trim() };
  const parsed = JSON.parse(run.stdout);
  if (Number(parsed.format_version) !== FORMAT_VERSION) {
    throw new CheckError(`plain-parser parse gives format_version ${parsed.format_version}; this check reads ${FORMAT_VERSION}`);
  }

  const result = {
    spec,
    definitions: new Set(),
    fixed: new Map(FIXED_SECTIONS.map((name) => [name, new Set()])),
    functionalities: new Map(), // <module>:<func-id> -> { spec, tests }
    links: { free: new Set(), fixed: new Set() }, // linked files, relative to the folder of the top module
    read: (target) => {
      const file = path.join(dir, target);
      return existsSync(file) ? readFileSync(file) : null;
    },
  };
  const resources = parsed.resources ?? {};
  const link = (items, kind) => {
    for (const item of items ?? []) for (const target of targets(item, resources)) result.links[kind].add(target);
  };
  for (const { module, tree: sections } of parsed.modules) {
    for (const item of sections.definitions ?? []) result.definitions.add(normalize(item.markdown));
    link(sections.definitions, 'free');
    for (const name of FIXED_SECTIONS) {
      for (const item of sections[name] ?? []) result.fixed.get(name).add(normalize(item.markdown));
      link(sections[name], 'fixed');
    }
    for (const f of sections['functional specs'] ?? []) {
      const tests = TEST_KINDS.flatMap((kind) =>
        (f[kind] ?? []).map((t) => `${kind} ${t.id}\n${normalize(t.text)}\n${targets(t, resources).join(' ')}`));
      result.functionalities.set(`${module}:${f.id}`, {
        spec: `${normalize(f.markdown)}\n${targets(f, resources).join(' ')}`,
        tests: tests.join('\n\n'),
      });
      link([f], 'free');
      for (const kind of TEST_KINDS) link(f[kind], 'free');
    }
  }
  return result;
}

function short(text) {
  const line = text.replace(/\s+/g, ' ');
  return line.length > 90 ? `${line.slice(0, 87)}...` : line;
}

function compare(before, after, files, base, head) {
  const result = {
    base,
    head,
    spec: after.spec,
    ok: true,
    violations: [],
    definitions: { added: 0, removed: 0 },
    functionalities: { new: [], changed: [], deleted: [], tests: [] },
    resources: [], // { file, kind }
  };
  const violation = (reason) => result.violations.push(reason);

  if (after.error) {
    violation(`plain-parser cannot read the memento: ${after.error}`);
    result.ok = false;
    return result;
  }

  for (const [name, items] of after.fixed) {
    const old = before.fixed.get(name);
    for (const item of items) if (!old.has(item)) violation(`${name}: added or changed: ${short(item)}`);
    for (const item of old) if (!items.has(item)) violation(`${name}: removed or changed: ${short(item)}`);
  }

  for (const item of after.definitions) if (!before.definitions.has(item)) result.definitions.added++;
  for (const item of before.definitions) if (!after.definitions.has(item)) result.definitions.removed++;

  const f = result.functionalities;
  for (const [id, now] of after.functionalities) {
    const old = before.functionalities.get(id);
    if (!old) {
      f.new.push(id);
      continue;
    }
    if (old.spec !== now.spec) f.changed.push(id);
    if (old.tests !== now.tests) f.tests.push(id);
  }
  for (const id of before.functionalities.keys()) if (!after.functionalities.has(id)) f.deleted.push(id);

  // Every changed file must be a .plain file of the memento folder or a resource of the parts that may change.
  const dir = path.posix.dirname(after.spec);
  const repoPath = (target) => path.posix.normalize(path.posix.join(dir, target));
  const free = new Set([...before.links.free, ...after.links.free].map(repoPath));
  const fixed = new Set([...before.links.fixed, ...after.links.fixed].map(repoPath));
  for (const { file, kind } of files) {
    if (file.endsWith('.plain') && (dir === '.' || file.startsWith(`${dir}/`))) continue;
    if (free.has(file) && !fixed.has(file)) continue; // judged with the resources below
    if (fixed.has(file)) continue; // reported with the resources below
    violation(`${file}: ${kind}, but it is not part of the memento (only .plain files and resources may change)`);
  }

  // The files that the content links to: those of the reqs may not change; the others may, if they stay text.
  const all = new Set([...before.links.free, ...before.links.fixed, ...after.links.free, ...after.links.fixed]);
  for (const target of [...all].sort()) {
    const old = before.read(target);
    const now = after.read(target);
    if (old !== null && now !== null && old.equals(now)) continue;
    const kind = old === null ? 'new' : now === null ? 'deleted' : 'changed';
    if (before.links.fixed.has(target) || after.links.fixed.has(target)) {
      violation(`${target}: ${kind}, but an implementation req or a test req links to it`);
    } else if (now !== null && now.includes(0)) {
      violation(`${target}: ${kind} resource that is not a text file`);
    } else {
      result.resources.push({ file: target, kind });
    }
  }

  result.ok = result.violations.length === 0;
  return result;
}

function report(result) {
  console.log(`Memento ${result.spec}: ${result.base} -> ${result.head}`);
  const d = result.definitions;
  console.log(`Definitions: ${d.added} added, ${d.removed} removed (a changed one counts as both)`);
  const f = result.functionalities;
  console.log(`Functionalities: ${f.new.length} new, ${f.changed.length} changed, ${f.deleted.length} deleted; tests changed for ${f.tests.length}`);
  for (const [label, list] of [['new', f.new], ['changed', f.changed], ['deleted', f.deleted], ['tests', f.tests]]) {
    for (const id of list) console.log(`  ${label.padEnd(8)} ${id}`);
  }
  console.log(`Resources: ${result.resources.length}`);
  for (const { file, kind } of result.resources) console.log(`  ${kind.padEnd(8)} ${file}`);
  if (result.ok) {
    console.log('PASS: only definitions, functional specs, tests and their resources changed.');
  } else {
    console.log(`FAIL: ${result.violations.length} change(s) outside definitions, functional specs, tests and their resources:`);
    for (const reason of result.violations) console.log(`  ${reason}`);
  }
}

const cleanup = [];
let code = 2;
try {
  const args = parseArgs(process.argv.slice(2));
  process.chdir(git('rev-parse', '--show-toplevel').trim());
  const before = content(tree(args.base, cleanup), `base ${args.base}`);
  if (before.error) throw new CheckError(`plain-parser cannot read the memento at ${args.base}: ${before.error}`);
  const after = content(tree(args.head, cleanup), args.head ?? 'working tree');
  const result = compare(before, after, changedFiles(args.base, args.head), args.base, args.head ?? 'working tree');
  report(result);
  if (args.json) writeFileSync(args.json, JSON.stringify(result, null, 2) + '\n');
  code = result.ok ? 0 : 1;
} catch (error) {
  console.error(`memento-check: ${error instanceof CheckError ? error.message : error.stack ?? error}`);
} finally {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
}
process.exit(code);
