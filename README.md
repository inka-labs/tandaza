# Tandaza

Route-to-market software for distributors: the back office and field tools a company uses to get goods
from its warehouse onto shop shelves. Reps sell from vans along planned routes, stock and money are
tracked as they move, and managers see what happened. *Tandaza* is Swahili for "spread out".

An experimental product and portfolio piece. It runs locally for now.

## Status

| Part | State |
|---|---|
| API: companies, users, roles, master data, stock, orders, payments, balances | Built and tested |
| Web back office | Not started |
| Field app (native) | Not started |
| Everything in [the roadmap](#roadmap) | Not started |

## Run it

Needs Docker, [uv](https://docs.astral.sh/uv/) and `make`.

```bash
make setup     # once: writes .env with random secrets, installs, starts Postgres, creates the schema
make seed      # optional: a demo company with synthetic data; prints its sign-in details once
make api       # http://127.0.0.1:8810  (interactive docs at /docs)
make check     # lint, types, tests, dependency audit: everything CI runs
```

Other administration is in `cd api && uv run tandaza --help`: `create-tenant`, `set-password`,
`seed-demo`, `export-openapi`.

## What it is for

**Users.** A distributor's sales reps (in the field, often offline), storekeepers, accountants,
supervisors and administrators. Many distributors share one installation, each seeing only its own data.

**The problem.** Field sales run on paper and phone calls lose track of three things: what stock is on
which van, what each customer owes, and what each rep actually did. Existing systems solve this but tend
to grow into several generations of interface, reports that disagree with each other, and field apps
that fail without signal.

**What good looks like.**

- Stock on hand, the stock statement and the movement report always agree, because they are the same data.
- A sale recorded offline uploads exactly once, however many times the phone retries.
- A user never sees a menu item they cannot open, and never sees another company's data.
- A changed API field breaks the clients' build, not their users.

**Not in the first version:** the web and mobile apps, route plans and visits, approvals, returns and
credit notes, territories and maps, analytics, ERP integration, AI features, billing. See the roadmap.

## How it is built

```
 Field app (native, offline-first)     Back office (web)
        |   uploads carry client-made ids     |
        +------------------+------------------+
                           v
                  API  (FastAPI, one deployable)
   org | geography | customers | catalog | inventory | sales | accounts
                           |
                           v
                 Postgres 17 + PostGIS
        row-level security per company; two append-only ledgers
```

### Decisions

**One API, modules inside it.** `api/src/tandaza/modules/<name>/` each hold their tables (`models.py`),
request and response shapes (`schemas.py`), routes (`router.py`) and rules (`service.py`). Shared
machinery is in `core/`. Splitting into services is not worth it at this size.

**FastAPI and Pydantic, not Django.** Every request body, response and setting is a Pydantic model.
Unknown fields are rejected by name (`extra="forbid"`). The API publishes its schema as
`api/openapi.json`, which is committed; a test fails if it is stale. The web and mobile clients will
generate their TypeScript types from that file, so the three apps cannot drift apart silently.

**Multi-tenancy is enforced by the database.** Every tenant-owned table has a `tenant_id` and a forced
Postgres row-level security policy. The API connects as a role that owns nothing, and sets the current
company once per request, inside the request's transaction. With no company set, tenant tables return
nothing and refuse inserts. A forgotten `WHERE` therefore cannot leak data, and a test fails if a new
table is added without the policy.

**Stock and customer balances are ledgers.** There is no "quantity" or "balance" column to get out of
step. Each change is one row in `stock_entries` or `account_entries`; balances and reports are sums.
The API's database role has no `UPDATE` or `DELETE` right on either table, so history cannot be
rewritten: a mistake is corrected by a new entry.

**Uploads are safe to repeat.** Orders and payments accept a client-made id. Sending the same one again
returns the stored record and changes nothing, which is what an offline device needs.

**Prices are the server's.** An order line names a pack and a quantity. The price and tax come from the
price list; a client cannot send its own.

**One permission list drives the menu and the API.** Permissions are defined in
`core/permissions.py`. `GET /auth/navigation` returns only the menu entries the signed-in user's role
can open, and the same permission codes guard the routes behind them.

**Money and quantities are decimals**, sent as strings with a fixed number of places (`"110.00"`,
`"24.000"`), never floats.

**Days follow the company's time zone** (default `Africa/Nairobi`) in date filters and reports.

### Stack

| Layer | Choice |
|---|---|
| API | Python 3.14, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, psycopg 3 |
| Database | Postgres 17 with PostGIS, in Docker (`db/`) |
| Auth | Argon2id password hashes, signed access tokens (JWT) |
| Tooling | uv, ruff (lint, format, security rules), mypy strict, pytest, pip-audit |
| Web (planned) | React + TypeScript, types generated from `openapi.json` |
| Field app (planned) | React Native (Expo), local SQLite, same generated types |

### Security

Done: per-company isolation in the database; least-privilege database roles; secrets only in `.env`
(generated locally, never committed); Argon2id; sign-in errors that do not reveal which emails exist;
strict input validation; a deactivated user's token stops working at once; dependency audit in `make check`.

Not done yet, in the order they should be: refresh tokens with rotation (needed by the field app),
sign-in rate limiting and lockout, an audit log of who changed what, two-factor sign-in for
administrators, content-security and CORS rules (with the web app).

## Known simplifications

- An order is sold and invoiced in one step. Pre-selling (order, then deliver, then invoice) is planned.
- A confirmed order cannot be reversed yet; that needs credit notes and returns.
- A customer's credit limit is recorded but not enforced.
- Companies are created from the command line; there is no platform-admin area.
- Order numbers are gapless per company, which queues that company's order creation one at a time.
  Fine at this scale; worth revisiting for very high volumes.
- A repeated manual stock entry or transfer is detected by its id, but two identical requests arriving
  at the same instant are not yet guarded by a unique index the way orders and payments are.
- The GitHub Actions workflow has not run on a hosted runner yet; `make check` is what has been verified.

## Roadmap

The aim is a complete route-to-market system. In build order:

1. **Web back office** over the existing API: sign in, menus from permissions, lists with server-side
   paging and per-page filters, the order, payment and stock screens.
2. **Field app**: offline catalogue and customers, van sale, collect payment, sync.
3. **Field execution**: route plans (visit day, week, frequency, sequence), visits with GPS check-in,
   mandatory activities, attendance, live location.
4. **Inventory depth**: van loading requests with approval and photos, returns, batches and serial
   numbers, end-of-day van reconciliation (stock and cash together).
5. **Sales depth**: pre-sell orders with delivery, credit notes, discounts and promotions, credit-limit
   and approval rules, targets and commissions.
6. **Territories**: drawn territories on a map, generating them from outlet locations and rep capacity,
   route optimisation.
7. **Merchandising**: surveys and audits with photos, point-of-sale material tracking, brand
   ambassador assignments.
8. **Analytics**: dashboards, product and customer health, month-on-month reports, exports as
   background jobs.
9. **Integrations**: an outbox to ERP systems with a visible log per record, SMS, M-Pesa collection
   and automatic matching, tax-authority invoice signing.
10. **AI**: shelf-photo analysis (share of shelf, on-shelf availability) and an assistant that answers
    questions with read-only queries limited to the asker's permissions.
11. **Platform**: company administration, subscriptions and licences, audit log, a CRM mode (leads,
    contacts, appointments).

## Data

All demo and test data is synthetic: invented outlets, products and people. No real company's data,
branding or code is used anywhere in this repository.
