# Reset Shortee after a demo

Shortee is a demo: a factory run changes its memento and its app. `shortee-reset` brings everything back to a saved
starting point, the **baseline**, so that the next demo starts the same way.

## Mark the baseline (once)

When the main branch has the memento a demo should start from, mark it as the baseline:

```sh
gh workflow run shortee-reset -f action=mark-baseline -f confirm=shortee
```

This puts the git tag `shortee-baseline` on the head of the main branch. Run it again to move the baseline. On GitHub,
choose the action `mark-baseline` and type `shortee` in the field *confirm*: moving the baseline changes what every
later reset restores, so it asks for this confirmation.

## Reset

After a demo:

```sh
gh workflow run shortee-reset
```

Or, on GitHub: **Actions** → **shortee-reset** → **Run workflow** → **Run workflow**.

A reset:

1. **cancels the factory runs** that are still going, so that none of them changes anything afterwards;
2. **restores `memento/`** on the main branch to the baseline, with a new commit. Nothing is force-pushed, so the
   history of the main branch keeps each demo;
3. **closes the factory's open pull requests** (branches `factory/…`) **and open issues** (labels `factory`,
   `factory:needs-info`, `factory:needs-developer`), with a comment that says so, and deletes the branches `factory/…`;
4. **removes the previews** on the preview host, if there is one ([Daytona](deploy-daytona.md): every sandbox and
   snapshot of this repository).

The run's summary lists what it did.

## What a reset keeps

- Issues and pull requests that are not the factory's.
- Closed issues and pull requests: they stay closed, as a record of each demo. GitHub cannot delete pull requests.
- Changes outside `memento/`, such as workflows and docs.
- The images in the GitHub Container Registry. They are small, and each is named by the hash of its code.
