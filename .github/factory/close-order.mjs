// Closes the issue of an order that is live as completed, which the order desk shows to its user as done.
//
// Only an order: an issue that the order desk created (the GitHub App in ORDER_DESK_APP). On other issues, the person who
// asked tries the change live and closes the issue.
//
// Usage: node close-order.mjs <issue>
// Prints `closed` when it closed the issue. Environment: GH_TOKEN, GITHUB_REPOSITORY, ORDER_DESK_APP.
import { request } from './gate.mjs';
import { orderDeskIn, same } from './turn.mjs';

const number = process.argv[2];
if (!/^\d+$/.test(number ?? '')) {
  console.error('usage: close-order.mjs <issue>');
  process.exit(2);
}

const issue = await request(`/issues/${number}`);
if (issue.state === 'open' && same(orderDeskIn(process.env), issue.user.login)) {
  await request(`/issues/${number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
  console.log('closed');
}
