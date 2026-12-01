#!/bin/bash
# LOCAL ONLY: rebuilds one demo company per plan (see apps/web/seed-demo-plans.mjs).
# Needs the local stack running (VS Code: Cmd+Shift+B first).
set -e
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:$PATH"
command -v node >/dev/null 2>&1 || { eval "$(fnm env --shell bash)"; fnm use default >/dev/null; }
. scripts/load-env.sh
node apps/web/seed-demo-plans.mjs
echo; echo "Opening the logins file..."
open "Claude outputs/demo-logins.txt"
