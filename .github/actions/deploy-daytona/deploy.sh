#!/usr/bin/env bash
# Runs the image of a pull request in a public Daytona sandbox; see action.yml. Env: DAYTONA_API_KEY, IMAGE, HASH, PR,
# GH_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT.
set -euo pipefail

API=https://app.daytona.io/api
# Labels and names say which repository a sandbox or snapshot belongs to: an account can serve several forks.
repo="$(tr '/' '_' <<<"$GITHUB_REPOSITORY" | tr '[:upper:]' '[:lower:]')"
prefix="$(tr '/_' '--' <<<"$repo")-"
snap="${prefix}${HASH}"

api() { curl -sS --fail-with-body --retry 3 --retry-all-errors -H "Authorization: Bearer $DAYTONA_API_KEY" -H 'Content-Type: application/json' "$@"; }
# The list endpoints give an array or a page with items.
items() { jq -c 'if type == "array" then .[] else (.items // [])[] end'; }

# Our sandboxes, one JSON per line.
ours() { api "$API/sandbox" | items | jq -c --arg r "$repo" 'select(.labels["factory-repo"] == $r)'; }

echo "::group::The previews of closed pull requests"
for line in $(ours | jq -r '"\(.id),\(.labels.pr)"'); do
  id="${line%,*}" pr="${line#*,}"
  state="$(gh pr view "$pr" --repo "$GITHUB_REPOSITORY" --json state --jq .state 2>/dev/null || echo UNKNOWN)"
  if [ "$state" = CLOSED ] || [ "$state" = MERGED ]; then
    api -X DELETE "$API/sandbox/$id" > /dev/null && echo "Removed the preview of #$pr ($id)." || echo "::warning::Cannot remove the preview of #$pr ($id)."
  fi
done
echo "::endgroup::"

echo "::group::The snapshot $snap"
if [ "$(api "$API/snapshots/$snap" 2>/dev/null | jq -r '.state // empty')" != active ]; then
  api -X POST "$API/snapshots" \
    -d "$(jq -nc --arg n "$snap" --arg i "$IMAGE" '{name: $n, imageName: $i, cpu: 1, memory: 1, disk: 3}')" > /dev/null
  last=""
  for _ in $(seq 1 120); do
    s="$(api "$API/snapshots/$snap")"
    state="$(jq -r .state <<<"$s")"
    [ "$state" != "$last" ] && echo "Snapshot: $state" && last="$state"
    case "$state" in
      active) break ;;
      error|build_failed) echo "::error::Daytona cannot make the snapshot of $IMAGE: $(jq -r '.errorReason // "no reason"' <<<"$s")"; exit 1 ;;
    esac
    sleep 5
  done
  [ "$state" = active ] || { echo "::error::The snapshot of $IMAGE is not ready after 10 minutes."; exit 1; }
else
  echo "The snapshot exists."
fi
echo "::endgroup::"

echo "::group::The sandbox"
# The earlier preview of this pull request is replaced.
for id in $(ours | jq -r --arg pr "$PR" 'select(.labels.pr == $pr) | .id'); do
  api -X DELETE "$API/sandbox/$id" > /dev/null && echo "Removed the earlier preview ($id)." || echo "::warning::Cannot remove the earlier preview ($id)."
done
body="$(jq -nc --arg s "$snap" --arg r "$repo" --arg pr "$PR" --arg h "$HASH" \
  '{snapshot: $s, labels: {"factory-repo": $r, pr: $pr, code: $h}, public: true, autoStopInterval: 0}')"
id="$(api -X POST "$API/sandbox" -d "$body" | jq -r .id)"
echo "Sandbox: $id"
for _ in $(seq 1 60); do
  sb="$(api "$API/sandbox/$id")"
  state="$(jq -r .state <<<"$sb")"
  [ "$state" = started ] && break
  [ "$state" = error ] && { echo "::error::The sandbox did not start: $(jq -r '.errorReason // "no reason"' <<<"$sb")"; exit 1; }
  sleep 2
done
[ "$state" = started ] || { echo "::error::The sandbox did not start in 2 minutes (state: $state)."; exit 1; }
url="$(api "$API/sandbox/$id/ports/8080/preview-url" | jq -r .url)"
toolbox="$(jq -r .toolboxProxyUrl <<<"$sb")/$id"
echo "::endgroup::"

echo "::group::The app"
api -X POST "$toolbox/process/session" -d '{"sessionId":"app"}' > /dev/null
cmd="$(api -X POST "$toolbox/process/session/app/exec" \
  -d "$(jq -nc --arg u "$url" '{command: ("cd /app && PORT=8080 APP_BASE_URL=" + $u + " DATA_DIR=/data NODE_ENV=production node dist/server.js"), runAsync: true}')" \
  | jq -r .cmdId)"
code=""
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "$url/" || true)"
  [ "$code" = 200 ] && break
  sleep 2
done
if [ "$code" != 200 ]; then
  echo "::error::The app does not answer at $url (HTTP $code). Its output:"
  api "$toolbox/process/session/app/command/$cmd/logs" | tail -c 4000 || true
  exit 1
fi
echo "GET $url/ -> 200"
echo "::endgroup::"

# Snapshots of this repository that no preview uses any more.
used="$(ours | jq -r '.snapshot' | sort -u)"
for line in $(api "$API/snapshots" | items | jq -r --arg p "$prefix" 'select(.name | startswith($p)) | "\(.name),\(.id)"'); do
  name="${line%,*}" sid="${line#*,}"
  [ "$name" = "$snap" ] || grep -qxF "$name" <<<"$used" \
    || { api -X DELETE "$API/snapshots/$sid" > /dev/null && echo "Removed the unused snapshot $name." || echo "::warning::Cannot remove the snapshot $name."; }
done

echo "Preview of #$PR: $url"
echo "url=$url" >> "$GITHUB_OUTPUT"
