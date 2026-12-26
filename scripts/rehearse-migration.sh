#!/usr/bin/env bash
# Rehearse the pending migrations on a copy of a database before applying them to the real one.
#
#   scripts/rehearse-migration.sh [database]        default: tandaza (the demo data)
#
# Copies the database, prints its figures, applies the migrations to the copy, prints the figures
# again and says whether they are the same, then undoes and redoes the newest migration and removes
# the copy. The real database is only read. A migration that changes what the figures should be has to
# be judged by eye; one that only adds or reshapes must leave them identical.
#
# The copy is owned by the same role as the real database. That matters: a copy owned by anyone else
# lets a migration that creates an index or a table fail here for a reason that is not real.
set -euo pipefail
cd "$(dirname "$0")/.."

source_db="${1:-tandaza}"
copy="${source_db}_rehearsal"
container="$(docker compose ps -q db)"
[ -n "$container" ] || { echo "The database is not running. Start it with: make db" >&2; exit 1; }

sql() { docker exec -i "$container" psql -q -U postgres -v ON_ERROR_STOP=1 "$@"; }

# Counts and sums that no migration should change by accident. Read as the superuser, which
# row-level security does not apply to, so every company's rows are counted.
figures() {
  sql -d "$copy" -At -F ' = ' <<'SQL'
SELECT 'migration', version_num FROM alembic_version
UNION ALL SELECT 'companies', count(*)::text FROM tenants
UNION ALL SELECT 'users', count(*)::text FROM users
UNION ALL SELECT 'customers', count(*)::text FROM customers
UNION ALL SELECT 'orders', count(*)::text FROM orders
UNION ALL SELECT 'orders, total', coalesce(sum(total), 0)::text FROM orders
UNION ALL SELECT 'payments', count(*)::text FROM payments
UNION ALL SELECT 'payments, amount', coalesce(sum(amount), 0)::text FROM payments
UNION ALL SELECT 'stock entries', count(*)::text FROM stock_entries
UNION ALL SELECT 'stock, quantity', coalesce(sum(quantity), 0)::text FROM stock_entries
UNION ALL SELECT 'account entries', count(*)::text FROM account_entries
UNION ALL SELECT 'owed, amount', coalesce(sum(amount), 0)::text FROM account_entries
UNION ALL SELECT 'tables with forced row-level security', count(*)::text FROM pg_class WHERE relforcerowsecurity
SQL
}

echo "Copying $source_db to $copy"
sql -d postgres -c "DROP DATABASE IF EXISTS $copy" -c "CREATE DATABASE $copy OWNER tandaza_owner"
docker exec "$container" sh -c "pg_dump -U postgres $source_db | psql -q -U postgres -v ON_ERROR_STOP=1 -d $copy" >/dev/null
trap 'sql -d postgres -c "DROP DATABASE IF EXISTS $copy"; echo "Removed $copy"' EXIT

before="$(figures)"
echo; echo "Before:"; echo "$before" | sed 's/^/  /'

echo; echo "Applying migrations to the copy"
(cd api && TANDAZA_DB_NAME="$copy" uv run alembic upgrade head 2>&1 | grep -E "Running|Error|error" | sed 's/^/  /' || true)

after="$(figures)"
echo; echo "After:"; echo "$after" | sed 's/^/  /'

echo
if [ "$(echo "$before" | grep -v '^migration')" = "$(echo "$after" | grep -v '^migration')" ]; then
  echo "Every figure is the same before and after."
else
  echo "FIGURES DIFFER. Check each difference is one the migration is meant to make:"
  diff <(echo "$before") <(echo "$after") | sed 's/^/  /' || true
fi
if [ "$(echo "$before" | head -1)" = "$(echo "$after" | head -1)" ]; then
  echo "No migration was applied: the copy was already up to date, or the migration failed (see above)."
  exit 1
fi

echo; echo "Undoing and redoing the newest migration on the copy"
(cd api && TANDAZA_DB_NAME="$copy" uv run alembic downgrade -1 2>&1 | grep -E "Running|Error|error" | sed 's/^/  /' || true)
(cd api && TANDAZA_DB_NAME="$copy" uv run alembic upgrade head 2>&1 | grep -E "Running|Error|error" | sed 's/^/  /' || true)
again="$(figures)"
if [ "$after" = "$again" ]; then
  echo "The same figures after undoing and redoing it."
else
  echo "FIGURES DIFFER after undoing and redoing:"; diff <(echo "$after") <(echo "$again") | sed 's/^/  /' || true
  exit 1
fi
