#!/usr/bin/env bash
# Removes every preview of this repository from Daytona, with its snapshots (for shortee-reset). Env: DAYTONA_API_KEY,
# GITHUB_REPOSITORY.
set -euo pipefail

API=https://app.daytona.io/api
repo="$(tr '/' '_' <<<"$GITHUB_REPOSITORY" | tr '[:upper:]' '[:lower:]')"
prefix="$(tr '/_' '--' <<<"$repo")-"

api() { curl -sS --fail-with-body --retry 3 --retry-all-errors -H "Authorization: Bearer $DAYTONA_API_KEY" -H 'Content-Type: application/json' "$@"; }
items() { jq -c 'if type == "array" then .[] else (.items // [])[] end'; }

removed=0
for line in $(api "$API/sandbox" | items | jq -r --arg r "$repo" 'select(.labels["factory-repo"] == $r) | "\(.id),\(.labels.pr)"'); do
  id="${line%,*}" pr="${line#*,}"
  api -X DELETE "$API/sandbox/$id" > /dev/null && echo "Removed the preview of #$pr ($id)." && removed=$((removed + 1)) \
    || echo "::warning::Cannot remove the preview of #$pr ($id)."
done
# A snapshot cannot be removed while a sandbox that is being removed still uses it: wait for them to go.
for _ in $(seq 1 30); do
  left="$(api "$API/sandbox" | items | jq -s --arg r "$repo" '[.[] | select(.labels["factory-repo"] == $r)] | length')"
  [ "$left" = 0 ] && break
  sleep 3
done
for line in $(api "$API/snapshots" | items | jq -r --arg p "$prefix" 'select(.name | startswith($p)) | "\(.name),\(.id)"'); do
  name="${line%,*}" sid="${line#*,}"
  api -X DELETE "$API/snapshots/$sid" > /dev/null && echo "Removed the snapshot $name." || echo "::warning::Cannot remove the snapshot $name."
done
echo "removed=$removed" >> "$GITHUB_OUTPUT"
