#!/bin/sh
# #571 mock: wait for no headless Chrome binary (no retry cap), then capture before/after, Console and Light, 1280 and 390.
W=/Users/yasudatetsuya/Workspace/junk/shellboy-sandbox/shellboy-studio-wt571m/web
L=/Users/yasudatetsuya/Workspace/junk/shellboy-sandbox/.local/looks/571
cd "$W" || exit 1
chrome_running() { for pid in $(pgrep -f '[h]eadless|[c]hrome-for-testing'); do case "$(ps -o comm= -p "$pid" 2>/dev/null)" in *[Cc]hrome*) return 0;; esac; done; return 1; }
while chrome_running; do sleep 5; done
echo "chrome clear; capturing"
for phase in ${PHASES:-before after}; do
  for mode in ${MODES:-console light}; do
    P=$(mktemp -d /private/tmp/claude-501/s/848393790787/scratchpad/chrome571.XXXXXX)
    env -u SHELLBOY_SOCKET -u SHELLBOY_INSTANCE -u SHELLBOY_ORIGIN PHASE=$phase MODE=$mode WIDTHS=${WIDTHS:-1280,390} node $L/runner/capture.mjs $L/$phase/$mode "$P" || exit 1
  done
done
echo done
