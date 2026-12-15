#!/usr/bin/env bash
set -euo pipefail

project="blocksignal-ci-$$"
compose=(docker compose --project-name "$project" --profile pipeline)
cleanup() {
  "${compose[@]}" down --remove-orphans
}
trap cleanup EXIT

"${compose[@]}" config --quiet
"${compose[@]}" build
for service in api web pipeline; do
  "${compose[@]}" run --rm --no-deps --entrypoint /bin/sh "$service" \
    -c 'test "$(id -u)" -ne 0'
done
"${compose[@]}" run --rm --no-deps pipeline --help
"${compose[@]}" up --detach --wait --wait-timeout 180 api web
"${compose[@]}" ps
