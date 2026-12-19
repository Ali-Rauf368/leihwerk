#!/usr/bin/env bash
# Tests only ever touch the separate leihwerk_test database.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${TEST_DATABASE_URL:-}" ]; then bash scripts/db.sh; TEST_DATABASE_URL="postgresql://leihwerk@127.0.0.1:55481/leihwerk_test"; fi
DATABASE_URL="$TEST_DATABASE_URL" npm -w apps/api test
