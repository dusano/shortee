// Whose turn it is on an issue, from the history of its labels.
//
// - With the label factory:needs-developer, it is the turn of the developers, the people with write access to the repository:
//   nobody else can start the factory, answer it, ship, or start a revision round.
// - Without it, it is the turn of the people of the issue: its author and the starter. The developers can still start and ship,
//   but their comments start nothing, except on an issue that they opened.
//
// Everyone with the role Triage can remove a label, so its absence proves nothing: only a developer and the factory
// itself can give an issue back. When someone else removes the label, the issue stays with the developers.
//
// The starter is who last started the factory with factory:build. A label that the factory refused, because the issue
// was with a developer, does not count; neither does one that the factory added back itself after an approval.
//
// The order desk starts the factory too, on the issues that it creates from the orders of users. It is the only bot that can be
// the starter: the GitHub App in the repository variable ORDER_DESK_APP.
export const BUILD = 'factory:build';
export const NEEDS_DEVELOPER = 'factory:needs-developer';

export const same = (a, b) => !!a && a.toLowerCase() === (b ?? '').toLowerCase();

export const isIn = (logins, login) => logins.some((l) => same(l, login));

// The username of the order desk on GitHub, such as shortee-factory[bot]; empty when ORDER_DESK_APP, the name of its GitHub App in
// its address (github.com/apps/<name>), is not set.
export const orderDeskIn = (env) => {
  const app = (env.ORDER_DESK_APP ?? '').trim().replace(/^@/, '').replace(/\[bot\]$/, '');
  return app && `${app}[bot]`;
};

// The developers among the collaborators of the repository (GET /collaborators): the roles write, maintain and admin, and
// custom roles with write access.
export const developersIn = (collaborators) => collaborators.filter((c) => c.type !== 'Bot' && c.permissions?.push).map((c) => c.login);

// `events` are those of the issue (GET /issues/<n>/events), oldest first; `developers` are usernames;
// `orderDesk` is the one of the order desk.
// Returns { withDeveloper, starter, startedAt }.
export function turnOf(events, developers, orderDesk = '') {
  const turn = { withDeveloper: false, starter: '', startedAt: '' };
  for (const { event, label, actor, created_at: at } of events) {
    const bot = actor?.type === 'Bot';
    const byDeveloper = isIn(developers, actor?.login);
    if (label?.name === NEEDS_DEVELOPER) {
      if (event === 'labeled') turn.withDeveloper = true;
      if (event === 'unlabeled' && (bot || byDeveloper)) turn.withDeveloper = false;
    }
    if (label?.name === BUILD && event === 'labeled' && (!bot || same(orderDesk, actor.login)) && (!turn.withDeveloper || byDeveloper)) {
      turn.starter = actor?.login ?? '';
      turn.startedAt = at ?? '';
    }
  }
  return turn;
}
