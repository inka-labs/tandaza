.PHONY: setup db db-stop migrate rehearse api web seed seed-today check api-check web-check lint types test audit e2e openapi

API := cd api &&
WEB := cd web &&

setup:            ## First run: secrets, dependencies, database, schema
	./scripts/setup-env.sh
	$(API) uv sync
	$(WEB) npm ci
	$(MAKE) db migrate

db:               ## Start Postgres and wait until it accepts connections
	docker compose up -d --wait db

db-stop:
	docker compose stop db

migrate:          ## Apply database migrations (as the owner role)
	$(API) uv run alembic upgrade head

rehearse:         ## Try the pending migrations on a copy of the demo database and compare its figures
	./scripts/rehearse-migration.sh

api:              ## Run the API on http://127.0.0.1:8810 (docs at /docs)
	$(API) uv run uvicorn tandaza.main:app --reload --host 127.0.0.1 --port 8810

web:              ## Run the web back office on http://127.0.0.1:8811 (needs the API running)
	$(WEB) npm run dev

seed:             ## Create the demo company with synthetic data, traded up to now
	$(API) uv run tandaza seed-demo
	$(API) uv run tandaza seed-today

seed-today:       ## Bring the demo company's trading up to now. Safe to run again at any time
	$(API) uv run tandaza seed-today

check: api-check web-check   ## Everything CI runs except the browser tests. Needs the database up.

api-check: lint types test audit

lint:
	$(API) uv run ruff check . && uv run ruff format --check .

types:
	$(API) uv run mypy

test:
	$(API) uv run pytest

audit:            ## Known vulnerabilities in dependencies
	$(API) uv run pip-audit --skip-editable

web-check:        ## Web: lint, types, unit tests, generated client up to date, build
	$(WEB) npm run check

e2e:              ## Browser tests against a real API and database. Starts its own servers on 8812 and 8813
	$(WEB) npx playwright test

openapi:          ## After an API change: rewrite api/openapi.json and the web client generated from it
	$(API) uv run tandaza export-openapi openapi.json
	$(WEB) npm run api:gen
