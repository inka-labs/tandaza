import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { BookEntry, Overview } from "@/api/generated/model";
import { todayIn } from "@/lib";
import { mockApi, refusal, renderPage } from "@/test/app";
import Home from "./routes";

const SUPERVISOR = [
  "orders.view",
  "orders.view_all",
  "payments.view",
  "payments.view_all",
  "inventory.view",
  "balances.view",
];
const today = todayIn("Africa/Nairobi");
const by = { id: "u1", full_name: "Kamau Njoroge" };
const customer = { id: "c1", code: "C0001", name: "Baraka Mini Mart", channel: "general_trade" as const };

function entry(over: Partial<BookEntry>): BookEntry {
  return {
    kind: "order",
    id: "11111111-1111-4111-8111-111111111111",
    occurred_at: `${today}T11:52:00Z`,
    number: "SO-000127",
    title: "Baraka Mini Mart",
    customer,
    amount: "8972.60",
    quantity: null,
    status: "confirmed",
    method: null,
    by,
    ...over,
  };
}

const book = [
  entry({}),
  entry({
    kind: "payment",
    id: "22222222-2222-4222-8222-222222222222",
    number: "RC-000096",
    amount: "4000.00",
    status: "pending",
    method: "mpesa",
  }),
  entry({
    kind: "payment",
    id: "33333333-3333-4333-8333-333333333333",
    number: "RC-000088",
    amount: "12400.00",
    status: "rejected",
    method: "cash",
  }),
  entry({
    kind: "order",
    id: "44444444-4444-4444-8444-444444444444",
    number: "SO-000124",
    amount: "4486.00",
    status: "draft",
  }),
  entry({
    kind: "transfer",
    id: "55555555-5555-4555-8555-555555555555",
    number: "TR-000012",
    customer: null,
    title: "Main store to Van 1",
    amount: null,
    quantity: "240.000",
    status: "recorded",
  }),
];

const overview: Overview = {
  day: {
    date: today,
    sold: "184320.00",
    orders: 23,
    vans: 4,
    collected: "151900.00",
    out_on_credit: "32420.00",
    payments_received: "163400.00",
    payments: 19,
    sold_yesterday_by_now: "164200.00",
    history: [],
  },
  vans: [
    {
      warehouse: { id: "w1", code: "VAN1", name: "Van 1", kind: "van" },
      rep: by,
      routes: ["Parklands", "Ruiru"],
      sold: "68400.00",
      collected: "60000.00",
      orders: 9,
      last_sale_at: `${today}T11:52:00Z`,
      loaded: "3600.000",
      on_hand: "2232.000",
      stock_left_percent: 62,
      low_products: 0,
      loading_since: null,
    },
    {
      warehouse: { id: "w3", code: "VAN3", name: "Van 3", kind: "van" },
      rep: null,
      routes: [],
      sold: "39800.00",
      collected: "0.00",
      orders: 4,
      last_sale_at: `${today}T10:00:00Z`,
      loaded: "3600.000",
      on_hand: "756.000",
      stock_left_percent: 21,
      low_products: 3,
      loading_since: null,
    },
    {
      warehouse: { id: "w5", code: "VAN5", name: "Van 5", kind: "van" },
      rep: { id: "u5", full_name: "Hassan Ali" },
      routes: ["Juja"],
      sold: "0.00",
      collected: "0.00",
      orders: 0,
      last_sale_at: null,
      loaded: "1200.000",
      on_hand: "1200.000",
      stock_left_percent: 100,
      low_products: 0,
      loading_since: `${today}T11:40:00Z`,
    },
  ],
  attention: {
    rejected_payments: [
      {
        id: "33333333-3333-4333-8333-333333333333",
        number: "RC-000088",
        customer: { ...customer, name: "Imani Wholesalers Kangemi" },
        amount: "12400.00",
        reason: "M-Pesa code not found on the statement.",
        rejected_at: `${today}T12:10:00Z`,
        rejected_by: { id: "u9", full_name: "Hassan Abdi" },
      },
    ],
    payments_waiting: { count: 16, amount: "48750.00" },
    overdue: { count: 3, amount: "86200.00", after_days: 45 },
    low_stock: [
      {
        warehouse: { id: "s1", code: "MAIN", name: "Main store", kind: "warehouse" },
        product: { id: "p1", sku: "A", name: "Highland Tea Bags 100s" },
        on_hand: "4.000",
        daily_need: "30.000",
      },
      {
        warehouse: { id: "s1", code: "MAIN", name: "Main store", kind: "warehouse" },
        product: { id: "p2", sku: "B", name: "Rift Instant Coffee 50g" },
        on_hand: "2.000",
        daily_need: "12.000",
      },
    ],
  },
};

const api = (over: Partial<Record<string, () => unknown>> = {}) =>
  mockApi({
    "GET /api/v1/overview": () => overview,
    "GET /api/v1/overview/book": () => ({ items: book, total: 43, limit: 10, offset: 0 }),
    ...over,
  } as Parameters<typeof mockApi>[0]);

/** A line of the book. A value folded under another column for narrow screens appears twice; either will do. */
const row = (text: string) => {
  const book = screen.getByRole("table", { name: "The day's documents, newest first" });
  const found = within(book).getAllByText(text)[0]?.closest("tr");
  if (!found) throw new Error(`no line in the book for ${text}`);
  return found;
};

describe("the day's book", () => {
  it("lists every kind of document with its number, its words, its figure and its stamp", async () => {
    api();
    renderPage(<Home />, { permissions: SUPERVISOR });
    await screen.findByText("SO-000127");

    const order = within(row("SO-000127"));
    expect(order.getByRole("link", { name: "SO-000127" })).toHaveAttribute(
      "href",
      "/orders/11111111-1111-4111-8111-111111111111",
    );
    expect(order.getByText("Order")).toBeInTheDocument();
    expect(order.getByText("8,972.60")).toBeInTheDocument();
    expect(order.getAllByText("Confirmed").length).toBeGreaterThan(0);
    expect(order.getByText("K. Njoroge")).toBeInTheDocument();

    const payment = within(row("RC-000096"));
    expect(payment.getByRole("link", { name: "RC-000096" })).toHaveAttribute(
      "href",
      "/payments/22222222-2222-4222-8222-222222222222",
    );
    expect(payment.getByText("M-Pesa payment")).toBeInTheDocument();
    expect(payment.getAllByText("Waiting").length).toBeGreaterThan(0);

    expect(within(row("RC-000088")).getAllByText("Rejected").length).toBeGreaterThan(0);
    expect(within(row("SO-000124")).getAllByText("Draft").length).toBeGreaterThan(0);
  });

  it("tints a row for the desk it belongs to: pink for accounts, yellow for stores, none for sales", async () => {
    api();
    renderPage(<Home />, { permissions: SUPERVISOR });
    await screen.findByText("SO-000127");

    expect(row("RC-000096").className).toContain("bg-copy-pink");
    expect(row("Main store to Van 1").className).toContain("bg-copy-yellow");
    expect(row("SO-000127").className).not.toMatch(/bg-copy-/);
  });

  it("shows a stock document's number and its quantity in units, with no stamp", async () => {
    api();
    renderPage(<Home />, { permissions: SUPERVISOR });
    await screen.findByText("SO-000127");

    const moved = within(row("Main store to Van 1"));
    expect(moved.getAllByText("Stock moved").length).toBeGreaterThan(0);
    expect(moved.getByText("240")).toBeInTheDocument();
    expect(moved.getByText(/units/)).toBeInTheDocument();
    // Its number leads to the stock statement, narrowed to this document.
    expect(moved.getByRole("link", { name: "TR-000012" })).toHaveAttribute(
      "href",
      "/inventory/entries?document=55555555-5555-4555-8555-555555555555",
    );
    // A stock document is recorded, not decided: nothing is stamped on it.
    expect(moved.queryByText(/Confirmed|Waiting|Recorded/)).not.toBeInTheDocument();
  });

  it("writes the number without a link for a role that may not open the stock statement", async () => {
    api();
    renderPage(<Home />, { permissions: ["orders.view", "payments.view"] });
    await screen.findByText("SO-000127");
    const moved = within(row("Main store to Van 1"));
    expect(moved.getByText("TR-000012")).toBeInTheDocument();
    expect(moved.queryByRole("link")).not.toBeInTheDocument();
  });

  it("gives someone who sees only stock a book of numbered documents, without the column of stamps", async () => {
    api({ "GET /api/v1/overview": () => ({ ...overview, day: null }) });
    renderPage(<Home />, { permissions: ["inventory.view"] });
    await screen.findAllByText("Main store to Van 1");
    const book = within(screen.getByRole("table", { name: "The day's documents, newest first" }));
    expect(book.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Time",
      "No.",
      "Document",
      "Store",
      "By",
      "Quantity",
    ]);
  });

  it("asks for ten lines of the day in the address, and says which span is in view", async () => {
    const calls = api();
    renderPage(<Home />, { path: "/?day=2026-12-17&page=2", permissions: SUPERVISOR });
    await screen.findByText("SO-000127");

    expect(Object.fromEntries(calls.to("GET /api/v1/overview/book")[0]?.url.searchParams ?? [])).toEqual({
      day: "2026-12-17",
      limit: "10",
      offset: "10",
    });
    expect(calls.to("GET /api/v1/overview")[0]?.url.searchParams.get("day")).toBe("2026-12-17");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Book for Thursday 17 December 2026");
    expect(screen.getByText(/Showing/)).toHaveTextContent("Showing 11 to 20 of 43 documents");
  });

  it("shows today for an address that asks for a day that is not one, or is yet to come", async () => {
    const calls = api();
    renderPage(<Home />, { path: "/?day=2999-01-01", permissions: SUPERVISOR });
    await screen.findByText("SO-000127");
    expect(calls.to("GET /api/v1/overview")[0]?.url.searchParams.get("day")).toBe(today);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Today's book");
    expect(screen.getByRole("button", { name: "The day after" })).toBeDisabled();
  });

  it("steps to the day before, and back to today with nothing in the address", async () => {
    api();
    const { router } = renderPage(<Home />, { path: "/?page=3", permissions: SUPERVISOR });
    await screen.findByText("SO-000127");

    await userEvent.click(screen.getByRole("button", { name: "The day before" }));
    expect(router.state.location.search).toMatch(/^\?day=\d{4}-\d{2}-\d{2}$/);
    expect(router.state.location.search).not.toContain(today);

    await userEvent.click(await screen.findByRole("button", { name: "Back to today" }));
    expect(router.state.location.search).toBe("");
  });

  it("says so when nothing has happened yet, and what the API said when it could not be read", async () => {
    api({ "GET /api/v1/overview/book": () => ({ items: [], total: 0, limit: 10, offset: 0 }) });
    const first = renderPage(<Home />, { permissions: SUPERVISOR });
    expect(await screen.findByText("Nothing in the book yet")).toBeInTheDocument();
    // Every morning the book is empty until the vans go out, so yesterday's is one press away.
    await userEvent.click(screen.getByRole("button", { name: "Open yesterday's book" }));
    expect(first.router.state.location.search).toMatch(/^\?day=\d{4}-\d{2}-\d{2}$/);
    first.unmount();

    api({ "GET /api/v1/overview/book": () => refusal(500, "server_error", "The server had a problem.") });
    const second = renderPage(<Home />, { permissions: SUPERVISOR });
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
    second.unmount();

    // A refusal is said too, without the button: asking again would only be refused again.
    api({ "GET /api/v1/overview/book": () => refusal(403, "forbidden", "Your role does not allow this.") });
    renderPage(<Home />, { permissions: SUPERVISOR });
    expect(await screen.findByText("Your role does not allow this.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("the day's total", () => {
  it("writes the three figures the API gives, and adds nothing up itself", async () => {
    // Figures that do not add up, to prove the page shows the API's and computes none of its own.
    const odd = {
      ...overview,
      day: { ...overview.day, sold: "100.00", collected: "30.00", out_on_credit: "999.99" },
    } as Overview;
    api({ "GET /api/v1/overview": () => odd });
    renderPage(<Home />, { permissions: SUPERVISOR });

    const total = within(await screen.findByRole("region", { name: "The day's total" }));
    expect(total.getByText("100.00")).toBeInTheDocument();
    expect(total.getByText("30.00")).toBeInTheDocument();
    expect(total.getByText("999.99")).toBeInTheDocument();
    expect(total.queryByText("70.00")).not.toBeInTheDocument();
    expect(total.getAllByText("23 orders across 4 vans and stores").length).toBeGreaterThan(0);
    expect(total.getByText(/By this time yesterday/)).toHaveTextContent("164,200.00");
    expect(total.getByText(/Payments received today/)).toHaveTextContent(
      "Payments received today, for these orders or older ones: 163,400.00 in 19 payments.",
    );
  });

  it("is left out for a day with no sales and no money in, which has nothing to add up", async () => {
    const empty = {
      ...overview,
      day: {
        ...overview.day,
        orders: 0,
        payments: 0,
        sold: "0.00",
        collected: "0.00",
        out_on_credit: "0.00",
      },
    } as Overview;
    api({
      "GET /api/v1/overview": () => empty,
      "GET /api/v1/overview/book": () => ({ items: [], total: 0, limit: 10, offset: 0 }),
    });
    renderPage(<Home />, { path: "/?day=2026-11-01", permissions: SUPERVISOR });

    expect(await screen.findByText("Nothing was recorded on this day")).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Vans that day" });
    expect(screen.queryByRole("region", { name: "The day's total" })).not.toBeInTheDocument();
    // What needs attention is as things stand now, whatever day's book is open, and says so.
    expect(screen.getByRole("heading", { name: "Needs attention now" })).toBeInTheDocument();
    // A day that is over has "no sales", not "no sales yet".
    const loading = within(screen.getByRole("table", { name: /^Vans/ }))
      .getByText("Van 5")
      .closest("tr");
    expect(loading).toHaveTextContent("No sales");
    expect(loading).not.toHaveTextContent("No sales yet");
  });

  it("is left out for a role the API gives no day to", async () => {
    api({ "GET /api/v1/overview": () => ({ ...overview, day: null }) });
    renderPage(<Home />, { permissions: ["inventory.view"] });
    await screen.findAllByText("Main store to Van 1");
    expect(screen.queryByRole("region", { name: "The day's total" })).not.toBeInTheDocument();
  });
});

describe("vans out today", () => {
  it("shows each van's rep, routes, takings and what is left, and tints the one running low", async () => {
    api();
    renderPage(<Home />, { permissions: SUPERVISOR });
    const vans = within(await screen.findByRole("table", { name: /^Vans, with what each has sold/ }));

    const first = (await vans.findByText("Van 1")).closest("tr");
    const low = vans.getByText("Van 3").closest("tr");
    const loading = vans.getByText("Van 5").closest("tr");
    if (!first || !low || !loading) throw new Error("a van is missing");

    expect(within(first).getByText("Parklands, Ruiru")).toBeInTheDocument();
    expect(within(first).getByText("68,400.00")).toBeInTheDocument();
    expect(within(first).getByText("62%")).toBeInTheDocument();
    expect(first.className).not.toMatch(/bg-copy-/);

    expect(within(low).getByText("No rep")).toBeInTheDocument();
    // Running low is stamped, and says on how many products.
    expect(within(low).getByText("Low")).toBeInTheDocument();
    expect(within(low).getByText(/on 3 products/)).toBeInTheDocument();
    expect(within(first).queryByText("Low")).not.toBeInTheDocument();
    expect(low.className).toContain("bg-copy-yellow");

    expect(within(loading).getByText("No sales yet")).toBeInTheDocument();
    expect(within(loading).getByText(/Loaded at/)).toHaveTextContent("Loaded at 14:40, no sales yet");
    expect(within(first).getByRole("link", { name: "Van 1" })).toHaveAttribute(
      "href",
      "/inventory/balances?warehouse=w1",
    );
  });

  it("has no takings column for a role that sees stock but not sales", async () => {
    const stockOnly = {
      ...overview,
      day: null,
      vans: overview.vans?.map((van) => ({ ...van, sold: null, collected: null, orders: null })),
    } as Overview;
    api({ "GET /api/v1/overview": () => stockOnly });
    renderPage(<Home />, { permissions: ["inventory.view"] });

    const vans = within(await screen.findByRole("table", { name: "Vans, with the stock each has left" }));
    expect(vans.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Van",
      "Rep and routes",
      "Load left",
    ]);
    expect(vans.queryByText("68,400.00")).not.toBeInTheDocument();
  });

  it("is left out when the API gives no vans to the role", async () => {
    api({ "GET /api/v1/overview": () => ({ ...overview, vans: null }) });
    renderPage(<Home />, { permissions: ["orders.view", "payments.view"] });
    await screen.findByText("SO-000127");
    expect(screen.queryByRole("heading", { name: "Vans out today" })).not.toBeInTheDocument();
  });
});

describe("what needs attention", () => {
  it("names each thing waiting and leads to where it is dealt with", async () => {
    api();
    renderPage(<Home />, { permissions: SUPERVISOR });
    const panel = (await screen.findByRole("heading", { name: "Needs attention" })).closest("section");
    if (!panel) throw new Error("no panel");
    const attention = within(panel);

    expect(await attention.findByText(/was rejected/)).toHaveTextContent("Payment RC-000088 was rejected");
    expect(attention.getByText(/M-Pesa code not found/)).toHaveTextContent(
      "Imani Wholesalers Kangemi, 12,400.00",
    );
    // The newest rejection carries the page's one large stamp, saying who and when.
    expect(attention.getByText(/H\. Abdi/)).toBeInTheDocument();
    expect(attention.getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      "/payments/33333333-3333-4333-8333-333333333333",
    );

    const links = attention.getAllByRole("link", { name: "Open" }).map((link) => link.getAttribute("href"));
    expect(links).toEqual([
      "/payments?status=pending",
      "/balances?overdue=1",
      "/inventory/balances?warehouse=s1&low=1",
    ]);
    expect(attention.getByText(/16 payments are waiting for accounts/)).toHaveTextContent("48,750.00");
    // The number of days is the API's (45 here), never one the page knows.
    expect(attention.getByText(/3 customers have owed for over 45 days/)).toHaveTextContent("86,200.00");
    expect(attention.getByText(/Main store:/)).toHaveTextContent(
      "Main store: Highland Tea Bags 100s and Rift Instant Coffee 50g are running low",
    );
  });

  it("tells the person who confirms payments that they are waiting for them, first of all", async () => {
    api();
    renderPage(<Home />, { permissions: [...SUPERVISOR, "payments.confirm"] });
    const waiting = await screen.findByText(/16 payments are waiting for you to confirm/);
    const panel = within(
      screen.getByRole("heading", { name: "Needs attention" }).closest("section") as HTMLElement,
    );
    // The morning's work for this person comes before what was rejected.
    const items = panel.getAllByRole("listitem");
    expect(items[0]).toContainElement(waiting);
    expect(items[1]).toHaveTextContent("Payment RC-000088 was rejected");
  });

  it("says nothing is waiting when the API lists nothing, and leaves out what it gives as null", async () => {
    const quiet = {
      ...overview,
      attention: {
        rejected_payments: null,
        payments_waiting: { count: 0, amount: "0.00" },
        overdue: null,
        low_stock: [],
      },
    } as Overview;
    api({ "GET /api/v1/overview": () => quiet });
    renderPage(<Home />, { permissions: SUPERVISOR });
    expect(await screen.findByText("Nothing is waiting for you.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("link", { name: "Open" })).not.toBeInTheDocument());
  });
});
