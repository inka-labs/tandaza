# Tandaza

Route-to-market platform for distributors. Read `README.md` first: it records what this is for, the
architecture decisions and the roadmap. This file holds the working rules.

## Commands

Run from the repo root. The database must be up (`make db`) for migrations and tests.

| Command | What it does |
|---|---|
| `make setup` | First run: `.env` with random secrets, both apps' dependencies, database, schema |
| `make api` | API on http://127.0.0.1:8810 (docs at `/docs`) |
| `make web` | Web back office on http://127.0.0.1:8811 (needs the API running) |
| `make seed` | The demo company, traded up to now. `make seed-today` tops it up at any time |
| `make check` | API: lint, types, tests, audit. Web: lint, types, unit tests, build. Run before calling any change done |
| `make e2e` | Browser tests through the real web app, API and database |
| `make openapi` | After any change to routes or schemas: rewrite `api/openapi.json` and the web client generated from it |
| `make migrate` | Apply migrations |
| `cd api && uv run tandaza --help` | Admin commands (create a company, set a password, seed the demo) |

Ports: API 8810, web 8811, Postgres 5440. The browser tests use their own API on 8812 (database
`tandaza_e2e`) and their own web server on 8813, so they never touch what a developer has running.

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
- **Every error has one shape**, `{code, detail, fields}`: raise a `DomainError` subclass with a plain
  sentence, a stable `code`, and `field=` when one input is to blame. The web app shows `detail` to
  people and puts each of `fields` beside its input, so the sentence must make sense on a screen.
- **A screen never adds up money or stock.** If a page needs a figure (a total over a list, what is
  left of a payment, whether stock is low), the API returns it. A total must cover the same rows the
  list does, limited the same way for someone who sees only their own records, and is null when there
  is nothing to add up.
- **A screen never decides what is allowed either.** When a page needs to say that something cannot be
  done and why (a role cannot be changed or removed, a user cannot be changed, a permission cannot be
  given), the API returns the sentence in a field (`locked`, `cannot_remove`), built by the same
  function that raises the refusal (`_role_lock`, `_role_keep`, `_user_lock`). A test checks that the
  field and the refusal agree for every kind of caller (`tests/test_said_by_the_api.py`).
- **Unknown query parameters are refused**, so every parameter must be declared on its route.
- **A migration is rehearsed on a copy of the demo database before it is applied**:
  `scripts/rehearse-migration.sh` copies the database, applies the migration to the copy, compares the
  figures (counts and sums of orders, payments, stock and balances) before and after, and undoes and
  redoes it. The copy must be owned by the same role as the real database, which the script sees to.

## The web app

`web/README.md` is the guide: the look, the rules for every screen, how a list and a form are written,
the building blocks, and how tests are written. `web/src/features/customers/` is the worked example.
The short version:

- An area of the menu is a folder in `web/src/features/` and imports nothing from another area.
- Screens are composed from `web/src/ui`; they do not restyle a block or build a second one.
- `web/src/api/generated` is generated. After an API change run `make openapi`, never edit it.
- The server validates. A form gives each field the API's name for its value and nothing more.
- `web/src/test/rules.test.ts` reads every area's source for the rules a type-checker cannot see (a
  refresh by hand, a hand-built link or alert, a name cut short, a sign read, arithmetic on a figure).
- The design is recorded in `PRODUCT.md` and `DESIGN.md`. A document's state is a stamp; nothing else is.

## Conventions

- Python 3.14, ruff line length 110, mypy strict. Comments say why, not what.
- A new module goes in `api/src/tandaza/modules/<name>/` with `models.py`, `schemas.py`, `router.py`
  and, when it has rules of its own, `service.py`. Register the models in `tandaza/models.py` and the
  router in `tandaza/main.py`.
- Plain list/create/read/update resources use `crud_routes`; documents with behaviour write their routes
  by hand.
- New permissions go in `core/permissions.py`, with the matching menu entry in `org/navigation.py`.
  A permission that is useless without others names them in `REQUIRES`.
- TypeScript is checked with Biome and `tsc`; Python with ruff and mypy strict. Neither has exceptions
  switched off for convenience: fix the code, or say in a comment beside it why the rule is wrong there.
- One feature branch per change, small enough to review.
