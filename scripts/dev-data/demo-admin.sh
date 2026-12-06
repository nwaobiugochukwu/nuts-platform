#!/usr/bin/env bash
# Creates (or resets the password of) a demo admin on the LOCAL development database, so the hub console,
# the admin screens and the admin API can be tried. Development only: it talks to the nuts-dev-* containers
# and refuses anything else.
#
#   npm run db:demo-admin                     # demo.admin@nuts.example (full access) and demo.hub@nuts.example (hub only), password DemoPass#2026
#   DEMO_PASSWORD='something else' npm run db:demo-admin
set -euo pipefail
PG="${DB_CONTAINER:-nuts-dev-postgres}"; API="${API_CONTAINER:-nuts-dev-api}"
for c in "$PG" "$API"; do
  docker ps --format '{{.Names}}' | grep -qx "$c" || { echo "$c is not running (npm run dev first)." >&2; exit 1; }
done
case "$PG" in nuts-dev-*) ;; *) echo "Refusing: this only runs against the local development database." >&2; exit 1;; esac
EMAIL="${DEMO_ADMIN_EMAIL:-demo.admin@nuts.example}"
hash="$(docker exec -e PW="${DEMO_PASSWORD:-DemoPass#2026}" "$API" node -e \
  "require('bcrypt').hash(process.env.PW, 12).then((h) => process.stdout.write(h))")"
docker exec -i "$PG" psql -U "${PGUSER:-postgres}" -d "${PGDATABASE:-nuts_dev}" -v ON_ERROR_STOP=1 -q \
  -v email="$EMAIL" -v hash="$hash" <<'SQL'
INSERT INTO admins (id, email, password, role, scope, "isActive", "firstName", "lastName", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, :'email', :'hash', 'ADMIN', 'FULL', true, 'Demo', 'Admin', now(), now())
ON CONFLICT (email) DO UPDATE SET password = EXCLUDED.password, scope = 'FULL', "isActive" = true, "updatedAt" = now();
SQL
# A second account limited to the hub console, to try the hub-staff role.
HUB_EMAIL="${DEMO_HUB_EMAIL:-demo.hub@nuts.example}"
docker exec -i "$PG" psql -U "${PGUSER:-postgres}" -d "${PGDATABASE:-nuts_dev}" -v ON_ERROR_STOP=1 -q \
  -v email="$HUB_EMAIL" -v hash="$hash" <<'SQL'
INSERT INTO admins (id, email, password, role, scope, "isActive", "firstName", "lastName", "createdAt", "updatedAt")
VALUES (gen_random_uuid()::text, :'email', :'hash', 'ADMIN', 'HUB', true, 'Hub', 'Operator', now(), now())
ON CONFLICT (email) DO UPDATE SET password = EXCLUDED.password, scope = 'HUB', "isActive" = true, "updatedAt" = now();
SQL
echo "Demo admin ready: $EMAIL (full access) and $HUB_EMAIL (hub console only). Sign in at /auth/admin/login."
