#!/bin/bash
# Loads the repo's .env into this shell (source it: . scripts/load-env.sh). Mac/Linux twin of load-env.ps1.
_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$_root/.env" ] || { cp "$_root/.env.example" "$_root/.env"; echo "Created .env from .env.example"; }
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*(.*)$ ]] || continue
  k="${BASH_REMATCH[1]}"; v="${BASH_REMATCH[2]}"
  v="${v%"${v##*[![:space:]]}"}"
  if [ ${#v} -ge 2 ]; then
    f="${v:0:1}"; l="${v: -1}"
    if { [ "$f" = '"' ] && [ "$l" = '"' ]; } || { [ "$f" = "'" ] && [ "$l" = "'" ]; }; then v="${v:1:${#v}-2}"; fi
  fi
  export "$k=$v"
done < "$_root/.env"
