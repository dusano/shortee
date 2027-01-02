// Finds the user of an order, whose custom Shortee the change goes to.
//
// Only an order has one: an issue that the order desk created (the GitHub App in ORDER_DESK_APP). The change of any other
// issue goes to the default Shortee. An order never does: when its user cannot be found, this is a problem, and nothing may
// be merged or deployed.
//
// Usage: node order-user.mjs <issue>
// Writes `user` (empty for an issue that is not an order) or `problem` to GITHUB_OUTPUT.
// Environment: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT, ORDER_DESK_APP.
import { appendFileSync } from 'node:fs';
import { request } from './gate.mjs';
import { orderDeskIn, same } from './turn.mjs';

const number = process.argv[2];
if (!/^\d+$/.test(number ?? '')) {
  console.error('usage: order-user.mjs <issue>');
  process.exit(2);
}

const output = (line) => {
  console.log(line);
  appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
};

try {
  const issue = await request(`/issues/${number}`);
  const isOrder = same(orderDeskIn(process.env), issue.user.login);
  // The order desk writes this line first (toIssue in the code of the order desk).
  const user = isOrder ? /^<!-- Shortee order, user ([a-z0-9]{12}) -->\r?\n/.exec(issue.body ?? '')?.[1] : '';
  output(user === undefined ? `problem=the order #${number} does not say whose Shortee it is for` : `user=${user}`);
} catch (error) {
  console.error(error.message);
  output(`problem=the issue #${number} could not be read`);
}
