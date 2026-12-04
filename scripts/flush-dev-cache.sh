#!/usr/bin/env bash
# Clears the catalogue caches in the development Redis: categories, products, stores, discounts,
# recommendations and search. It never touches sessions, rate limits, locks or heartbeats.
#
#   npm run cache:flush
#
# Use it after changing catalogue data directly in the database (SQL, `scripts/dev-data`): normal
# writes through the api clear their own caches. Env: REDIS_CONTAINER (nuts-dev-redis).
set -euo pipefail
R="${REDIS_CONTAINER:-nuts-dev-redis}"
if ! docker ps --format '{{.Names}}' | grep -qx "$R"; then
  echo "Redis container $R is not running; nothing to flush." >&2
  exit 0
fi
total=0
for pattern in 'category:*' 'categories:*' 'product:*' 'products:*' 'vendor:*' 'vendors:*' 'discounts:*' 'recommendations:*' 'search:*'; do
  n=$(docker exec "$R" sh -c "redis-cli --scan --pattern '$pattern' | xargs -r -n 200 redis-cli del | awk '{s+=\$1} END {print s+0}'")
  total=$((total + n))
done
echo "Flushed $total catalogue cache entries."
