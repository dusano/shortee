#!/bin/bash
# Runs the Vitest unit tests of the regenerated order desk in a copy of the build folder.
# Usage: run_unittests_node.sh <build_folder>
# Exit codes: 69 the tests could not start, else Vitest's code.
[ -d "$1" ] || { echo "Usage: $0 <build_folder>"; exit 69; }
work="$(mktemp -d)" || exit 69
trap 'rm -rf "$work"' EXIT
cp -R "$1"/. "$work" && cd "$work" && rm -rf node_modules dist || exit 69
export CI=true
pnpm install || exit 69
pnpm exec vitest run
