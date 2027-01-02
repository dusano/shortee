# Reset Shortee after a demo

Shortee is a demo: a factory run changes its memento, its app and, once merged, production. `shortee-reset` brings
everything back to a saved starting point, the **baseline**, so that the next demo starts the same way.

## Mark the baseline (once)

When the main branch has the memento a demo should start from, mark it as the baseline:

```sh
gh workflow run shortee-reset -R <owner>/<repo> -f action=mark-baseline -f confirm=shortee
```

This puts the git tag `shortee-baseline` on the head of the main branch. Run it again to move the baseline. On GitHub,
choose the action `mark-baseline` and type `shortee` in the field *confirm*: moving the baseline changes what every
later reset restores, so it asks for this confirmation.

With a production host ([Railway](deploy-railway.md)), the tag also records the image of the baseline's code, which a
reset deploys again.

Marking the baseline first makes that image, every time: it regenerates the memento on main and tests the code (step
⑤ of the factory), builds its image in this repository (step ⑥), and deploys it to production. This takes as long as a
factory run, about 10 minutes, and uses the API key of Claude Code. If any of it fails, the baseline stays where it was.
Code regenerated from the same memento is never quite the same, so try the app after marking; if something is not
right, mark the baseline again.

The orders of users are merged into main, but go live only in their custom Shortees. So reset before you mark the baseline, or
their changes become the baseline for everyone.

To go back to an older memento as the baseline, run a reset first (main's memento becomes the old baseline's), then
mark the baseline.

## Reset

After a demo:

```sh
gh workflow run shortee-reset -R <owner>/<repo>
```

Or, on GitHub: **Actions** → **shortee-reset** → **Run workflow** → **Run workflow**.

A reset:

1. **cancels the factory runs** that are still going, so that none of them changes anything afterwards;
2. **restores `shortee/memento/`** on the main branch to the baseline, with a new commit. Nothing is force-pushed, so the
   history of the main branch keeps each demo;
3. **closes the factory's open pull requests** (branches `factory/…`) **and open issues** (labels `factory:build`,
   `factory:ship`, `factory:needs-answers`, `factory:needs-developer`), with a comment that says so, and deletes the branches `factory/…`;
4. **removes the previews** on the preview host, if there is one ([Daytona](deploy-daytona.md): every sandbox and
   snapshot of this repository);
5. **deploys the baseline's image to production**, if there is a production host and the baseline records an image.
   The links that production keeps are not touched. A baseline marked before the production host was set up records no
   image, so production is left as it is, with a warning: mark the baseline again, which makes the image.

The run's summary lists what it did.

## What a reset keeps

- Issues and pull requests that are not the factory's.
- Closed issues and pull requests: they stay closed, as a record of each demo. GitHub cannot delete pull requests.
- The links in production.
- Users' custom Shortees: each keeps the version that its user made live, and its links.
- Changes outside `shortee/memento/`, such as workflows and docs.
- The images in the GitHub Container Registry. They are small, and each is named by the hash of its code.
