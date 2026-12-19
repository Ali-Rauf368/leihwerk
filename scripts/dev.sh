#!/usr/bin/env bash
# One command: database, demo data, API (:4810) and web (:3810).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d node_modules ] || npm install --no-audit --no-fund
[ -n "${DATABASE_URL:-}" ] || bash scripts/db.sh
npm -w apps/api run --silent seed
echo "Open http://localhost:3810"
exec npx concurrently -k -n api,web -c yellow,blue "npm -w apps/api run dev" "npm -w apps/web run dev"
