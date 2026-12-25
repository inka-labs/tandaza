.PHONY: setup db db-stop migrate api seed check lint types test audit openapi

API := cd api &&

setup:            ## First run: secrets, dependencies, database, schema
	./scripts/setup-env.sh
	$(API) uv sync
	$(MAKE) db migrate

db:               ## Start Postgres and wait until it accepts connections
	docker compose up -d --wait db

db-stop:
	docker compose stop db

migrate:          ## Apply database migrations (as the owner role)
	$(API) uv run alembic upgrade head

api:              ## Run the API on http://127.0.0.1:8810 (docs at /docs)
	$(API) uv run uvicorn tandaza.main:app --reload --host 127.0.0.1 --port 8810

seed:             ## Create the demo tenant with synthetic data
	$(API) uv run tandaza seed-demo

check: lint types test audit   ## Everything CI runs. Needs the database up.

lint:
	$(API) uv run ruff check . && uv run ruff format --check .

types:
	$(API) uv run mypy

test:
	$(API) uv run pytest

audit:            ## Known vulnerabilities in dependencies
	$(API) uv run pip-audit --skip-editable

openapi:          ## Rewrite api/openapi.json after an API change
	$(API) uv run tandaza export-openapi openapi.json
