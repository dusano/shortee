// Closes the open pull request of the factory for an issue that is closed: nobody waits for it any more.
//
// The job closed of factory-issue runs it when someone closes an issue. A run can be about to open the pull request at that
// moment, so the jobs that open one run it afterwards too: whichever comes last closes the pull request. A ship that is
// refused runs it as well, because of the next rule.
//
// An issue with the label factory:ship is left alone: the ship merges its pull request, or removes the label when it cannot.
// An issue that is open is left alone too. The branch is kept, so the pull request can be reopened.
//
// Usage: node close-pull.mjs <issue>
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_OUTPUT (gets `closed`: whether the factory stops working on
// the issue; and `groups`: the concurrency groups of the jobs that may still work on it, as JSON).
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { factoryPull, request } from './gate.mjs';
import { LABELS } from './labels.mjs';

const number = process.argv[2];
if (!/^\d+$/.test(number ?? '')) {
  console.error('usage: close-pull.mjs <issue>');
  process.exit(2);
}

const output = (closed, groups = []) => {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `closed=${closed}\ngroups=${JSON.stringify(groups)}\n`);
};

const issue = await request(`/issues/${number}`);
if (issue.state !== 'closed') {
  console.log(`Issue #${number} is open: its pull request stays open.`);
  output(false);
} else if (issue.labels.some((l) => l.name === LABELS.ship.name)) {
  console.log(`Issue #${number} is closed, but it has the label ${LABELS.ship.name}: the ship decides about its pull request.`);
  output(false);
} else {
  const pull = await factoryPull(number);
  if (pull) {
    await request(`/pulls/${pull.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) });
    console.log(`Closed pull request #${pull.number}.`);
    await request(`/issues/${pull.number}/comments`, {
      method: 'POST',
      body: JSON.stringify({
        body: `⚫ **Closed without merging, because issue #${number} was closed.** The branch \`${pull.head.ref}\` is kept.\n\nTo go on with this change, reopen the issue and this pull request. To start again from the issue, reopen the issue, then remove the label \`${LABELS.build.name}\` if it is there, and add it.`,
      }),
    }).catch((err) => console.log(`::warning::Cannot comment on #${pull.number}: ${err.message}`));
    // ⑦ of its run waited for the merge, which will not come. (status.mjs never fails.)
    const status = path.join(path.dirname(fileURLToPath(import.meta.url)), 'status.mjs');
    spawnSync('node', [status, '--if-exists', number, '7', 'skipped', `pull request #${pull.number} was closed without merging, because the issue was closed`], { stdio: 'inherit' });
  } else {
    console.log(`Issue #${number} has no open pull request of the factory.`);
  }
  // The regeneration runs on the branch, or after an approval on the approved commit.
  output(true, [
    `factory-issue-${number}`,
    `factory-regenerate-factory/issue-${number}`,
    ...(pull ? [`factory-regenerate-${pull.head.sha}`] : []),
  ]);
}
