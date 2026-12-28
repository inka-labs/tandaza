---
version: 1
slug: "web-src-features-home-todaypage-tsx"
primary_target: "web/src/features/home/TodayPage.tsx"
related_targets: ["web/src/app/Shell.tsx","web/src/styles/app.css"]
---

# Back office shell and Today

Scope: the shell every signed-in page sits in (top bar, section tabs) and the home page, "Today". Every other page of the back office inherits this world. Mode: Operate.

Audience and job: office staff at a distributor (supervisor, accountant, storekeeper, administrator), at a desk in daylight beside a loading yard, glancing between paper delivery notes and the screen. They come to see how the day stands and what is waiting for them, then go and deal with it.

Content: all from `GET /api/v1/overview` and `/overview/book`, which give each role only what it may see. Demo data is synthetic and labelled as such in the README.

Constraints: English only. Works at 390px. WCAG 2.2 AA. No arithmetic on money or stock in the browser.

Chosen by the owner on the decision page, 2026-12-25, with no steer. The sketch they picked is `.impeccable/mocks/decision/model-pick.html`; the build matches its arrangement, palette, type and density.

Unresolved: none.

## Direction contract

THESIS: Every sale, payment and stock movement is a numbered page in the company's book, and its state is a rubber stamp. It refuses the category's stat-card dashboard beside a grey side rail.

OWN-WORLD: A carbon-blue bar over a paper ground with white pages. Document numbers are always serial red in the mono face. Copy tints route a row to a desk: white for sales, pink for accounts, yellow for stores. States are stamps: violet confirmed, green settled, red rejected or low, dashed for not yet. Atkinson Hyperlegible Next, with its Mono for figures.

STORY: The visitor reads the day in time order, sees what is stamped and what still waits, and goes to deal with what waits.

FIRST VIEWPORT: The carbon bar holds Tandaza, the company, the sections, search, "New sale" and the person. Left two thirds: "Today's book", orders and payments interleaved newest first, each with time, red serial number, kind, outlet, amount and stamp; at its foot the page total where Sold minus Collected equals Out on credit. Right third: "Vans out today", then "Needs attention", where a rejected payment carries the one large turned stamp.

Signature interaction: the stamp lands. When someone confirms or rejects a document its stamp presses in (scale from 1.12 with a slight turn, ink from 60 percent, 180ms) and then never moves again. Motion grammar: state changes only, 150 to 200ms ease-out, nothing on page load, nothing when reduced motion is asked for.

FORM: Duplicate Book, position 1 of 7 on the ordered list (the pick; the roll assigned position 3, Painted Front, and the owner chose this instead). seed:a0a5c4803d2a855f

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
