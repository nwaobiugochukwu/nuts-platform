#!/usr/bin/env bash
# Proves the development database backup can be restored: dumps the live database, restores the
# dump into a throwaway database, and compares the row count of every table.
#
#   npm run db:restore-drill
#
# The live database is only read. The throwaway database (restore_drill) is dropped at the end,
# and the dump is kept in $BACKUP_DIR (default ~/backups) so you also have a fresh backup.
# Env: DB_CONTAINER (nuts-dev-postgres), PGUSER (postgres), PGDATABASE (nuts_dev), BACKUP_DIR.
set -euo pipefail
C="${DB_CONTAINER:-nuts-dev-postgres}"; U="${PGUSER:-postgres}"; DB="${PGDATABASE:-nuts_dev}"
DIR="${BACKUP_DIR:-$HOME/backups}"; mkdir -p "$DIR"
FILE="$DIR/${DB}-drill-$(date +%Y%m%d-%H%M%S).dump"
psqlc() { docker exec -i "$C" psql -U "$U" -v ON_ERROR_STOP=1 -At "$@"; }

counts() { # table|rows for every table in the public schema, exact counts
  psqlc -d "$1" -c "select string_agg('select ''' || tablename || ''' as t, count(*) as n from public.\"' || tablename || '\"', ' union all ' order by tablename) from pg_tables where schemaname='public'" \
    | psqlc -d "$1" -F '|' -f -
}

echo "1/4 dumping $DB to $FILE"
start=$(date +%s)
docker exec "$C" pg_dump -U "$U" -Fc "$DB" > "$FILE"
echo "    $(du -h "$FILE" | cut -f1) in $(( $(date +%s) - start ))s"

echo "2/4 restoring into restore_drill"
psqlc -d postgres -c "drop database if exists restore_drill" -c "create database restore_drill" >/dev/null
start=$(date +%s)
docker exec -i "$C" pg_restore -U "$U" -d restore_drill --no-owner --exit-on-error < "$FILE"
echo "    restored in $(( $(date +%s) - start ))s"

echo "3/4 comparing row counts of every table"
counts "$DB" | sort > /tmp/drill-live.txt
counts restore_drill | sort > /tmp/drill-restored.txt
tables=$(wc -l < /tmp/drill-live.txt)
if diff -q /tmp/drill-live.txt /tmp/drill-restored.txt >/dev/null; then
  rows=$(awk -F'|' '{s+=$2} END {print s}' /tmp/drill-live.txt)
  echo "    all $tables tables match ($rows rows)"; status=0
else
  echo "    MISMATCH:"; diff /tmp/drill-live.txt /tmp/drill-restored.txt | head -20; status=1
fi

echo "4/4 cleaning up"
psqlc -d postgres -c "drop database if exists restore_drill" >/dev/null
rm -f /tmp/drill-live.txt /tmp/drill-restored.txt
[ "$status" = 0 ] && echo "Backup restores correctly: $FILE" || echo "RESTORE DRILL FAILED"
exit "$status"
