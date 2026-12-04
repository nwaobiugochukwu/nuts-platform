#!/usr/bin/env bash
# The development dataset: believable stores, customers, products, orders and reviews.
#
#   bash scripts/dev-data/run.sh load             # add the dataset (does nothing if it is already loaded)
#   FORCE=1 bash scripts/dev-data/run.sh load     # remove it first, then load it again
#   bash scripts/dev-data/run.sh unload           # DRY RUN: counts the rows it would remove (the default)
#   DRY=0 bash scripts/dev-data/run.sh unload     # really removes them
#   bash scripts/dev-data/run.sh check            # read-only health report of what is loaded
#   bash scripts/dev-data/run.sh measure          # per-case numbers and query timings (read-only)
#   bash scripts/dev-data/run.sh scratch          # build a throwaway database (dd_scratch) to try the loader on
#
# Env: DB_CONTAINER (nuts-dev-postgres), PGUSER (postgres), PGDATABASE (nuts_dev),
#      DEMO_PASSWORD (the demo customer's and demo store's password; default DemoPass#2026).
#
# The loader is plain SQL in ONE transaction: it runs no application code, so no email, queue event,
# workflow or payment call is ever made. It records every row it adds in dev_data.loaded_rows, so
# `unload` removes exactly those rows and never touches real data.
set -euo pipefail
cd "$(dirname "$0")"
C="${DB_CONTAINER:-nuts-dev-postgres}"; U="${PGUSER:-postgres}"; DB="${PGDATABASE:-nuts_dev}"
psqlc() { docker exec -i "$C" psql -U "$U" -d "$DB" -v ON_ERROR_STOP=1 "$@"; }

loaded_count() {
  # Ask whether the registry exists first: a query naming a missing table fails even inside a CASE.
  if [ "$(psqlc -Atc "select to_regclass('dev_data.loaded_rows') is not null")" = "t" ]; then
    psqlc -Atc "select count(*) from dev_data.loaded_rows"
  else
    echo 0
  fi
}

case "${1:-}" in
  load)
    [ -f catalog.sql ] || { echo "catalog.sql is missing: run  node scripts/dev-data/images/build-types-sql.mjs" >&2; exit 1; }
    if [ "$(loaded_count)" != "0" ]; then
      if [ "${FORCE:-0}" = "1" ]; then DRY=0 "$0" unload; else echo "Already loaded (FORCE=1 reloads it)."; exit 0; fi
    fi
    # The demo logins need a password hash made the same way the app makes one (bcrypt, cost 12).
    hash=""
    if docker ps --format '{{.Names}}' | grep -q '^nuts-dev-api$'; then
      hash="$(docker exec -e PW="${DEMO_PASSWORD:-DemoPass#2026}" nuts-dev-api node -e \
        "require('bcrypt').hash(process.env.PW, 12).then((h) => process.stdout.write(h))")"
    else
      echo "Note: the api container is not running, so the demo accounts get no password." >&2
    fi
    start=$(date +%s)
    cat sql/[0-9]*.sql | sed -e '/-- @@CATALOG@@/{r catalog.sql' -e 'd}' | psqlc -1 -v "pw_hash=$hash" -f -
    echo "Loaded in $(( $(date +%s) - start ))s."
    bash ../flush-dev-cache.sh
    ;;
  unload)
    psqlc -1 -v dry="${DRY:-1}" -f - < unload.sql
    if [ "${DRY:-1}" = "0" ]; then
      # Deleting leaves the rows' space behind (the 2 million row dataset left a 1.2 GB database for
      # 158 MB of data) and the planner's statistics stale; give both back.
      psqlc -c "VACUUM (FULL, ANALYZE)" >/dev/null
      bash ../flush-dev-cache.sh
    fi
    ;;
  check)
    psqlc -At -F '|' -f - < check.sql
    ;;
  measure)
    psqlc -At -F '|' -f - < measure.sql
    psqlc -At -F '|' -f - < explain.sql
    ;;
  scratch)
    docker exec "$C" psql -U "$U" -d postgres -q -c "drop database if exists dd_scratch" -c "create database dd_scratch"
    for d in ../../packages/database/migrations/[0-9]*/; do
      docker exec -i "$C" psql -U "$U" -d dd_scratch -v ON_ERROR_STOP=1 -q < "$d/migration.sql" >/dev/null
    done
    # The loader needs the real categories and an admin to exist, as they do in the real database.
    docker exec "$C" pg_dump -U "$U" -d "$DB" --data-only --disable-triggers -t categories -t admins \
      | docker exec -i "$C" psql -U "$U" -d dd_scratch -q -v ON_ERROR_STOP=1 >/dev/null
    echo "dd_scratch is ready:  PGDATABASE=dd_scratch bash scripts/dev-data/run.sh load"
    ;;
  *)
    echo "usage: $0 load|unload|check|scratch" >&2; exit 2
    ;;
esac
