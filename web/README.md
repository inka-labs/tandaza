# Tandaza web back office

The office's view of the business: what was sold, what was collected, what stock is on which van, who
owes. React 19, TypeScript, Vite, React Router, TanStack Query and Tailwind 4, over the API in `../api`.
The API client in `src/api/generated` is generated from `../api/openapi.json`.

Read `../PRODUCT.md` for who uses this and how it should feel.

## Run it

Needs Node 24 and the API running (`make api` in the repo root, port 8810).

```sh
npm ci
npm run dev          # http://127.0.0.1:8811
```

For something to look at, make the demo company and bring its trading up to now:

```sh
cd ../api && uv run tandaza seed-demo && uv run tandaza seed-today
```

`seed-demo` prints the company, the users and their password. `seed-today` can be run again at any
time; it adds what has happened on the clock since the last run.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on 8811. `/api` is passed on to `TANDAZA_API_URL` (default `http://127.0.0.1:8810`). |
| `npm run check` | Lint, types, unit tests, generated client up to date, build. Run before calling a change done. |
| `npm run lint` / `lint:fix` | Biome: lint and format. `lint` fails on any finding. |
| `npm run typecheck` | The whole project, strict. |
| `npm run typecheck:feature -- orders` | Only `src/features/orders` and what it imports. For when another area is half-written. |
| `npm test` | Vitest. `npx vitest run src/features/orders` runs one area's tests. |
| `npm run e2e` | Playwright, against a real API and database. `npx playwright test e2e/orders.spec.ts` runs one file. |
| `npm run api:gen` | Rebuild `src/api/generated` from the committed `api/openapi.json`. After an API change run `make openapi` from the repository's root instead: it rewrites that file first, then runs this. Commit both. |

## How it is laid out

```
src/
  app/        the frame: session, sign-in, the bar and menu, routing, error screens
  ui/         the building blocks every screen is made of        import from "@/ui"
  lib/        the session's hooks, list state, formatting         import from "@/lib"
  api/        http.ts (the one request function) and generated/   never edit generated/
  features/   one folder per area of the menu; each serves the addresses under its own name
  test/       the kit for a page's unit tests
e2e/          browser tests, one file per area, and their fixtures
```

If a brand-new folder's pages come up unstyled in `npm run dev`, restart it: the stylesheet is built
from the files that existed when the dev server started.

An area is a folder in `src/features` with a `routes.tsx` whose default export holds its `<Routes>`.
The app finds it by the folder's name: `features/orders` serves `/orders` and everything under it, and
is downloaded the first time someone opens it. An area imports from `@/ui`, `@/lib` and `@/api`, never
from another area; it reaches other areas by linking to their addresses.

The bar marks the section of the menu an address belongs to, and shows that section's pages as tabs. A
page reached from a button (`/inventory/receive`) belongs to the section whose pages share the first
part of its address. A page that is nobody's section, the person's own `/account` and `/search`, has an
address of its own first part, so the bar marks nothing and shows no tabs.

`features/customers` is the worked example of a list, a record's own page and a form. Copy its shape.

## The look

The direction is called Duplicate Book, after the carbon-copy delivery and receipt books traders write
in. It lends the screen four things and no more: its type, its palette, its density and one signature.
`src/styles/app.css` holds the tokens; only the colours named there exist.

- **Carbon** (`bg-carbon`) is the bar across the top and the primary button. One primary button a page.
- **Serial red** is for document numbers (SO-000127, RC-000088) and nothing else: `<Serial>`.
- **Copy tints** say whose desk a row belongs to: white for sales, pink for accounts, yellow for stores.
  Only a list that mixes desks is tinted (the day's book, a statement), or a row that needs the stores'
  eye (stock running low). A list of one kind of thing stays white.
- **A document's state is a rubber stamp**: `<Stamp>`, with `orderStamp(status)` and
  `paymentStamp(status)` to choose it. Small and straight in a list. Large, turned, and saying who and
  when, on the document's own page (`stampDetail` writes that line), and on the newest rejected payment
  under "Needs attention" on the front page: one large stamp to a view. Stock that is running low is
  stamped too: a red LOW on its yellow row. Nothing else is ever a stamp, and nothing else is ever
  turned. A record that is switched off is not a document: it says so in words, with `<InUse>`.
- **The double rule** (3px, `border-double border-ink`) means ruled off: under the figure that is a total
  (`<Sums>` draws it under the total that closes a document, `border-b-[3px]`), and over the day's
  totals and the sign-in card (`border-t-[3px]`). It is not decoration and it is not for errors.
- **Figures that are data** are in the mono face: `<Money>`, `<Quantity>`, `<When>`. The currency is named
  once, in the column heading or beside the title, never on each figure.
- Rows are 48px at the least, controls 40px (a small button, `size="sm"`, is 32px: a row's own action,
  the pager, "Try again"), body text 15px. Nothing is smaller than 12px.
- **Nothing is cut short with an ellipsis**, anywhere: not in a table, a picker, a menu or the bar. A name
  that does not fit runs onto a second line, and what holds it grows. Outlet names end in what tells them
  apart (Faraja Supermarket Umoja, Faraja Supermarket Kangemi). So no `truncate`, no `line-clamp`, no
  width on a name that it cannot wrap within, and no `title` repeating text that is all there to read.
- **One look for a link**: `<TextLink>` for a name or a word that leads somewhere, `<SerialLink>` for a
  document number, `<LinkButton>` for an action that changes the page. Never a `<Link>` with classes of
  its own.
- **A refusal is red ink over one red rule**: the top of a `<Form>`, and `<Refusal>` anywhere else.
  Something true about the page that is not a failure is a `<Notice>`, in plain ink.

## Rules for every screen

1. **The API decides.** A screen shows and asks. It never works out a price, a tax, a total, a balance,
   a stock level, or whether something is allowed. If a screen needs a figure, the API gives it. The same
   goes for a rule: a page does not test a record's name, repeat a limit ("over 30 days") or restate why
   something is refused. The API says it, in a field made for the purpose (`settled`, `sold`, `is_base`,
   `standing`, `locked`, `cannot_remove`, `overdue_after_days`, `totals` that are null when there is
   nothing to add up) or in its refusal. If the field is missing, add it to the API. Where the line is:
   - **The decision is always the API's.** Whether a role can be removed is `cannot_remove === null`,
     never a look at how many people hold it. Whether sums are shown is whether `totals` came.
     These fields are about the record. Whether the person's own role allows the action at all is
     `can("roles.manage")`, which the page checks as well (rule 7): null means "nothing about this
     record stops you", not "you may".
   - **Where the API can refuse the same action for more than one reason, the reason is the API's
     sentence.** A role may be fixed, or the person's own, or above their own: `locked` says which.
     So do `cannot_remove` on a role and `locked` on a user and on a permission. Show the sentence, in
     a `<Notice>` or as a hint; never write one in the page.
   - **Where a field means one thing, the page may put that meaning in words.** "Sold, so its size is
     fixed" for `sold`; "Paid in full" for `settled`. So may a hint that says what a field is for
     ("Switch off to stop it being sold") and a dialog's sentence about what its action will do. What
     none of them may hold is a number or a test the page would have to keep in step with the API:
     "over 30 days", "only while no order has sold the pack".
   - **A page may follow data the API gives to show what a choice carries with it.** Ticking a
     permission ticks what its `requires` names: that is the API's list, shown. It is not the rule:
     the API completes the set itself when the role is saved, whatever the page showed.
2. **Money and quantities are text from the API to the screen and back.** Never `Number()`, never
   arithmetic, never a comparison, never a look at the sign or a `"-" +` in front. `<Money value="5568.00" />`
   writes `5,568.00` from the text. Whether a balance is owed or paid ahead is the API's `standing`
   (`standingName(standing)` gives the words); which way a stock correction goes is its `direction`.
   (Telling whether a field was changed, by its text against what was loaded, is not a comparison of
   amounts: `100` typed over `100.00` counts as changed, and the API decides what it means.)
3. **A list is a table in a white panel**, paged by the server, with its filters and page number in the
   address so it can be linked to and the back button works. No sorting the API does not offer.
4. **A form is a page**, with its own address. A dialog is only for a decision that needs a reason or a
   second look (rejecting a payment).
5. **The server validates.** A form uses the browser's own checks (`required`, input type) and nothing
   more. What the API says about a value is shown beside the field of that name, in the API's words.
   What is read from the address is the one thing a page checks itself, and only for shape, so that a
   mistyped or cut-off link shows the list unfiltered instead of an error about a value nobody typed.
   A list says the shape of each filter once, to `useListParams`: `isId` for a record's id, `isDay` for
   a From or To, `oneOf([...])` for a status or any other fixed set of words. A value that does not fit
   is then not set, everywhere: not sent, not shown in its field, not counted as a filter. The search
   text `q` is held to the length the API takes without being asked. A shape must take every value
   the page itself sets, the empty one included when empty is a choice (`setFilter` throws
   otherwise); each filter is checked on its own, so a From later than the To is still the API's to
   refuse; and the defaults and shapes are read once, when the list opens.
6. **Every state has something to say**: loading (the shape of what is coming, not a spinner), nothing
   yet (what belongs here and how the first one arrives), nothing that matches, failed (what the API
   said, and a way to try again), and not allowed.
7. **Never show an action that will be refused.** Check `can("orders.create")` and leave the button out.
   A page the role may not open shows `<NoAccessPage />` and asks the API for nothing. The blocks keep
   to it too: `<Problem>` leaves "Try again" out after a refusal (a 4xx), which would only be refused
   again, so always give it `onRetry` and never draw a "Try again" of your own; a `<Dialog>` told its
   decision is no longer `possible` offers only Close.
8. **Plain words.** A button names its action ("Record payment", not "Submit"). Sentence case. No
   "successfully", no exclamation marks. Say customer, van, packet, carton, shilling.
9. **It works from the keyboard and at 390px wide.** Real headings in order, a label on every control,
   state never by colour alone.

## A list

```tsx
const FILTERS = { q: "", status: "", customer: "" };       // every filter, with its value when unset
const SHAPES = { status: oneOf(["draft", "confirmed", "cancelled"]), customer: isId };

export function OrdersPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const allowed = can("orders.view");
  const orders = useListOrders(
    {
      q: filters.q || undefined,                             // an unset filter is not sent
      customer_id: filters.customer || undefined,            // an id, or it would not have been taken
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  if (!allowed) return <NoAccessPage />;

  const columns: Column<OrderSummary>[] = [
    { id: "number", header: "No.", essential: true, cell: (order) => <SerialLink to={`/orders/${order.id}`}>{order.number}</SerialLink> },
    { id: "customer", header: "Customer", fill: true, under: "number", cell: (order) => <TextLink to={`/customers/${order.customer.id}`}>{order.customer.name}</TextLink> },
    { id: "total", header: "Total (KSh)", align: "end", essential: true, cell: (order) => <Money value={order.total} /> },
    { id: "status", header: "Status", under: "total", cell: (order) => { const stamp = orderStamp(order.status); return <Stamp tone={stamp.tone}>{stamp.label}</Stamp>; } },
  ];

  return (
    <Page title="Orders" actions={can("orders.create") ? <LinkButton to="/orders/new" variant="primary">New sale</LinkButton> : null}>
      <FilterBar search={<SearchBox value={filters.q} onChange={(q) => setFilter("q", q)} label="Search orders" placeholder="Number or customer" />}>
        <Field label="Status"><Select value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>...</Select></Field>
      </FilterBar>
      <Panel flush>
        <DataTable caption="Orders" columns={columns} rows={orders.data?.items} rowKey={(order) => order.id}
          loading={orders.isFetching && (orders.isPending || orders.isPlaceholderData)}
          error={orders.error} onRetry={() => void orders.refetch()}
          empty={<Empty title="No orders yet">Sales made from a van appear here.</Empty>} />
        <Pager page={paging.page} pageSize={paging.limit} total={orders.data?.total} onPage={paging.setPage} noun="orders" />
      </Panel>
    </Page>
  );
}
```

What the columns say about width:

- `essential` columns stay on a narrow screen. Give a table two, or three slim ones. The first takes
  the width the others leave.
- `under: "<id>"` makes a column a second line inside that essential column on a narrow screen, instead
  of dropping it. Any other column is dropped under 768px.
- `fill` gives a column the space the others leave on a wide screen. Put it on the column that holds a
  name. A name too long for one line wraps; it is never cut short, and the table is never wider than
  its panel. `wrap` lets a second column of names wrap too. Every other cell stays on one line.
- `wide` is for a column there is only room for from 1280px: who entered it, a second reference.

A column with `under` is in the page twice, once as a column and once as the folded line, with only one
showing at any width. A unit test (which has no stylesheet) therefore finds its text twice: use
`getAllByText`.

When the API returns `totals` for a list, show them with `<Totals>` as the first thing inside the panel,
whenever they came: they are null when there is nothing to add up (no confirmed order in the list, only
rejected payments), and the page never looks at a count or a filter to decide.
Write a document number that is a link with `<SerialLink to=...>`, and give it `state={{ from }}` when
the document's page should lead back to the list as it was left. On a document's own page put the
number in the heading: `<Page title="Payment RC-000088" heading={<>Payment <Serial>RC-000088</Serial></>}>`,
and close its lines with `<Sums>` (subtotal, tax, and the total ruled off).
A button repeated on every row says what it is about with `about`: `<Button about={category.name}>Switch off</Button>`
is read aloud, and found by a test, as "Switch off Kiosk".

`<SearchBox>` stops at 100 characters, the longest search the API takes (`SEARCH_LENGTH`); say
`maxLength` only for a shorter one. A longer text in the address is no search at all: `useListParams`
sees to that for a list's `q`, and `searchFromParam(text)` for a page that reads it another way. A
page number past the end of the list is not an error and has no message: `<Pager>` moves to the last
page there is. A second list on the same page keeps its page number under its own name in the address
and reads it with `pageFromParam(params.get("region_page"))`. A list with its own number of rows says
so in the options: `useListParams(FILTERS, { pageSize: 50 })`.

Address names other pages already link with, and every list uses: `q` for the search, `page`,
`from` and `to` for dates, `customer`, `warehouse`, `product`, `route`, `rep` for a record's id, `status`
for a document's status, and `state` (`active`, `off`, `all`) for whether records are switched off.

## A form

```tsx
const create = useCreateCustomer();
const form = useForm<Values>({ defaultValues: EMPTY });

<Form error={create.error} onSubmit={form.handleSubmit((values) => create.mutate({ data: toRequest(values) }, {
  onSuccess: (created) => { notify.done("Customer added"); void navigate(`/customers/${created.id}`); },
}))}>
  <Panel>
    <FormSection title="The outlet" columns={2}>
      <Field label="Name" name="name" required><TextInput {...form.register("name")} /></Field>
      <Field label="Credit limit (KSh)" name="credit_limit"><DecimalInput {...form.register("credit_limit")} /></Field>
    </FormSection>
  </Panel>
  <FormActions>
    <Button type="submit" variant="primary" loading={create.isPending}>Add customer</Button>
    <LinkButton to="/customers" variant="quiet">Cancel</LinkButton>
  </FormActions>
</Form>
```

That is all the wiring there is. `<Form error>` takes what the API answered, and `<Field name>` is the
API's name for the value (its key in the request body; a dotted path such as `lines.0.quantity` for a
value in a list). When a save is refused, each message appears beside its field, the first field at
fault takes the keyboard, a message about something with no field on the screen is shown at the top
(so none can be lost), and a message goes when its field is edited. A field that may be left empty is
marked "optional" for you.

- Send text as typed. `orNull(text)` gives the trimmed text, or null for an optional field left empty.
- On an edit, send only what changed: `only(toRequest(values), Object.keys(form.formState.dirtyFields))`.
- A choice from a long list (a customer, a product) is a `<Picker>` inside a `<Field>`; a choice from a
  short one is a `<Select>`. With react-hook-form, put the `<Field>` inside the `<Controller>`'s render,
  not the other way round: a `<Field>` labels the control that is its direct child. A picker's
  `placeholder` says what to choose ("Choose a customer"); typing on it starts the search.
- A message that is about more than one field, or about none (all of a role's permissions, a whole
  line), is `<Refusal field="permissions" />` where it belongs on the page.
- **A dialog** says a refusal inside itself, with `<Refusal error={mutation.error} />` or the top of
  its `<Form>`, and stays open; it closes when the action succeeds. Give it `possible`: the same test
  that shows the button that opens it (`order.status === "draft"`), read from the record as it is now.
  A refusal reads the record again, so when someone else got there first the test turns false under
  the open dialog: its buttons give way to Close, its `description` (what the action would have done)
  goes, and the refusal stays to be read beside the record as it now is. Draw the dialog wherever
  the page is drawn: a page that turns read-only when its record does must not take the dialog, and
  the refusal in it, away with the form.
- **The keyboard is never left on nothing.** When a dialog closes it goes back to the button that
  opened it. If that button has gone, or goes a moment later when the record is read again (a
  confirmed order has no Confirm button), the page's heading takes it. `<Dialog>` and `<Page>` see to
  this between them, for any control that leaves the page while it has the keyboard. A `<Button>`
  that turns unavailable while it has the keyboard (`loading`, or `disabled` once there is nothing left
  to save) keeps it, refusing presses, until the keyboard moves on. A `<Form>` refusal with no field to
  go to takes the keyboard itself. Where a page removes one of a list of lines, or adds one, it puts
  the keyboard on the line that took the removed one's place, or on the new line, so a person working
  down the lines keeps their place.
- A record's edit form takes it with `values` and `resetOptions: { keepDirtyValues: true }`, never
  `defaultValues` from the record: when the record is read again (after a refusal, for one) the fields
  follow it except where the person has typed. (Two forms have no record that is read again and
  start from what they were opened with: a pack changed in place on the product's page, and the
  person's own details, which come from the sign-in.)
- A control in a table cell, named by its column heading, is `<Field label="Quantity" labelHidden name=...>`.
- A document made here that the phone app can also make (an order, a payment, a stock movement) takes a
  client-made `id`. Make one `crypto.randomUUID()` when the form opens and send it with every try, so a
  save that is sent twice is stored once.

## Building blocks

| Block | For |
|---|---|
| `Page` | Every screen: its title (also the browser tab's), `heading`, `meta`, `actions`, `back`, and `width="form"` for a form. |
| `Panel` | A white page on the paper ground. `flush` for a table. Never one inside another. |
| `DataTable`, `Pager`, `SearchBox`, `FilterBar`, `Totals` | A list, and the API's totals over it. |
| `Sums` | The figures that close a document: subtotal, tax, and the `total` ruled off. A figure left out shows a dash, and is not ruled off until it is one. |
| `Form`, `Field`, `FormSection`, `FormActions`, `Refusal` | A form, and the API's sentence for a refusal that has no field to sit beside. |
| `TextInput`, `DecimalInput`, `DateInput`, `DateTimeInput`, `PasswordInput`, `Textarea`, `Select`, `Checkbox`, `Picker` | Controls. Each goes in a `Field`, except `Checkbox`, which brings its own label. |
| `Button`, `LinkButton` | `primary` (one a page), `secondary`, `quiet` (a way out), `danger` (undoes or refuses). `about` names the row a repeated button is on. |
| `TextLink` | A name or a word that leads somewhere. `aria-current` marks the one in view. |
| `Money`, `Quantity`, `When`, `Serial`, `SerialLink` | Figures and document numbers. |
| `Stamp`, `orderStamp`, `paymentStamp` | A document's state, and stock running low. `landing` plays the press-in once, when the person has just made the decision. |
| `InUse` | Whether a record is active or switched off. |
| `Facts`, `Fact` | A record's details as labels and values. An empty one says "Not set". |
| `Empty`, `Problem`, `Skeleton` | Nothing here, something failed (with "Try again" unless the API refused; `small` and `what` for a select inside a form whose choices did not load), something is coming. |
| `Notice` | Something true about the page to know before acting, which is not a failure: no price list is the default. |
| `NoAccessPage`, `NotFoundPage` | A page the role may not open; an address with nothing behind it (also for a 404 from the API). |
| `Dialog`, `Menu`, `notify.done`, `notify.problem` | A decision that needs a reason (`possible` withdraws its action), a few actions behind a button, a short message after an action. |

From `@/lib`: `useCan`, `useSession`, `useCompany` (name, time zone, currency), `currencyLabel(code)` for
a currency that is not the company's own, `useListParams`, `pageFromParam`, `searchFromParam`,
`SEARCH_LENGTH`, `isId`, `isDay`, `oneOf`, `orNull`, `only`, `groupPermissions`, `standingName`, and the
formatting behind the figures (`formatMoney`,
`formatDay`, `todayIn`, `shiftDay`, `shortName`, `stampDetail`, `momentFromInput`, `inputFromMoment`).

Compose screens from these. Do not restyle them, and do not build a second version of one. If something
is missing, add it to `src/ui` for every area to use.

## Calling the API

A hook is named after the API's operation: `list_orders` is `useListOrders`, `create_order` is
`useCreateOrder`. They are in `src/api/generated/endpoints/<tag>/<tag>.ts`, with their types in
`src/api/generated/model`. A query's parameters are its first argument and its options go in
`{ query: {...} }`. A mutation is called with `{ data }`, or `{ itemId, data }` for one record.

- A hook resolves to the response body itself: `orders.data.items`.
- Every failure is an `ApiError` with `status`, `code` (for code to branch on), `detail` (a sentence a
  person can be shown), `fields`, and `refused` (the API said no, a 4xx, as against a server that fell
  over or could not be reached). `<Problem error>`, `<Form error>` and `notify.problem(error)` show it;
  a page rarely needs to look inside.
- **Nothing is refreshed by hand.** After any save, everything that was fetched is marked out of date
  and what is on screen is asked for again (`src/app/queryClient.ts`). The records lean on each other
  too much for a page to know what its change touched. The same happens after a change the API
  refuses, because a refusal usually means the screen is behind what is true (someone else confirmed
  the order first, the region chosen has been switched off): the refusal is read beside what is true
  now, with no "show it as it is now" button and no `refetch()` in an error handler. The only `refetch`
  a page calls is the one behind "Try again" on something that failed to load.
- The API answers 404 for a record of another company exactly as for one that does not exist, and for
  an address whose id could not be an id (`/orders/abc`). Show `<NotFoundPage>`; never "not allowed",
  and never an error panel for a link that leads nowhere.

## Signing in

The access token lasts fifteen minutes and lives only in memory. The refresh token is an http-only
cookie that scripts cannot read. `src/api/http.ts` sends every request, and when the API says the
token has expired it renews it once, however many requests are waiting, and sends them again.
`src/app/SessionProvider.tsx` checks for a saved sign-in when the app opens and renews the token
before it runs out. Nothing that can sign anyone in is ever put in `localStorage`.

The menu comes from `GET /auth/navigation`, so each role sees its own, and `useCan()` answers from the
role's permissions. Both are a courtesy to the person: the API checks every request again.

## Tests

**A page's unit test** (`src/features/<area>/*.test.tsx`) renders it signed in, with the permissions the
test chooses and an API that answers what the test says. Ask for a button by the exact name a person
hears, `{ name: "Switch off Kiosk" }`: the test setup knows that hidden text stands apart from the word
before it, as it does in a browser.

```tsx
const api = mockApi({ "GET /api/v1/customers": () => ({ items: [], total: 0, limit: 25, offset: 0 }) });
renderPage(<CustomersRoutes />, { path: "/customers?q=shop", route: "/customers/*", permissions: ["customers.view"] });
expect(await screen.findByText("No customers match")).toBeInTheDocument();
expect(api.to("GET /api/v1/customers")[0]?.url.searchParams.get("q")).toBe("shop");
```

`refusal(409, "already_exists", "Another customer already has this code.", [{ field: "code", message }])`
is an API error for a handler to return. A request the test did not expect fails it by name. To test
"Try again", fail with a 500: after a refusal the button is not there. `renderPage` also takes
`state` (what a link carries besides its address: `{ from: "/payments?status=pending" }`) and
`currency` (a company that does not keep its books in shillings). What sits behind an open dialog
is hidden from a screen reader, so ask for it with `{ hidden: true }`.

`src/test/rules.test.ts` reads the source of every area for the rules a type-checker cannot see: a
`refetch()` outside a block's `onRetry`, a "Try again" or a page reload of the page's own, a
hand-built link or alert, a name cut short, a sign read or written, arithmetic on what the API sent.
A page that breaks one fails there, by file and line. It is a net and not a proof: it knows the ways
these rules have been broken, and a review still reads the page.

**Show that a test can fail.** A fix is not covered until its test has been seen to fail with the fix
undone, in a unit test or (for what only a browser can see: a width, where the keyboard is, a menu's
edge) in a browser test. The browser tests run against the dev server, which serves the tree as it
is, so undoing a line and running one test is quick.
`renderPage` returns the router (to see where the page went) and the session (to see that the page
signed out or reloaded it).

**A browser test** (`e2e/<area>.spec.ts`) runs against a real API (port 8812, database `tandaza_e2e`) and
its own dev server (8813), both started for you and left alone if already running. Import `test` and
`expect` from `./fixtures`, which gives each test file a company of its own:

| Fixture | What it is |
|---|---|
| `signIn(path?, person?)` | Open the app at a path, signed in as the administrator or as `person`. |
| `person(role)` | A user holding one of the company's roles: "Supervisor", "Accountant", "Storekeeper", "Sales Rep". |
| `api` | `get`, `post`, `patch`, `put`, `delete` as the administrator, for setting up, for changing a record behind the page's back (to test a refusal), and for checking what was stored. |
| `trading` | A product with prices, a main store, a loaded van and a customer: enough to sell. |
| `expectAccessible()` | Fails on any accessibility rule a machine can check on the page in view. |
| `company` | The company's short name and its administrator's sign-in. |

A test makes the data it needs through `api`, acts through the page, and where it matters reads back
through `api` what was stored. Tests in one file share a company, so none may depend on another having
run, or not run, before it.
