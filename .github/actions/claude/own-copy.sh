# The copy of the app that Claude Code works in. Sourced by action.yml before Claude Code starts, in the root of the checkout.
#
# The copy is the folder of the app as it is in the checkout (with the skills in .claude/), at $RUNNER_TEMP/claude/<folder>,
# in a git repository of its own, so that `git status` and `git diff` work as in the checkout. The repository has the app
# only, and no history: the commit of the checkout and, when there is a base, the base before it, with the tag `base`.
#
# Taken back are the files that Claude Code added, changed or deleted, as a patch, and the outputs, which git ignores.
# Files that Claude Code tells git to ignore stay behind: its sandbox leaves empty placeholders (.env, package.json, …) in
# the folder it runs in. Claude Code can change the git settings of the copy, and git can run commands that its settings
# name, so the patch is made with a git folder from before the session.

# make_copy <folder> [<base commit>]: sets $copy
make_copy() {
  local folder="$1" base="${2:-}" ref
  copy="$RUNNER_TEMP/claude/$folder" trusted="$RUNNER_TEMP/claude.git"
  rm -rf "$RUNNER_TEMP/claude" "$trusted"
  mkdir -p "$copy"
  git init -q -b main "$copy"
  # The .gitignore of the root, as seen from the folder.
  sed -n -e "s#^/$folder/#/#p" -e '/^[^/]/p' .gitignore > "$copy/.git/info/exclude"
  for ref in ${base:+"$base"} HEAD; do
    git -C "$copy" rm -rfq --ignore-unmatch .
    git archive "$ref:$folder" | tar -x -C "$copy"
    git -C "$copy" add -A
    git -C "$copy" -c user.name=factory -c user.email=factory@localhost commit -q --allow-empty -m "The app at $ref"
    [ "$ref" = HEAD ] || git -C "$copy" tag base
  done
  git -C "$copy" rm -rfq --ignore-unmatch --cached .
  find "$copy" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
  cp -a "$folder/." "$copy/"
  git -C "$copy" reset -q
  cp -a "$copy/.git" "$trusted"
  before="$(tree_of_copy)"
}

# The hash of the files in the copy, without the ones that git ignores there.
tree_of_copy() {
  local git=(git --git-dir="$trusted" --work-tree="$copy" -c core.excludesFile="$copy/.git/info/exclude")
  "${git[@]}" add -A && "${git[@]}" write-tree
}

# take_back <folder> [<output> …]
take_back() {
  local folder="$1" after output
  shift
  after="$(tree_of_copy)"
  if [ "$after" != "$before" ]; then
    git --git-dir="$trusted" diff --binary --no-renames --no-ext-diff --no-textconv "$before" "$after" > "$RUNNER_TEMP/claude.patch"
    git apply --whitespace=nowarn --directory="$folder" "$RUNNER_TEMP/claude.patch"
  fi
  for output in "$@"; do
    rm -rf "${folder:?}/$output"
    [ -e "$copy/$output" ] || continue
    mkdir -p "$(dirname "$folder/$output")"
    cp -a "$copy/$output" "$folder/$output"
  done
}
