#!/bin/bash
# Builds the regenerated order desk in a copy of the build folder and runs the Vitest conformance tests there.
# The tests start the order desk themselves.
# Usage: run_conformance_tests_node.sh <build_folder> <conformance_tests_folder>
# Exit codes: 69 the tests could not start, else Vitest's code (1 when there are no tests).
[ -d "$1" ] && [ -d "$2" ] || { echo "Usage: $0 <build_folder> <conformance_tests_folder>"; exit 69; }
tests="$(cd "$2" && pwd)"
work="$(mktemp -d)" || exit 69
trap 'rm -rf "$work"' EXIT
cp -R "$1"/. "$work" && cd "$work" && rm -rf node_modules dist || exit 69
export CI=true
pnpm install && pnpm build || exit 69
cp -R "$tests" conformance_tests || exit 69
echo "export default { test: { include: ['conformance_tests/**/*.test.ts'], testTimeout: 30000 } };" > vitest.conformance.config.mjs
pnpm exec vitest run --config vitest.conformance.config.mjs
