# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated: React 19, Vite and TypeScript with Tailwind 4, the same family as the owner's other apps. Recommended to the owner and approved on 2026-12-25. The API is FastAPI; the web app's types and request functions are generated from the API's published schema (`api/openapi.json`).

## Users

Office staff at a distribution company in Kenya or East Africa: sales supervisors, accountants, storekeepers, administrators, and the owner or manager. They sit at a desk with a laptop or desktop and work through the day's lists: what was sold, what was collected, what stock is on which van, who owes.

Each role lands on a home made for its own work after signing in (confirmed 2026-12-25): a supervisor sees today's sales and vans, an accountant sees payments waiting to be confirmed, a storekeeper sees stock. Menus and home panels follow the person's permissions.

Sales reps are not users of this surface. They will use a separate native phone app, not yet built.

## Product Purpose

Tandaza is route-to-market software for distributors: it tracks goods from the warehouse, onto vans, into shops, and the money coming back. Field sales run on paper and phone calls lose track of three things: what stock is on which van, what each customer owes, and what each rep actually did. Success is an office that can answer those three questions at any moment and trust the answer.

It is the owner's own experimental product and a portfolio piece. It runs locally for now.

## Positioning

- Stock on hand, the stock statement and the movement report cannot disagree, because all three are sums over one append-only ledger. The same holds for customer balances.
- A sale or payment recorded offline uploads exactly once, however many times the phone retries.
- Nobody is shown a menu item they cannot open, and one company can never see another's data: the database enforces it, not just the code.
- Prices, tax and totals are always the server's. A screen shows them; it never computes them.

## Operating Context

- Many distributors share one installation; each sees only its own data.
- First market: Kenya and East Africa (confirmed 2026-12-25). Kenya shillings, M-Pesa alongside cash, cheques and bank transfers, Nairobi time, and the trade's own terms: outlets, routes, vans, packets and cartons.
- The working day: vans are loaded from the main store in the morning, reps sell from the van along a route and collect payment, accounts confirm what was collected, supervisors watch sales and who is owing.
- Language of the web back office: English only (confirmed 2026-12-25). The phone app's language is undecided.

## Capabilities and Constraints

Built (API, 2026-12-25): companies, users and roles; regions, territories and routes; customers; products with pack sizes and price lists; warehouses and vans; stock receipts, corrections and transfers; orders sold from a van; payments set against invoices and confirmed or rejected by accounts; stock and customer balance reports.

Terms: a *customer* is an outlet (shop, kiosk, wholesaler, supermarket, cafe); a *van* is a warehouse a rep sells from; an *order* is invoiced when confirmed; money and quantities are decimals shown with fixed places.

Not built: route plans and visits, approvals, returns and credit notes, territories on a map, analytics, ERP integration, AI features, billing. The roadmap is in `README.md`.

Undecided: the phone app's platform order (Android or iPhone first) and language; hosting.

## Brand Commitments

- The name is Tandaza, Swahili for "spread out".
- It must not use the name, branding, assets, code or data of any existing product in its category.
- It must not feel like a cramped legacy system (dense grey tables, tiny text everywhere), and it must not feel like cold corporate or banking software with no character (both stated by the owner, 2026-12-25).
- No logo, colours or other brand assets exist yet.

## Evidence on Hand

- A demo company with synthetic data: 36 outlets around Nairobi and Kiambu, 10 tea, coffee and cocoa products, 6 staff, 104 orders and 92 payments over two weeks (`api/src/tandaza/seed.py`). Every outlet, product and person is invented.
- There are no real customers, testimonials, case studies, benchmarks or prices. None may be invented.

## Product Principles

1. One source for every fact. A number shown in two places comes from the same rows.
2. Each person sees their own job, and only that.
3. The server decides anything about money or stock; screens show and ask.
4. Built for patchy networks: anything recorded in the field is safe to send twice.
5. Speak the trade's language: outlets, routes, vans, cartons, shillings.

## Accessibility & Inclusion

No formal standard has been set by the owner. Working assumption until one is: WCAG 2.2 AA, full keyboard use, and layouts that still work on a phone even though the desk is the main setting.
