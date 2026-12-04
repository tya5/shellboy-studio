#!/usr/bin/env bash
set -euo pipefail

check_recipe=false
if [[ "$1" == --check-recipe ]]; then
    check_recipe=true
    shift
fi

recipe=$1
if [[ -z "$recipe" ]]; then
    # Candidate jobs select once from their exact checkout, not the workflow ref.
    recipe=$(jq -ce --arg os "$2" '[.include[] | select(.archive == "desktop-zip" and .os == $os)] |
        if length == 1 then .[0] else error("expected one desktop recipe") end' .github/studio-release-targets.json | tr -d '\r')
fi
fields=$(jq -er '[.target, .executable, .features] | @tsv' <<< "$recipe" | tr -d '\r')
IFS=$'\t' read -r target executable features <<< "$fields"
set -- --locked --release --target "$target" --bin "${executable%.exe}"
if [[ -n "$features" ]]; then set -- "$@" --features "$features"; fi
if [[ "$check_recipe" == false ]]; then
    cargo +1.99.1 build "$@"
fi
printf 'target=%s\nbinary=target/%s/release/%s\n' "$target" "$target" "$executable" >> "$GITHUB_OUTPUT"
