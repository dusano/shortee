# shortee

Shortee is a URL shortener demo app, built by a **regenerative software factory**. Its source of truth is not code
but the **memento**: the `***plain` specs in [`shortee/memento/`](shortee/memento). Code is never written or committed by hand. On
each change, the factory changes the memento, then regenerates the code from it, tests the code, and builds an image
of it.

The factory runs as GitHub Actions, with [Claude Code](https://claude.com/claude-code) and
[rs-toolkit](https://github.com/plainlang/rs-toolkit). Fork the repository, add one secret, and you have your own.

## How a change happens

Everything happens on the issue: you never need to open the pull request.

1. **Open an issue** that says what the app should do differently, for example
   *"Show the number of short URLs created on the home page"*. If you can start the factory, it comments how.
2. **Add the label `factory:build`.** Anyone with the role Triage or higher can add it. Whoever adds it is the
   issue's **starter**.
3. **Follow the run on the issue.** The factory's first comment on the issue is the run's status. It edits that
   comment at each step (🟡 running, 🟢 done, ⏸️ waiting, ⚫ skipped, 🔴 failed), and links to the run.
   - If the request leaves a rule open, the factory **asks questions** in a comment, with the label
     `factory:needs-answers`. Answer in a comment (for example `1a, 2b`, or in your own words), and it continues.
   - If the request needs a developer (architecture, security, too big), it **hands the issue over** with the
     label `factory:needs-developer`, and says why. It assigns the issue to a developer, who takes over
     and answers on the issue. See [Whose turn it is](#whose-turn-it-is).
4. **Try the change.** When the preview is ready, the status gives its link (or how to run it locally).
   - **Comment on the issue** to have the factory change it, for example *"The disclaimer should be at the bottom of
     the page"*. See [Feedback](#feedback).
5. **Add the label `factory:ship`** to put it live. The issue author, the starter and developers can: the factory
   merges the pull request and deploys it (step ⑦). A maintainer can also merge the pull request from GitHub, which deploys it the same way.
6. **Try it live, and close the issue** if you are happy with it. The factory does not close it, except for [orders](#the-order-desk). For a further change,
   open a new issue: the factory does not act on comments once the change is merged.

**Changed your mind?** Close the issue: the factory stops working on it and closes its pull request without merging it.
GitHub then shows the issue as *not planned*, also when you closed it as completed: nothing went live.
The branch is kept, so you can go on later: reopen the issue and the pull request. (With the label `factory:ship` on the
issue, the factory still ships it.)

The factory reads the comments of the issue author, of the starter and of developers. You get two
emails per run: one when the status comment is created, and one when the run ends (or fails).

## Whose turn it is

The label `factory:needs-developer` says who can use the factory on an issue:

| | Label on: a developer's turn | Label off: the turn of the issue author and the starter |
|---|---|---|
| `factory:build`, `factory:ship` | only developers; the factory removes the label from anyone else, and says why | anyone who can add labels starts it; the author, the starter and developers ship it |
| Comments | only those of developers start something | only those of the author and the starter start something |

The factory reads the comments of all of them; this is only about what starts it. Without the label, a comment by a
developer starts nothing, also when they are the starter, except on an issue that they opened themselves.

**A developer is anyone with write access** to the repository (the role Write, Maintain or Admin). The variable
`FACTORY_DEVELOPER` only says whom the factory assigns and asks first. Any developer can **give the issue back** by removing
the label, by adding `factory:build` again, or by
[approving the pull request](#when-a-developer-has-to-decide). To keep the last word, they add the label again. When
someone else removes the label, the factory puts it back.

## The steps

| Step | What happens | Workflow |
|---|---|---|
| ① triage | Claude Code reads the issue and the memento, and decides: implement, ask questions (at most 3 rounds), or hand over to a developer. | [`factory-issue`](.github/workflows/factory-issue.yml) |
| ② memento change | Claude Code changes the memento with the rs-toolkit skills. | `factory-issue` |
| ③ memento check | A script checks that only the definitions, functional specs, tests and their resources changed. Any other change needs [the approval of a developer](#when-a-developer-has-to-decide). | `factory-issue` |
| ④ memento review | A second Claude Code session reviews the change: is it dangerous, unwanted or wrong? When it approves, the factory opens the pull request on the branch `factory/issue-<number>`. | `factory-issue` |
| ⑤ regeneration | Claude Code regenerates the code with the rs-toolkit regeneration engine. The factory runs the unit and conformance tests itself, and keeps the tested code as the artifact `code-<commit>`. | [`factory-regenerate`](.github/workflows/factory-regenerate.yml) |
| ⑥ preview | The tested code is built into an image for `linux/amd64` and `linux/arm64` and pushed to the GitHub Container Registry, then run on the preview host, if there is one. | [`factory-preview`](.github/workflows/factory-preview.yml) |
| ⑦ production | Waits for `factory:ship` (or a merge). Then the previewed image goes to production. | [`factory-production`](.github/workflows/factory-production.yml) |

Every step starts from an issue with the label `factory:build`. Pull requests of developers and changes to the factory
itself are not regenerated. The exceptions are [the router](#the-router) and [the order desk](#the-order-desk).

## Feedback

While the factory's pull request is open, a comment on the issue (or on the pull request) by someone
[whose turn it is](#whose-turn-it-is) starts a **revision round**. The factory reacts with 👀, reads the new comment together with the issue, the
earlier comments, reviews and comments on lines of the diff, and decides:

- **Revise.** Steps ② to ⑥ run again on the pull request's branch. The memento check and the memento review check the
  whole change of the pull request. The revision is a new commit (never a force push), listed in the pull request's
  **Revisions** section. The factory replies where you commented with what it changed, then comments again when the
  new preview is ready. The issue's status starts again at ①.
- **Reply.** The comment is a question, asks for something the memento already does, or is unclear: the factory
  answers, and changes nothing.
- **Hand over.** The comment needs a developer (architecture, security, too big): the issue gets the label
  `factory:needs-developer`, and [the developer goes on](#when-a-developer-has-to-decide).

A newer comment cancels the round that is running. After 5 rounds on one pull request, the factory hands it to a
developer. Only a comment starts a round: a review, or a comment on a line of the diff, is read with the next one. To
stop the rounds, remove the label `factory:build` from the issue.

## When a developer has to decide

The factory may not change how the app is built or tested: the implementation and test requirements. When a request
needs such a change (for example, a new library), the memento check refuses it, and the factory:

- opens a pull request with the change, marks the refused lines, and asks a developer (`FACTORY_DEVELOPER`) for a review;
- assigns the issue to that developer, and tells the person who asked.

Any developer can go on in the pull request:

1. **Change anything in the memento,** on GitHub or by pushing to the branch. (Only the memento: with other files changed,
   the factory does not go on.)
2. **Approve the pull request:** *Files changed* → *Review changes* → *Approve*. The factory goes on with steps ④ to ⑥ for
   exactly the approved commit. After a later commit, approve again.

Only the approval of a developer (anyone with write access) counts. When the memento review (④) finds problems with the approved commit, the developer
corrects them, or approves the same commit again to overrule the review. Then comments start revision rounds as usual,
and the issue author or the starter ships with `factory:ship`. A revision may keep what the developer approved; any new change to the
requirements needs a new approval.

The same works whenever an issue with an open pull request of the factory has the label `factory:needs-developer`. If the
pull request has conflicts, resolve them before you approve.

## Labels

| Label | Who adds it | What it does |
|---|---|---|
| `factory:build` | a person with the role Triage or higher, or [the order desk](#the-order-desk) on an issue it created | starts the factory on the issue; whoever adds it is the starter |
| `factory:ship` | the issue author, the starter or a developer, or [the order desk](#the-order-desk) when the user of an order confirms the change | merges the factory's pull request and deploys it; the factory removes it from anyone else, and says why |
| `factory:needs-answers` | the factory | the factory waits for answers to its questions |
| `factory:needs-developer` | the factory, or a developer | [only developers can use the factory on the issue](#whose-turn-it-is), until one of them removes the label |

The factory creates the labels, with these names and descriptions, the first time an issue is opened (and renames
the labels `factory` and `factory:needs-info` of earlier versions).

## Giving people access

To let someone change the app by themselves, give them the role **Triage** on the repository (in an organization, a
team with that role is easiest). They can then open issues, start the factory with `factory:build`, steer it with
comments, and ship it with `factory:ship`. They cannot push, merge from GitHub, run workflows or read secrets, and they
change the app only through the memento, which the memento check and the memento review guard. Their runs use your
API key (of Amazon Bedrock or Anthropic): set a spending limit on it. `shortee-reset` stays with maintainers (it needs the role Write).

Anyone else who opens an issue gets a comment that only authorized users can use the factory, and how to ask for access. A
maintainer can also start the factory on their issue.

## Images, previews and production

Step ⑥ builds the image of the code with [`deploy/Dockerfile`](deploy/Dockerfile) and pushes it to
`ghcr.io/<owner>/<repo>` with two tags:

- `code-<hash>`: the hash of the code, so each version of the code is built once;
- `pr-<number>`: the latest image of a pull request.

Run any of them locally, then open http://localhost:8080 (Ctrl+C stops it):

```sh
docker run --rm --init -p 8080:8080 -e PORT=8080 -e APP_BASE_URL=http://localhost:8080 ghcr.io/<owner>/<repo>:pr-<number>
```

The pull request's **Preview** section gives this line with its own image.

The app reads three environment variables: `PORT`, the port it listens on, `APP_BASE_URL`, its public address, which
starts each short URL, and `DATA_DIR`, the folder where it keeps its short URLs (`/data` in the image). They survive a
new version only if permanent storage is mounted there, for example with `-v shortee-data:/data`. It must run as one
instance.

**Preview.** Without a preview host, the pull request says how to run its image locally. With
[Daytona](docs/deploy-daytona.md) as the preview host, each pull request also gets an address of its own.

**Production.** After `factory:ship` or a merge, `factory-production` takes the image the pull request was previewed
with, by digest, and checks that it was regenerated from the memento that is now on main (for an order, on the branch of its user). If it does not match (for example, another
pull request was merged in between), ⑦ is 🔴 and nothing is deployed.

- With [Railway](docs/deploy-railway.md) as the production host, it deploys the image there, and ⑦ is 🟢 with the
  address once the app answers.
- Without a production host, ⑦ is ⚫ and the factory comments on the issue what to deploy yourself: the image by
  digest, its settings, and a `docker run` line.

## The router

[shortee.me](https://shortee.me) has a small router in front of Shortee, with a memento of its own in
[`router/memento/`](router/memento/router.plain). The factory never changes it: developers do, with a pull request.

When a change of `router/memento/` is merged into main, the workflow
[`router-production`](.github/workflows/router-production.yml) regenerates its code, runs its tests, builds the image
`ghcr.io/<owner>/<repo>-router` and deploys it. If a step before the deployment fails, the running router stays. To
deploy the router of main without a change, run the workflow by hand.

A fork needs no router. For one, see [docs/deploy-railway.md](docs/deploy-railway.md#a-router-in-front-of-the-app).

## The order desk

Users who are logged in to [shortee.me](https://shortee.me) order changes to Shortee at `/_/factory`. These pages are the
order desk, with a memento of its own in [`order-desk/memento/`](order-desk/memento/order-desk.plain). It belongs to the
factory, not to Shortee: an order never changes it, only developers do, with a pull request. Each order becomes an
issue of this repository with the label `factory:build`, so the factory starts on it at once. The user follows the order
there, tries the preview, and puts the change live with the button `Make it live`, which adds `factory:ship`. The change goes
live only in the user's custom Shortee, which the factory creates with their first order. The factory then closes the issue, so
the order is done. Each user has a custom memento on the branch `custom/user-<ID>`: every order builds on the earlier ones of
this user and is merged there, so main never has any of them. Before each order, the factory brings everything but the memento
on this branch up to date from main. Changes of the default Shortee do not reach the custom ones. When the factory has questions or hands the issue
over, the user sees that a developer will take a look. The user gets an email when the change is ready to try, when it is live, and
when a developer has to take a look, so nobody has to wait on the page. A user has one open order at a time, and can place 20 in 24 hours.

It is deployed like the router, by
[`order-desk-production`](.github/workflows/order-desk-production.yml), as the image
`ghcr.io/<owner>/<repo>-order-desk`. It needs the router, which passes it the requests of logged-in users. To set it up, see
[docs/deploy-railway.md](docs/deploy-railway.md#the-order-desk).

## Set it up in your fork

1. **Fork** the repository.
2. **Allow pull requests from Actions:** Settings → Actions → General → Workflow permissions →
   *Allow GitHub Actions to create and approve pull requests*.
3. **Add an API key** for Claude Code: of Amazon Bedrock or of Anthropic. If both are set, the factory uses Bedrock.

   ```sh
   gh secret set AWS_BEARER_TOKEN_BEDROCK -R <owner>/<repo>   # Amazon Bedrock
   gh secret set ANTHROPIC_API_KEY -R <owner>/<repo>          # or Anthropic
   ```

   For Bedrock, create a long-term key in the [Amazon Bedrock console](https://console.aws.amazon.com/bedrock/) (a
   short-term key lasts 12 hours at most). The AWS account needs access to the Anthropic models, and Claude Opus 5.6
   needs the [data retention](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html) mode
   `aws_review` in the region. The region is `us-east-1`; for another one, set the variable `AWS_REGION`.

   `-R` names your repository. Without it, `gh` picks one from the folder you are in, and in a clone of a fork that
   can be the original repository. Each `gh` command here has it.

4. **Choose the developer** who takes over the issues that the factory cannot finish: Settings → Secrets and variables →
   Actions → **Variables** → *New repository variable*, with the name `FACTORY_DEVELOPER` and the person's GitHub
   username as the value. Until it is set, the first admin of the repository gets them.
5. **Open an issue.** The factory creates its labels and comments how to start it.
6. **Add the label `factory:build`.** The first run creates the image package in the GitHub Container
   Registry. A package of a public repository is usually public. If yours is not, and you want a preview host (which
   pulls the image without a login), make it public: your profile → **Packages** → the package → **Package settings**
   → **Change visibility** → **Public**.

Optional settings:

| Setting | Kind | What it does |
|---|---|---|
| `FACTORY_DEVELOPER` | variable | The GitHub username of the developer who takes over an issue from the factory. If not set, the first admin of the repository: the one with the oldest GitHub account. |
| `AWS_REGION` | variable | The AWS region of Amazon Bedrock; `us-east-1` if not set. |
| `FACTORY_MODEL` | variable | The model of Claude Code; `claude-opus-5-6` if not set. A Bedrock model ID, like `us.anthropic.claude-opus-5-6`, works only with the Bedrock key. |
| `PREVIEW_HOST` | variable | `daytona` for online previews; see [docs/deploy-daytona.md](docs/deploy-daytona.md). |
| `DAYTONA_API_KEY` | secret | The Daytona API key, for `PREVIEW_HOST=daytona`. |
| `PREVIEW_PLATFORMS` | variable | The platforms of the image; `amd64,arm64` if not set. `amd64` alone halves the build. |
| `PRODUCTION_HOST` | variable | `railway` to deploy what is shipped or merged; see [docs/deploy-railway.md](docs/deploy-railway.md). |
| `RAILWAY_TOKEN` | secret of the environment `production` | The Railway project token, for `PRODUCTION_HOST=railway`. |
| `PRODUCTION_URL` | variable | The address of production, for example `https://shortee.io`; the service's domain if not set. |
| `ROUTER_SERVICE` | variable | The name of the Railway service of [the router](#the-router); without it, no router is deployed. |
| `ORDER_DESK_SERVICE` | variable | The name of the Railway service of [the order desk](#the-order-desk); without it, no order desk is deployed. |
| `ORDER_DESK_APP` | variable | The name of the GitHub App of [the order desk](#the-order-desk), as in `github.com/apps/<name>`; without it, the factory does not start on orders. |

[`factory.yaml`](factory.yaml) names the top module and the versions of Node.js, pnpm, rs-toolkit and Claude Code
that the factory runs with.

### In an organization

An organization's settings can lock some of the repository's. An owner of the organization checks these first:

- **Pull requests from Actions:** the organization's **Settings** → **Actions** → **General** → *Allow GitHub Actions
  to create and approve pull requests*. Until it is allowed there, the repository's box (step 2) is greyed out.
- **Public packages:** the organization's **Settings** → **Packages** → *Package creation* → **Public**. A package of
  an organization starts private, and Railway and Daytona pull the image without a login. After the first image is
  pushed, make the package public: the organization's **Packages** → the package → **Package settings** → **Change
  visibility** → **Public**.

Give people access through a team with the role Triage (see [Giving people access](#giving-people-access)).

## Reset after a demo

[`shortee-reset`](.github/workflows/shortee-reset.yml) brings the repository back to a saved baseline: it restores
`shortee/memento/`, closes the factory's issues and pull requests, deletes their branches, removes the previews, and deploys
the baseline's image to production. See
[docs/shortee-reset.md](docs/shortee-reset.md).

```sh
gh workflow run shortee-reset -R <owner>/<repo> -f action=mark-baseline -f confirm=shortee   # once, to mark the baseline
gh workflow run shortee-reset -R <owner>/<repo>                                              # after each demo
```

Marking the baseline regenerates the memento on main, builds its image in your repository and deploys it to
production, every time (about 10 minutes). Try the app afterwards; if something is not right, mark it again.

## Security

- **Who can start it:** only users with the role Triage or higher can add labels, so only they can start the factory
  with `factory:build`, and only the issue author, the starter and developers (people with write access) can ship with
  `factory:ship`. The order desk, if you have one, starts it too, on the orders of users who are logged in: 20 in 24 hours
  for each user. These users also ship their own orders, without a role in the repository. Only the comments of these people, on the issue and on its pull request,
  reach Claude Code, and only those of someone [whose turn it is](#whose-turn-it-is) start a revision round. While the issue is with a developer, only developers can do any of this.
- **What Triage users can do:** start, steer and ship through the factory; nothing else (no push, no merge from
  GitHub, no workflows, no secrets).
- **What Claude Code can do:** the jobs that run Claude Code have no GitHub token and can only read the repository.
  It works in a copy of the folder of the app (`shortee/`), not in the checkout of the repository.
  The API key is kept out of the commands it runs, which run in a sandbox. Separate jobs check what it wrote (a valid
  decision, a memento change that passes the check) before writing it to the issue or the repository.
- **What runs the code:** the jobs that hold the preview host's key run none of the regenerated code; the app runs only
  inside the preview.
- **What is deployed:** the tested code. The factory checks the code's hash before building the image, and production
  gets the previewed image by digest, only if it matches the memento on main.

## Repository layout

| Path | What it is |
|---|---|
| [`shortee/memento/shortee.plain`](shortee/memento/shortee.plain) | The top module: the functions of the app. |
| [`shortee/memento/app-shell.plain`](shortee/memento/app-shell.plain) | The page layout. |
| [`shortee/memento/template/shortee-stack.plain`](shortee/memento/template/shortee-stack.plain) | The tech stack: Express 5, TypeScript, Node.js 22, pnpm, Tailwind CSS, Vitest. |
| [`shortee/memento/tests`](shortee/memento/tests) | The test scenarios of each functionality. |
| [`shortee/memento/test_scripts`](shortee/memento/test_scripts) | The scripts that run the unit and conformance tests. |
| [`shortee/memento/config.yaml`](shortee/memento/config.yaml) | The config of the regeneration; the code goes to `shortee/src/`, which is not committed. |
| [`.github/workflows`](.github/workflows) | The factory (`factory-*.yml`, with `factory-cache`, which keeps the cache of the sandbox tools) and `shortee-reset`. |
| [`.github/factory`](.github/factory) | The prompts of Claude Code and the scripts of the factory. |
| [`.github/actions`](.github/actions) | Claude Code without a GitHub token and the sandbox of its commands, the setup of the tools, the Daytona preview host and the Railway production host. |
| [`deploy/Dockerfile`](deploy/Dockerfile) | Builds the image of the code. |
| [`docs`](docs) | Setting up Daytona and Railway, and resetting after a demo. |

## Work on the memento locally

Open the repository in Claude Code with rs-toolkit installed (`npx @plainlang/rs-toolkit install`). The skills
change the memento (`add-feature`) and regenerate the code into `shortee/src/` (`regenerate`). Then run it:

```sh
cd shortee/src && pnpm install && pnpm build && PORT=3000 APP_BASE_URL=http://localhost:3000 node dist/server.js
```

Or take the tested code of a run: download its artifact `code-<commit>` into `shortee/src/`.
