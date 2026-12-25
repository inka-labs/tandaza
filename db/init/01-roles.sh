#!/bin/bash
# Runs once, when the database volume is first created.
# Two roles: the owner runs migrations; the app role is what the API connects as. The app role owns
# nothing and cannot bypass row-level security, so tenant isolation holds even if a query forgets a filter.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$TANDAZA_DB_OWNER_PASSWORD" -v app_pw="$TANDAZA_DB_APP_PASSWORD" <<'SQL'
CREATE ROLE tandaza_owner LOGIN PASSWORD :'owner_pw';
CREATE ROLE tandaza_app LOGIN PASSWORD :'app_pw';
SQL

# tandaza: the app's data. tandaza_test (+ four spares, for test runs going at the same time): emptied
# by the API tests. tandaza_e2e: used by the browser tests, which make a fresh company per test file.
# PostGIS needs a superuser to install, so it is added here for the territory features.
for db in tandaza tandaza_test tandaza_test_1 tandaza_test_2 tandaza_test_3 tandaza_test_4 tandaza_e2e; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -c "CREATE DATABASE $db OWNER tandaza_owner"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" -c 'CREATE EXTENSION IF NOT EXISTS postgis'
done
