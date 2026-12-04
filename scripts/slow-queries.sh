#!/usr/bin/env bash
# The slowest SQL statements the development database has run, from pg_stat_statements.
#
#   npm run db:slow-queries              # top 15 by total time
#   TOP=30 SORT=mean npm run db:slow-queries   # top 30 by average time per call
#   RESET=1 npm run db:slow-queries      # clear the counters first (then use the app, then run it again)
#
# The extension lives in its own `monitoring` schema so Prisma never sees it. Env: DB_CONTAINER
# (nuts-dev-postgres), PGUSER (postgres), PGDATABASE (nuts_dev), TOP (15), SORT (total|mean).
set -euo pipefail
C="${DB_CONTAINER:-nuts-dev-postgres}"; U="${PGUSER:-postgres}"; DB="${PGDATABASE:-nuts_dev}"
q() { docker exec -i "$C" psql -U "$U" -d "$DB" -v ON_ERROR_STOP=1 "$@"; }
q -qc "CREATE SCHEMA IF NOT EXISTS monitoring" -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements SCHEMA monitoring" >/dev/null 2>&1 || {
  echo "pg_stat_statements is not loaded: recreate the database container (npm run db:up) after pulling the compose change." >&2; exit 1; }
[ "${RESET:-0}" = "1" ] && q -qAtc "select monitoring.pg_stat_statements_reset()" >/dev/null && echo "Counters cleared."
order="total_exec_time"; [ "${SORT:-total}" = "mean" ] && order="mean_exec_time"
q -c "select calls, round(total_exec_time::numeric) as total_ms, round(mean_exec_time::numeric, 1) as mean_ms, round(max_exec_time::numeric) as max_ms, rows, left(regexp_replace(query, '\s+', ' ', 'g'), 110) as query from monitoring.pg_stat_statements where dbid = (select oid from pg_database where datname = current_database()) and query not ilike '%pg_stat_statements%' order by $order desc limit ${TOP:-15}"
