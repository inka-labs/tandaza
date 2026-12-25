# Tandaza

Route-to-market platform for distributors. Read `README.md` first: it records what this is for, the
architecture decisions and the roadmap. This file holds the working rules.

## Commands

Run from the repo root. The database must be up (`make db`) for migrations and tests.

| Command | What it does |
|---|---|
| `make setup` | First run: `.env` with random secrets, dependencies, database, schema |
| `make api` | API on http://127.0.0.1:8810 (docs at `/docs`) |
| `make check` | Lint, types, tests, dependency audit. Run before calling any change done |
| `make openapi` | Rewrite `api/openapi.json`. Run after any change to routes or schemas |
| `make migrate` | Apply migrations |
| `cd api && uv run alembic revision --autogenerate -m "..."` | New migration |
| `cd api && uv run tandaza --help` | Admin commands (create a company, set a password, seed demo) |

Ports: API 8810, web 8811 (planned), Postgres 5440.

## Rules

- **Every tenant-owned table** uses `TenantMixin`, and its migration runs
  `enable_tenant_isolation_sql("<table>")` from `tandaza.core.rls`. `tests/test_tenancy.py` fails otherwise.
- **Routes take `TenantSession`**, never a bare session, so a query cannot run without a company set.
  The login route is the one exception.
- **Check ids that point at other tables** with `get_or_404` or `check_references`. Foreign keys skip
  row-level security, so a guessed id from another company would otherwise be accepted.
- **Services flush, never commit.** One request is one transaction; the tenant setting lasts only that long.
- **Only `inventory/service.py` writes `stock_entries`, only `accounts/service.py` writes
  `account_entries`.** Both are append-only: correct a mistake with a new entry. Anything that removes
  stock calls `ensure_available` first, which takes the warehouse lock.
- **Request bodies extend `Schema`** (unknown fields rejected), **responses extend `ReadSchema`**.
  Money, percentages and quantities in responses use `MoneyOut`, `PercentOut`, `QuantityOut`.
- **Documents created in the field accept a client-made `id`** and return the stored record when it is
  sent again.
- **Migrations run as the owner role; row-level security is forced**, so a data migration that touches
  tenant rows must set `app.tenant_id` per company.
- **Tests run against the real `tandaza_test` database**, through the migrations, as the API's role.
  Do not replace it with SQLite or mocks: the isolation being tested lives in Postgres.
- **A concurrency test must be shown to fail without the lock it protects.** One already passed for
  the wrong reason once (the order-number counter was doing the queueing).
- **All demo and test data is synthetic.** No real company's data, names, branding or code.
- **Secrets live only in `.env`**, which `make setup` generates. Never commit it or print its values.

## Conventions

- Python 3.14, ruff line length 110, mypy strict. Comments say why, not what.
- A new module goes in `api/src/tandaza/modules/<name>/` with `models.py`, `schemas.py`, `router.py`
  and, when it has rules of its own, `service.py`. Register the models in `tandaza/models.py` and the
  router in `tandaza/main.py`.
- Plain list/create/read/update resources use `crud_routes`; documents with behaviour write their routes
  by hand.
- New permissions go in `core/permissions.py`, with the matching menu entry in `org/navigation.py`.
- One feature branch per change, small enough to review.
