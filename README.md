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

## Deployment

The workflow [`deploy`](.github/workflows/deploy.yml) deploys the regenerated code to Cloud Run (project `plain-batch-renderer`, region `europe-west3`, service `shortee`). It runs by itself after each successful regeneration, when the factory completes the check `Regeneration` on the regenerated commit. It can also be run by hand on the branch to deploy. It takes the newest successful render of that commit from `gs://plain-batch-renderer-renders/renders/plainlang-shortee/`, or the render given as input. It builds the code with [`deploy/Dockerfile`](deploy/Dockerfile), pushes the image and deploys it. The run's summary has the app's address.

- The job runs in the environment `deploy`. Its variables name the sign-in provider, the deployer account and the image repository.
- The service, its settings and the deployer account are in `Codeplain-ai/plain-renderer-infra` (`apps.json`, module `factory_app`). A deploy changes only the image and `APP_BASE_URL`.
- The app keeps its data in memory, so a deploy or a restart loses it, and the service runs at most one instance.
