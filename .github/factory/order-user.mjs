// Finds the user of an order, whose custom Shortee the change goes to, and checks that its pull request goes into the branch
// where the change belongs (base-branch.mjs).
//
// Only an order has a user. The change of any other issue goes to the default Shortee, which an order never does: when the
// user cannot be found, or the branch is another one, this is a problem, and nothing may be merged or deployed.
//
// Usage: node order-user.mjs <issue> <branch that the pull request goes into>
// Writes `user` (empty for an issue that is not an order) or `problem` to GITHUB_OUTPUT.
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT, ORDER_DESK_APP, DEFAULT_BRANCH.
import { appendFileSync } from 'node:fs';
import { customBranch, orderUser } from './base-branch.mjs';
import { request } from './gate.mjs';

const [number, base] = process.argv.slice(2);
if (!/^\d+$/.test(number ?? '') || !base) {
  console.error('usage: order-user.mjs <issue> <branch>');
  process.exit(2);
}

let line;
try {
  const user = orderUser(await request(`/issues/${number}`).catch((error) => {
    console.error(error.message);
    throw new Error(`the issue #${number} could not be read`);
  }));
  const branch = user ? customBranch(user) : process.env.DEFAULT_BRANCH;
  line = base === branch ? `user=${user}` : `problem=it goes into the branch ${base}, not into ${branch}`;
} catch (error) {
  line = `problem=${error.message}`;
}
console.log(line);
appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
