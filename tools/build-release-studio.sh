#!/usr/bin/env bash
set -euo pipefail

recipe=$1
if [[ -z "$recipe" ]]; then
    # Candidate jobs select once from their exact checkout, not the workflow ref.
    recipe=$(jq -bce --arg os "$2" '[.include[] | select(.archive == "desktop-zip" and .os == $os)] |
        if length == 1 then .[0] else error("expected one desktop recipe") end' .github/studio-release-targets.json)
fi
IFS=$'\t' read -r target executable features < <(jq -ber '[.target, .executable, .features] | @tsv' <<< "$recipe")
set -- --locked --release --target "$target" --bin "${executable%.exe}"
if [[ -n "$features" ]]; then set -- "$@" --features "$features"; fi
cargo +1.99.1 build "$@"
printf 'target=%s\nbinary=target/%s/release/%s\n' "$target" "$target" "$executable" >> "$GITHUB_OUTPUT"
