// Assigns an issue to the developer who takes it over from the factory. GitHub notifies that person.
//
// The developer is the person in the repository variable FACTORY_DEVELOPER (a GitHub username). When it is not set, or
// GitHub does not assign that person, it is the first admin of the repository: the one with the oldest GitHub account,
// as GitHub does not say in which order it lists them. When that fails too, the issue is assigned to nobody. An error
// here never stops the hand-over.
//
// Returns { login, note }: who was assigned ('' for nobody), and for the developer, how to set the variable ('' when
// it is set and works).
export async function assignDeveloper(issue, env, fetcher = fetch) {
  const repo = env.GITHUB_REPOSITORY;
  const api = async (path, init = {}) => {
    const res = await fetcher(`https://api.github.com/repos/${repo}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${env.GH_TOKEN}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
      },
    });
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  // On stderr: the output of hand-over.mjs is the comment. One line, as a workflow command ends at the line break.
  const warn = (text) => console.error(`::warning::${text.replace(/\s+/g, ' ')}`);
  const assign = async (login) => {
    try {
      // GitHub answers with success and leaves out a person who cannot be assigned.
      const { assignees = [] } = await api(`/issues/${issue}/assignees`, { method: 'POST', body: JSON.stringify({ assignees: [login] }) });
      const found = assignees.find((a) => a.login.toLowerCase() === login.toLowerCase());
      if (!found) warn(`GitHub does not assign #${issue} to ${login}: do they have access to the repository?`);
      return found?.login ?? '';
    } catch (err) {
      warn(`Cannot assign #${issue} to ${login}: ${err.message}`);
      return '';
    }
  };

  const chosen = (env.FACTORY_DEVELOPER ?? '').trim().replace(/^@/, '');
  if (chosen) {
    const login = await assign(chosen);
    if (login) return { login, note: '' };
  }

  const problem = chosen
    ? `GitHub could not assign \`${chosen}\`, the person in \`FACTORY_DEVELOPER\``
    : '`FACTORY_DEVELOPER` is not set';
  let login = '';
  try {
    const admins = await api('/collaborators?permission=admin&per_page=100');
    const first = admins.filter((a) => a.type !== 'Bot').sort((a, b) => a.id - b.id)[0];
    if (first) login = await assign(first.login);
  } catch (err) {
    warn(`Cannot list the admins of the repository: ${err.message}`);
  }
  const settings = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/settings/variables/actions`;
  const who = login ? `Assigned to **${login}**, the first admin,` : 'Assigned to nobody,';
  warn(`${who.replaceAll('*', '')} because ${problem.replaceAll('`', '')}. Set it to a GitHub username: ${settings}`);
  return {
    login,
    note: `${who} because ${problem}. Choose who takes over: set \`FACTORY_DEVELOPER\` to a GitHub username in the [repository variables](${settings}).`,
  };
}
