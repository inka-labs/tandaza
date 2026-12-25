#!/bin/bash
# Writes .env with random local secrets. Does nothing if .env already exists.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -f .env ]; then
  echo ".env already exists; leaving it alone."
  exit 0
fi

secret() { python3 -c 'import secrets; print(secrets.token_urlsafe(32))'; }

cat > .env <<EOF
POSTGRES_PASSWORD=$(secret)
TANDAZA_DB_OWNER_PASSWORD=$(secret)
TANDAZA_DB_APP_PASSWORD=$(secret)
TANDAZA_DB_HOST=127.0.0.1
TANDAZA_DB_PORT=5440
TANDAZA_DB_NAME=tandaza
TANDAZA_SECRET_KEY=$(secret)
EOF
chmod 600 .env
echo "Wrote .env with new random secrets."
