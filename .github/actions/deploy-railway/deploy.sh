#!/usr/bin/env bash
# Deploys an image to a Railway service; see action.yml.
# Env: RAILWAY_TOKEN, IMAGE, SERVICE, URL, VOLUME, GITHUB_OUTPUT.
set -euo pipefail

API=https://backboard.railway.com/graphql/v2

# gql <query> [variables as JSON]: prints .data, or fails with Railway's errors.
gql() {
  local res vars="${2:-}"
  [ -n "$vars" ] || vars='{}'
  res="$(curl -sS --retry 3 --retry-all-errors -H "Project-Access-Token: $RAILWAY_TOKEN" -H 'Content-Type: application/json' \
    "$API" -d "$(jq -nc --arg q "$1" --argjson v "$vars" '{query: $q, variables: $v}')")"
  if jq -e '.errors // empty | length > 0' <<<"$res" > /dev/null || ! jq -e '.data' <<<"$res" > /dev/null; then
    echo "::error::Railway: $(jq -r '[.errors[]?.message] | join("; ") // .' <<<"$res" 2>/dev/null || echo "$res")" >&2
    return 1
  fi
  jq -c .data <<<"$res"
}

echo "::group::The service"
token="$(gql '{ projectToken { projectId environmentId project { name } environment { name } } }')"
project="$(jq -r .projectToken.projectId <<<"$token")"
env="$(jq -r .projectToken.environmentId <<<"$token")"
services="$(gql 'query($p: String!) { project(id: $p) { services { edges { node { id name } } } } }' \
  "$(jq -nc --arg p "$project" '{p: $p}')" | jq -c '[.project.services.edges[].node]')"
if [ -n "$SERVICE" ]; then
  service="$(jq -r --arg n "$SERVICE" '.[] | select(.name == $n) | .id' <<<"$services")"
elif [ "$(jq length <<<"$services")" = 1 ]; then
  service="$(jq -r '.[0].id' <<<"$services")" SERVICE="$(jq -r '.[0].name' <<<"$services")"
else
  service=""
fi
if [ -z "$service" ]; then
  echo "::error::No Railway service '${SERVICE:-}' in the project $(jq -r .projectToken.project.name <<<"$token"); it has: $(jq -r 'map(.name) | join(", ") | if . == "" then "none" else . end' <<<"$services"). Set PRODUCTION_SERVICE (for the router, ROUTER_SERVICE; for the order desk, ORDER_DESK_SERVICE) to its name."
  exit 1
fi
echo "Service $SERVICE in $(jq -r '"\(.projectToken.project.name) (\(.projectToken.environment.name))"' <<<"$token")"
ids="$(jq -nc --arg s "$service" --arg e "$env" '{s: $s, e: $e}')"
# The app keeps its links in /data, and the router its users. Without a volume there it would run, and lose them at the next deployment.
if [ "$VOLUME" = none ]; then
  echo "No volume needed"
elif volumes="$(gql 'query($e: String!) { environment(id: $e) { volumeInstances { edges { node { mountPath serviceId } } } } }' \
  "$(jq -c '{e}' <<<"$ids")" 2> /dev/null)"; then
  if ! jq -e --arg s "$service" --arg v "$VOLUME" 'any(.environment.volumeInstances.edges[].node; .serviceId == $s and .mountPath == $v)' \
    <<<"$volumes" > /dev/null; then
    echo "::error::The service $SERVICE has no volume at $VOLUME, so its data would be lost at the next deployment. Add one in Railway (docs/deploy-railway.md). Nothing was deployed."
    exit 1
  fi
  echo "Volume at $VOLUME"
else
  echo "::warning::Cannot read the volumes of $SERVICE. Check in Railway that it has one at $VOLUME: without it, its data is lost at the next deployment."
fi
echo "::endgroup::"

echo "::group::Deploy $IMAGE"
gql 'mutation($s: String!, $e: String!, $i: String!) {
  serviceInstanceUpdate(serviceId: $s, environmentId: $e, input: {source: {image: $i}}) }' \
  "$(jq -c --arg i "$IMAGE" '. + {i: $i}' <<<"$ids")" > /dev/null
deployment="$(gql 'mutation($s: String!, $e: String!) { serviceInstanceDeployV2(serviceId: $s, environmentId: $e) }' "$ids" \
  | jq -r .serviceInstanceDeployV2)"
echo "Deployment $deployment"
last=""
for _ in $(seq 1 120); do
  status="$(gql 'query($d: String!) { deployment(id: $d) { status } }' "$(jq -nc --arg d "$deployment" '{d: $d}')" \
    | jq -r .deployment.status)"
  [ "$status" != "$last" ] && echo "Deployment: $status" && last="$status"
  case "$status" in
    SUCCESS) break ;;
    FAILED|CRASHED|REMOVED|SKIPPED) echo "::error::The Railway deployment $deployment ended $status; see its logs in Railway."; exit 1 ;;
  esac
  sleep 5
done
[ "$status" = SUCCESS ] || { echo "::error::The Railway deployment $deployment is still $status after 10 minutes."; exit 1; }
instance="$(gql 'query($s: String!, $e: String!) { serviceInstance(serviceId: $s, environmentId: $e) {
  source { image } domains { customDomains { domain } serviceDomains { domain } } } }' "$ids")"
running="$(jq -r .serviceInstance.source.image <<<"$instance")"
[ "$running" = "$IMAGE" ] || { echo "::error::The service runs $running, not $IMAGE."; exit 1; }
echo "::endgroup::"

if [ -z "$URL" ]; then
  domain="$(jq -r '.serviceInstance.domains | ((.customDomains + .serviceDomains)[0].domain // empty)' <<<"$instance")"
  [ -n "$domain" ] || { echo "::error::The service has no domain: add one in Railway (Settings → Networking), or set PRODUCTION_URL."; exit 1; }
  URL="https://$domain"
fi
echo "::group::Check $URL"
code=""
for _ in $(seq 1 24); do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$URL" || true)"
  [ "$code" = 200 ] && break
  sleep 5
done
echo "HTTP $code"
echo "::endgroup::"
[ "$code" = 200 ] || { echo "::error::$URL answers $code, not 200, two minutes after the deployment."; exit 1; }

{
  echo "url=$URL"
  echo "deployment=$deployment"
} >> "$GITHUB_OUTPUT"
