# shortee

Shortee is a URL shortener demo app. This repository has its memento: the `***plain` specs in the folder [`plain`](plain).

- [`plain/shortee.plain`](plain/shortee.plain): the top module, with the functions of the app.
- [`plain/app-shell.plain`](plain/app-shell.plain): the page layout.
- [`plain/template/shortee-stack.plain`](plain/template/shortee-stack.plain): the tech stack (Express 5, TypeScript, Node.js 22, pnpm, Tailwind CSS, Vitest).
- [`plain/tests`](plain/tests): the test scenarios.
- [`plain/test_scripts`](plain/test_scripts): the scripts that run the tests.

## Regeneration

The regenerative software factory regenerates the code from the memento.

- To change the memento from an issue: add the label `factory` to the issue. The factory opens a pull request with the memento change and regenerates the code.
- [`regenerate.yaml`](regenerate.yaml) is the config file of the regeneration. It has no key `output`, so the regenerated code is not pushed to this repository.
