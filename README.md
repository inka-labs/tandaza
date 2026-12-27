# Tandaza

Route-to-market software for distributors: the back office and field tools a company uses to get goods
from its warehouse onto shop shelves. Reps sell from vans along planned routes, stock and money are
tracked as they move, and managers see what happened. *Tandaza* is Swahili for "spread out".

An experimental product and portfolio piece. It runs locally for now.

![A supervisor's day's book: every order, payment and stock movement of the day, the vans, what needs attention, and the day's total](docs/screens/day-book.png)

| An order's own page | A sales rep's day on a phone |
|---|---|
| ![An order with its stamp, lines and closing figures](docs/screens/order.png) | ![The day's book on a phone](docs/screens/day-book-phone.png) |

The pictures are of the demo company, whose data is made up (`make seed`).

## Status

| Part | State |
|---|---|
| API: companies, users, roles, master data, stock, orders, payments, balances, the home screen | Built and tested |
| Web back office: sign-in, the day's book, sales, collections, inventory, products, territories, settings, search | Built and tested |
| Field app (native) | Not started |
| Everything else in [the roadmap](#roadmap) | Not started |

## Run it

Needs Docker, [uv](https://docs.astral.sh/uv/), Node 24 and `make`.

```bash
make setup     # once: writes .env with random secrets, installs both apps, starts Postgres, creates the schema
make seed      # optional: a demo company with synthetic data; prints its sign-in details once
make api       # http://127.0.0.1:8810  (interactive docs at /docs)
make web       # http://127.0.0.1:8811  (in a second terminal)
make check     # lint, types, tests, audit and build, for both apps
make e2e       # browser tests through the real web app, API and database
```

The demo company's trading stops when it was last topped up. `make seed-today` brings it up to the
present, and can be run as often as you like.

Other administration is in `cd api && uv run tandaza --help`: `create-tenant`, `set-password`,
`seed-demo`, `seed-today`, `export-openapi`.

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

**Not built yet:** the field app, route plans and visits, approvals, returns and credit notes,
territories on a map, analytics, ERP integration, AI features, billing. See the roadmap.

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
`api/openapi.json`, which is committed; a test fails if it is stale. The web app's client is generated
from that file (and the field app's will be), and a check fails if the generated client is stale, so a
changed field breaks the build of every app that uses it instead of breaking its users.

**The API answers for every rule, and every figure.** A screen shows and asks. It never works out a
price, a tax, a total or a balance, and never decides what is allowed: the API returns totals over the
same rows a list shows (and none when there is nothing to add up), says whether an order is paid in
full and whether a balance is owed or paid ahead, says which roles and permissions a person may give
and why a role or a user cannot be changed or removed, and says in one sentence why it refused. Each
of those reasons comes from the same function that does the refusing, so what a screen says about a
record before anyone tries is what the API would answer about it. (Whether the person's own role
allows the action at all is checked apart, on both sides.) Every error has one shape, `{code, detail, fields}`, so a
form can put each message beside its field. An address that leads nowhere is "not found", whether the
record is missing, belongs to another company, or the address was mistyped.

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
can open, and the same permission codes guard the routes behind them. Nobody can give, or take control
of, more than their own role allows.

**A sign-in a script cannot steal.** The access token lasts fifteen minutes and the web app keeps it
only in memory. The refresh token is an http-only, same-site cookie that works once: each use replaces
it, and a replayed one ends that sign-in everywhere. Changing a password ends every sign-in at once.

**The back office is the company's book.** Its design is called Duplicate Book, after the carbon-copy
delivery and receipt books traders write in. Every sale, payment and stock movement is a numbered page;
a document's state is a rubber stamp that says who decided and when; a row is tinted for the desk it
belongs to (sales, accounts, stores). `PRODUCT.md` records who it is for and `DESIGN.md` records the
system. `web/README.md` is the guide to building on it.

**Money and quantities are decimals**, sent as strings with a fixed number of places (`"110.00"`,
`"24.000"`), never floats.

**Days follow the company's time zone** (default `Africa/Nairobi`) in date filters and reports.

### Stack

| Layer | Choice |
|---|---|
| API | Python 3.14, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, psycopg 3 |
| Database | Postgres 17 with PostGIS, in Docker (`db/`) |
| Auth | Argon2id password hashes, short-lived access tokens (JWT), single-use refresh tokens |
| API tooling | uv, ruff (lint, format, security rules), mypy strict, pytest, pip-audit |
| Web | React 19, TypeScript, Vite, React Router, TanStack Query, Tailwind 4, Radix primitives; client generated by orval |
| Web tooling | Biome, Vitest with Testing Library, Playwright with axe |
| Field app (planned) | React Native (Expo), local SQLite, same generated types |

### Security

Done: per-company isolation in the database; least-privilege database roles; secrets only in `.env`
(generated locally, never committed); Argon2id; sign-in errors that do not reveal which emails exist;
strict input validation, with unknown fields and unknown query parameters refused; access tokens kept
in memory with single-use, rotating refresh tokens in an http-only cookie; a deactivated user's token
and a changed password's sign-ins stop working at once; nobody can grant more than they hold;
dependency audit in `make check`.

Not done yet, in the order they should be: sign-in rate limiting and lockout, an audit log of who
changed what, two-factor sign-in for administrators, a content-security policy and cross-origin rules
for a hosted deployment (locally the web app and the API share one origin).

## Known simplifications

- An order is sold and invoiced in one step. Pre-selling (order, then deliver, then invoice) is planned.
- A confirmed order cannot be reversed yet; that needs credit notes and returns.
- A customer's credit limit is recorded but not enforced.
- Companies are created from the command line; there is no platform-admin area.
- Order numbers are gapless per company, which queues that company's order creation one at a time.
  Fine at this scale; worth revisiting for very high volumes.
- A pack's size can be changed only while it has never been sold, but that check takes no lock against
  an order placed in the same instant.
- Two people editing the same record do not get a warning; forms send only the fields that were
  changed, so they overwrite each other only when they change the same field.
- The person who recorded a payment may also confirm it. Separating the two is a setting to add.
- The GitHub Actions workflow has not run on a hosted runner yet; `make check` and `make e2e` are what
  has been verified.

## Roadmap

The aim is a complete route-to-market system. In build order:

1. ~~**Web back office** over the API~~ Done: sign in, a menu from permissions, the day's book, and the
   sales, collections, inventory, product, territory and settings screens.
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
