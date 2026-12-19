#!/usr/bin/env bash
# Project-local PostgreSQL on :55481, data in .local/pg. Usage: db.sh [stop|reset]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; L="$ROOT/.local"; mkdir -p "$L"
BIN="$(ls -d /usr/lib/postgresql/*/bin /opt/homebrew/opt/postgresql*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$BIN" ] || { echo "PostgreSQL not found. Install it, or set DATABASE_URL."; exit 1; }
if [ "${1:-}" = stop ]; then exec "$BIN/pg_ctl" -D "$L/pg" stop; fi
[ -d "$L/pg" ] || "$BIN/initdb" -D "$L/pg" -U leihwerk --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
"$BIN/pg_ctl" -D "$L/pg" status >/dev/null 2>&1 || "$BIN/pg_ctl" -w -D "$L/pg" -o "-p 55481 -k '$L' -c listen_addresses=127.0.0.1" -l "$L/pg.log" start >/dev/null
if [ "${1:-}" = reset ]; then "$BIN/dropdb" --if-exists -h 127.0.0.1 -p 55481 -U leihwerk leihwerk; fi
for db in leihwerk leihwerk_test; do
  "$BIN/psql" -h 127.0.0.1 -p 55481 -U leihwerk -d postgres -tAc "select 1 from pg_database where datname='$db'" | grep -q 1 || "$BIN/createdb" -h 127.0.0.1 -p 55481 -U leihwerk "$db"
done
