# Preview host: Daytona

With [Daytona](https://www.daytona.io) as the preview host, every pull request of the factory gets an address of its
own where reviewers can try the regenerated app. Without a preview host, the pull request only says how to run its
image locally with Docker.

## What it does

When the factory has built the image of a pull request (step ⑥), it:

1. makes a Daytona snapshot of the image, once per version of the code (about 30 seconds);
2. replaces the pull request's earlier preview with a new sandbox of that snapshot, public, and starts the app in it;
3. writes the address in the pull request's section **Preview**, and in step ⑥ of the issue.

The preview keeps running while its pull request is open. Once the pull request is closed or merged, the next preview
of any pull request removes it, with its snapshot.

A preview keeps the short URLs created in it only for itself: each new version of the pull request starts with none, and
it never sees the ones in production.

## The warning page

The first time a browser opens a preview address, Daytona shows a page **Preview URL Warning**. Choose
**I Understand, Continue** to go on to the app; that browser then goes straight to it. The pull request tells
reviewers about it.

Only Daytona's Tier 3, or a preview proxy of your own, removes the page. For a preview it is one click, so the factory
keeps it.

## Set it up

1. **Create an account** at [app.daytona.io](https://app.daytona.io) and verify your email.
2. **Create an API key** in the dashboard, under **Keys**, with these permissions and no others:
   - `write:sandboxes` and `delete:sandboxes`;
   - `write:snapshots` and `delete:snapshots`.

   Give it an expiration date, and put a new key in place before it expires.
3. **Store the key** as a secret of your repository. The command asks for the value:

   ```sh
   gh secret set DAYTONA_API_KEY -R <owner>/<repo>
   ```

   `-R` names your repository. Without it, `gh` picks one from the folder you are in, and in a clone of a fork that
   can be the original repository.

4. **Choose Daytona as the preview host:**

   ```sh
   gh variable set PREVIEW_HOST -R <owner>/<repo> --body daytona
   ```

5. **Make the image public**, if it is not yet. Daytona pulls it from the GitHub Container Registry without a login.
   On GitHub, open your profile → **Packages** → the package of your repository → **Package settings** →
   **Change visibility** → **Public**. A package that the factory creates from a public repository is usually public
   already.

The next issue with `factory:build` gets an online preview. To go back to local images only, remove the variable:
`gh variable delete PREVIEW_HOST -R <owner>/<repo>`.

## Limits and costs

- **Size:** each preview is a sandbox of 1 vCPU, 1 GiB of memory and 3 GiB of disk, running while its pull request is
  open.
- **Free tier:** an account with a verified email has a pool of 10 vCPU, so about 10 open previews at a time.
  Daytona's [pricing](https://www.daytona.io/pricing) says what more costs.
- **No sleep:** Daytona does not start a stopped sandbox when its address is opened, so a preview never stops on its
  own. Close the pull requests you no longer need.
- **Clean-up by hand:** to remove every preview at once, delete the sandboxes in the Daytona dashboard. The next
  factory run makes its own preview again.

## Security

- The key is given only to the job that talks to Daytona. That job runs none of the regenerated code; the app runs
  only inside the Daytona sandbox.
- A preview is public: anyone with its address can use it. Do not put real data in it.
