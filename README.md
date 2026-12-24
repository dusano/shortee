# shortee

Shortee is a URL shortener demo app. This repository has its memento: the `***plain` specs in the folder [`memento`](memento).

- [`memento/shortee.plain`](memento/shortee.plain): the top module, with the functions of the app.
- [`memento/app-shell.plain`](memento/app-shell.plain): the page layout.
- [`memento/template/shortee-stack.plain`](memento/template/shortee-stack.plain): the tech stack (Express 5, TypeScript, Node.js 22, pnpm, Tailwind CSS, Vitest).
- [`memento/tests`](memento/tests): the test scenarios.
- [`memento/test_scripts`](memento/test_scripts): the scripts that run the tests.

## Regeneration

The regenerative software factory regenerates the code from the memento.

- To change the memento from an issue: add the label `factory` to the issue. The factory opens a pull request with the memento change and regenerates the code. Its first comment on the issue is the status of the run (① memento change, ② regeneration, ③ preview, ④ production), which it edits at each step; a short comment marks the end of each step.
- [`regenerate.yaml`](regenerate.yaml) is the config file of the regeneration. It has no key `output`, so the regenerated code is not pushed to this repository.

## Deployment

The workflow [`deploy`](.github/workflows/deploy.yml) deploys the regenerated code to Cloud Run (project `plain-batch-renderer`, region `europe-west3`). It builds the code of a regeneration one time with [`deploy/Dockerfile`](deploy/Dockerfile) and pushes the image. There are two places:

- **The preview of a pull request.** After each successful regeneration of the head commit of an open pull request, the code runs at an address of its own. It is separate from the previews of other pull requests and from the production. The next deploy after the close of a pull request removes its preview.
- **The production** (the service `shortee`). After the merge of a pull request, the image of its last successful regeneration goes to production: the same code as in the preview, with no new regeneration. If the head commit of the pull request has no successful regeneration, the production is not changed.

The workflow tells the factory (`POST /deployed` of the regeneration service) when a deploy starts and ends. The factory writes it, as the GitHub App: to the status of the run and to the text of a factory pull request, or as a comment on a different pull request. The workflow writes no comment itself.

The workflow runs by itself, always with the workflow file of the main branch. It can also be run by hand: on the main branch for the production, on the branch of an open pull request for its preview.

- The job runs in the environment `deploy`. Its variables name the sign-in provider, the deployer account and the image repository.
- The two services (`shortee` and `shortee-preview`), their settings and the deployer account are in `Codeplain-ai/plain-renderer-infra` (`apps.json`, module `factory_app`). A deploy changes only the image, `APP_BASE_URL` and, for a preview, the tag of the pull request.
- The app keeps its data in memory, so a deploy or a restart loses it. The production and each preview run at most one instance.
