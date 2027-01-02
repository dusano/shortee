# Production host: Railway

With [Railway](https://railway.com) as the production host, merging a pull request of the factory deploys its app to
production. Without a production host, the factory comments on the issue which image to deploy yourself.

## What it does

When a pull request of the factory is merged, the workflow `factory-production`:

1. finds the image that step ⑥ previewed for the pull request (the tag `pr-<number>`), and takes it by digest, so that
   production runs exactly the code that was reviewed;
2. checks that the image was regenerated from the memento that is now on main: from the last commit of the pull
   request, with no other change to the memento merged in between. If not, it deploys nothing and marks ⑦ failed;
3. points the Railway service at the image and deploys it, waits until the deployment is live and the app answers;
4. marks ⑦ of the issue: 🟢 live at the address (with a comment that asks the person who asked for the change to try it
   and close the issue), or 🔴 with a link to the run.

The run also appears as a deployment to the environment **production** of the repository on GitHub, with the address.

The app keeps its short URLs on a volume of the service, so they survive each deployment. Before it deploys, the factory
checks that the volume is there, and deploys nothing without it. Railway never runs two deployments on one volume, so the
app does not answer for a moment during each deployment.

## Set it up

1. **Choose a plan.** On the free plan, Railway puts a service to sleep after a few minutes without traffic, so the
   next short URL is slow to open. The Hobby plan ($5 a month, which includes $5 of usage) keeps it running; this app uses
   about $1 of it.
2. **Create the service** from an image the factory has already built:
   1. In Railway, **New Project** → **Empty Project**, then **Create** → **Docker Image**.
   2. Enter the image of a previewed pull request, for example `ghcr.io/<owner>/<repo>:pr-<number>` (the pull
      request's section **Preview** names it). Railway pulls it without a login, so the package must be public: your
      profile → **Packages** → the package → **Package settings** → **Change visibility** → **Public**.
   3. In the service's **Settings**: set the region (for example **EU West**, Amsterdam), keep one replica, and keep
      **Serverless** off.
   4. In **Variables**, add:

      | Variable | Value |
      |---|---|
      | `PORT` | `8080` |
      | `NODE_ENV` | `production` |
      | `APP_BASE_URL` | the address of the app, for example `https://shortee.io` |
      | `RAILWAY_RUN_UID` | `0`: Railway mounts volumes as root, so without it the app cannot write to its volume |

   5. Attach a **volume** to the service, with the mount path `/data`.
   6. **Deploy** the changes.
   7. On the Pro plan, turn on the **Daily** schedule in the service's **Backups** tab. Railway makes no backups on the
      Hobby plan: the volume then holds the only copy of the links, so copy the file `links.jsonl` from it now and then.
3. **Give it an address.** In the service's **Settings** → **Networking**:
   - **Generate Domain** gives an address on `up.railway.app`, which works at once.
   - **Custom Domain** adds your own (port `8080`). Railway shows the DNS records to create at your DNS provider: a
     CNAME, and a TXT record that proves the domain is yours. Railway issues the TLS certificate once both are in
     place.
   - For a root domain (`example.io`, not `www.example.io`), the DNS provider must support an ALIAS record or CNAME
     flattening. At Namecheap: **Advanced DNS** → **Add new record** → **ALIAS Record**, host `@`, value the target
     Railway gives. Then add the TXT record. Providers without either (Route 53, GoDaddy, and others listed by
     [Railway](https://docs.railway.com/networking/domains/working-with-domains)) can move their nameservers to
     Cloudflare, which flattens CNAMEs.
4. **Create a project token**: the project's **Settings** → **Tokens** (the project's settings, not the service's),
   for the environment `production`. A project token can change only that environment of that project. Store it as a
   secret of the GitHub environment `production` of your repository, the only environment the deploy job runs in, so
   that no other job can read it. The first command creates the environment; the second asks for the value:

   ```sh
   gh api -X PUT repos/<owner>/<repo>/environments/production
   gh secret set RAILWAY_TOKEN -R <owner>/<repo> --env production
   ```

   `-R` names your repository. Without it, `gh` picks one from the folder you are in, and in a clone of a fork that
   can be the original repository.

   A secret of the whole repository (the same command without `--env production`) also works, but every job can
   read it.

5. **Choose Railway as the production host**, and give the address the factory reports and checks:

   ```sh
   gh variable set PRODUCTION_HOST -R <owner>/<repo> --body railway
   gh variable set PRODUCTION_URL -R <owner>/<repo> --body https://shortee.io
   ```

   Without `PRODUCTION_URL`, the factory uses the service's first custom domain, else its Railway domain. If the
   project has more than one service, also set `PRODUCTION_SERVICE` to the name of the app's service.

For a demo repository with [`shortee-reset`](shortee-reset.md), mark the baseline again once production runs the
code of main: a reset then deploys that image again.

The next merge of a factory pull request deploys it. To stop deploying, remove the variable:
`gh variable delete PRODUCTION_HOST -R <owner>/<repo>`.

## A router in front of the app

Optional: the [router](../router/memento/router.plain) takes the requests to the public address and passes them to the
app. It is a second service in the same project, and the same token deploys it.

1. **Create the service** in the project from any public image. Its variables are `PORT` (`8080`), `RAILWAY_RUN_UID` (`0`, as
   for the app) and `SHORTEE_URL`, the private address of the app's service, for example
   `http://shortee.railway.internal:8080`. Attach a **volume** with the mount path `/data`: the router keeps its users
   there, in the file `users.jsonl`. Without the volume, nothing is deployed. Turn on its backups too.
2. **Move the public domain** from the app's service to the router, once the router runs.
3. **Name both services:**

   ```sh
   gh variable set PRODUCTION_SERVICE -R <owner>/<repo> --body shortee
   gh variable set ROUTER_SERVICE -R <owner>/<repo> --body router
   ```

4. **Deploy the router:** run the workflow `router-production` on the branch `main`. Its image must be public, like the
   app's. After that, each merge that changes `router/memento/` deploys it.

### More than one Shortee

On the admin page, an admin can give a user a custom version of the app: another service in the same project, from any image of
the app, with its own volume and the same variables as the app. All of them share the public address, so each one
asks the router for the path of a new link before it creates the link. The router keeps these paths in the file `paths.jsonl`
on its volume.

1. Add the variable `CLAIMS_PORT` (`8081`) to the router's service, and deploy it. Check that the public domain still goes to the
   port in `PORT`: the claims are only for the services of the project.
2. Then add these variables to the service of the app and of each other version, and deploy them:

   | Variable | Value |
   |---|---|
   | `ROUTER_URL` | the private address of the router with the port for claims, for example `http://router.railway.internal:8081` |
   | `INTERNAL_URL` | the private address of this service, exactly as the router has it: in `SHORTEE_URL` for the app, and on the admin page for another version |

   With `ROUTER_URL`, the app creates no links while the router does not answer.

The factory creates these services by itself: the first order that a user makes live creates the service
`shortee-<ID of the user>`, with a volume, and each later one replaces its version. For this:

1. Add the variable `CUSTOM_SHORTEE_URL` with the value `http://shortee-{id}.railway.internal:8080` to the router's service, and
   deploy it. Each Shortee tells the router its `INTERNAL_URL` when it starts. When this is the address in `CUSTOM_SHORTEE_URL`
   with the ID of a user in place of `{id}`, the router sends this user there from then on. An address that an
   admin entered on the admin page stays: empty the field before the user's first order goes live.
2. Set the repository variables `ROUTER_SERVICE` and `PRODUCTION_URL`. The name of the router's service must also be its private
   address, for example `router.railway.internal`, with `8081` in `CLAIMS_PORT`.

Railway limits the volumes of a project. When there are none left, a new user's order is merged into their branch, but does not go live. A project
token cannot delete volumes, so the factory never does: delete the service and the volume of a user in Railway.

### The admin page

`/admin` on the public address is for the admins of the router, who log in with Google. Without these settings it
answers that it is not set up, and everything else works.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project, set up its OAuth consent screen
   (audience **External**, with the admins as test users), and create an OAuth client of the type **Web application**
   with the authorized redirect URI `https://<public address>/admin/login`.
2. Add these variables to the router's service in Railway, and deploy them:

   | Variable | Value |
   |---|---|
   | `PUBLIC_URL` | the public address, for example `https://shortee.me`. Whoever is logged in can change something only from pages at this address |
   | `ADMIN_EMAILS` | the emails of the admins, separated by commas |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | of the OAuth client |
   | `SESSION_KEY` | a random key, for example from `openssl rand -hex 32`; a new one logs the admins out |

### Users and their login links

On the admin page, an admin adds users by email. Each gets an email with a permanent link that logs them in. The emails
are sent with [Resend](https://resend.com); without these settings a user is added, but gets no email.

1. In Resend, add a domain, set the DNS records that it shows, and wait until it is verified. Leave click tracking off:
   it would replace the login link in the email.
2. Create an API key that may only send emails, and add these variables to the router's service in Railway:

   | Variable | Value |
   |---|---|
   | `RESEND_API_KEY` | the API key |
   | `EMAIL_FROM` | the sender, on the verified domain, for example `Shortee <hello@shortee.me>` |

Anyone who has a login link can log in as its user. **Remove** on the admin page makes the link stop working for good.

### The order desk

Logged-in users order changes at `/_/factory` on the public address. The [order desk](../order-desk/memento/order-desk.plain)
is a third service in the same project. Without it, `/_/factory` answers that it is not available, and everything else works.

1. **Create the service** in the project from any public image, with the name `order-desk` and the variable `PORT`
   (`8080`). It needs no volume and no public address: only the router reaches it.
2. **Tell the router where it is:** add the variable `ORDER_DESK_URL` to the router's service, with the private address
   of the order desk, for example `http://order-desk.railway.internal:8080`.
3. **Give both services the same secret:** add the variable `ROUTER_KEY`, with the same value, to the router's service and to
   the order desk's service. `openssl rand -hex 32 | tr -d '\n' | pbcopy` makes one and copies it on a Mac. Every service in
   the project can reach the order desk, and the secret shows it that a request comes from the router. Never give it to another
   service. Without it, or when the values differ, `/_/factory` does not work. Then deploy the router.
4. **Name the service:**

   ```sh
   gh variable set ORDER_DESK_SERVICE -R <owner>/<repo> --body order-desk
   ```

5. **Deploy the order desk:** run the workflow `order-desk-production` on the branch `main`. The first run creates the
   package `<repo>-order-desk`. If it is private, Railway cannot pull it and the job `deploy` fails: make the package
   public, like the app's, and re-run the failed job. After that, each merge that changes `order-desk/memento/` deploys it.

6. **Let it create issues.** Each order is an issue, which the order desk creates as a GitHub App. Until this is set up, the
   page says so.
   1. On GitHub: your **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**. Give it a name, which
      everyone sees as the author of the issues, and the public address as its homepage. Under **Webhook**, turn off
      **Active**. Under **Repository permissions**, set **Issues** to **Read and write**, and nothing else. Keep
      **Only on this account**.
   2. On the page of the app, note the **App ID**, and **Generate a private key**: the browser downloads a `.pem` file.
   3. **Install App** → your account → **Only select repositories** → this repository.
   4. Add these variables to the service `order-desk` in Railway, and deploy them:

      | Variable | Value |
      |---|---|
      | `GITHUB_REPOSITORY` | `<owner>/<repo>` |
      | `GITHUB_APP_ID` | the App ID |
      | `GITHUB_APP_PRIVATE_KEY` | the key as one line; `base64 -i <file>.pem \| tr -d '\n' \| pbcopy` copies it on a Mac |

   5. Let the factory start on the orders. `<name>` is the one in the address of the app, `github.com/apps/<name>`:

      ```sh
      gh variable set ORDER_DESK_APP -R <owner>/<repo> --body <name>
      ```

   6. Delete the `.pem` file. If the key is lost or leaks, generate a new one on the page of the app and delete the old one.

7. **Let it send emails.** Users get an email when their change is ready to try, when it is live, and when a developer has to
   take a look. Until this is set up, no emails are sent and everything else works. Add these variables to the service
   `order-desk` in Railway, and deploy them:

   | Variable | Value |
   |---|---|
   | `RESEND_API_KEY` | a key from [resend.com](https://resend.com), best one of its own with **Sending access** only |
   | `EMAIL_FROM` | the sender, the same as for the router |
   | `PUBLIC_URL` | the public address, the same as for the router |

   The email about a change that is live has the login link of the user, so that it opens their custom Shortee on every device.
   The order desk gets the address and the login link of a user with their requests, and keeps them only in memory. After it is deployed or
   restarts, users get emails again once they have opened `/_/factory`.

The workflow checks that Railway runs the new version and that the public address answers. It cannot open `/_/factory`,
which needs a login: open it yourself after the first deployment.

## Security

- The token is given only to the job that talks to Railway. That job runs none of the regenerated code.
- The job runs in the GitHub environment `production`. In the repository's **Settings** → **Environments**, you can
  require a reviewer for it, or limit it to the branch `main`.
