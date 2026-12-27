import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type {
  CustomerBalanceRead,
  OpenInvoiceRead,
  PaymentPage,
  PaymentRead,
  PaymentTotals,
  Person,
} from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import PaymentsRoutes from "./routes";

const VIEW = ["payments.view"];
const VIEW_ALL = ["payments.view", "payments.view_all", "customers.view"];
const ACCOUNTS = [
  "payments.view",
  "payments.view_all",
  "payments.create",
  "payments.confirm",
  "customers.view",
  "balances.view",
  "orders.view_all",
];

const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const ORDER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PAYMENT = "99999999-9999-4999-8999-999999999999";
const REP = "22222222-2222-4222-8222-222222222222";
const ref = {
  id: CUSTOMER,
  code: "C0015",
  name: "Baraka Supermarket Buruburu",
  channel: "modern_trade" as const,
};

const payment: PaymentRead = {
  id: PAYMENT,
  number: "RC-000088",
  customer_id: CUSTOMER,
  customer: ref,
  amount: "4000.00",
  method: "mpesa",
  reference: "TEST12345X",
  maturity_date: null,
  note: "Paid at the shop",
  status: "pending",
  received_at: "2026-12-17T09:30:00Z",
  received_by_id: REP,
  received_by: { id: REP, full_name: "Wanjiru Kamau" },
  reviewed_at: null,
  reviewed_by_id: null,
  reviewed_by: null,
  review_note: null,
  allocations: [{ order_id: ORDER_A, order: { id: ORDER_A, number: "SO-000006" }, amount: "3500.00" }],
  unallocated: "500.00",
};

const totals: PaymentTotals = { amount: "151900.00", payments: 12, waiting: 3, waiting_amount: "9000.00" };
const list = (
  items: PaymentRead[],
  total = items.length,
  over: Partial<PaymentTotals> | null = {},
): PaymentPage => ({
  items,
  total,
  limit: 25,
  offset: 0,
  // null is what the API sends when there is nothing to add up.
  totals: over === null ? null : { ...totals, ...over },
});

function open(path: string, permissions: string[]) {
  // Mounted as the app mounts it: every address under /payments.
  return renderPage(<PaymentsRoutes />, { path, route: "/payments/*", permissions });
}

const people = {
  "GET /api/v1/people": () => ({
    items: [{ id: REP, full_name: "Wanjiru Kamau", is_active: true, role: "Sales Rep" } satisfies Person],
    total: 1,
    limit: 200,
    offset: 0,
  }),
};

describe("the list of payments", () => {
  it("asks the API for what the address says, and shows the rows", async () => {
    const api = mockApi({
      ...people,
      "GET /api/v1/payments": () => list([payment], 1),
      [`GET /api/v1/customers/${CUSTOMER}`]: () => ({ id: CUSTOMER, name: ref.name, code: ref.code }),
    });
    open(
      `/payments?q=TEST&status=pending&method=mpesa&from=2026-12-01&to=2026-12-17&customer=${CUSTOMER}&by=${REP}&page=2`,
      VIEW_ALL,
    );

    const row = (await screen.findByRole("link", { name: "RC-000088" })).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("M-Pesa")).toBeInTheDocument();
    expect(within(row).getByText("TEST12345X")).toBeInTheDocument();
    expect(within(row).getByText("4,000.00")).toBeInTheDocument();
    expect(within(row).getByText("Wanjiru Kamau")).toBeInTheDocument();
    // A narrow screen repeats the stamp under the amount, so there may be two in the markup.
    expect(within(row).getAllByText("Waiting").length).toBeGreaterThan(0);

    const asked = api.to("GET /api/v1/payments").map((call) => Object.fromEntries(call.url.searchParams));
    expect(asked).toContainEqual({
      q: "TEST",
      status: "pending",
      method: "mpesa",
      date_from: "2026-12-01",
      date_to: "2026-12-17",
      customer_id: CUSTOMER,
      received_by_id: REP,
      limit: "25",
      offset: "25",
    });
  });

  it("drops values the address should not hold, and a collector for a role that sees only its own", async () => {
    const api = mockApi({ "GET /api/v1/payments": () => list([payment]) });
    open(`/payments?status=bogus&method=gold&from=yesterday&customer=half&by=${REP}`, VIEW);
    await screen.findByRole("link", { name: "RC-000088" });

    expect(Object.fromEntries(api.to("GET /api/v1/payments")[0]?.url.searchParams ?? [])).toEqual({
      limit: "25",
      offset: "0",
    });
    // Everything is the person's own: no column or filter for who collected, no count of what waits.
    expect(screen.queryByRole("columnheader", { name: "Collected by" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Collected by")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Customer")).not.toBeInTheDocument();
    expect(api.calls.map((call) => call.url.pathname)).toEqual(["/api/v1/payments"]);
  });

  it("links to what is waiting for accounts, and carries the customer into Record payment", async () => {
    const api = mockApi({
      ...people,
      "GET /api/v1/payments": (call) =>
        call.url.searchParams.get("status") === "pending" && call.url.searchParams.get("limit") === "1"
          ? list([payment], 16)
          : list([payment]),
      [`GET /api/v1/customers/${CUSTOMER}`]: () => ({ id: CUSTOMER, name: ref.name, code: ref.code }),
    });
    open(`/payments?customer=${CUSTOMER}`, [...VIEW_ALL, "payments.create"]);

    expect(await screen.findByRole("link", { name: "16 waiting for accounts" })).toHaveAttribute(
      "href",
      "/payments?status=pending",
    );
    expect(screen.getByRole("link", { name: "Record payment" })).toHaveAttribute(
      "href",
      `/payments/new?customer=${CUSTOMER}`,
    );
    expect(api.to("GET /api/v1/payments").some((call) => call.url.searchParams.get("limit") === "1")).toBe(
      true,
    );
  });

  it("shows the sums the API gives, and does not make any of its own", async () => {
    mockApi({ ...people, "GET /api/v1/payments": () => list([payment]) });
    open("/payments", VIEW_ALL);
    const sums = (await screen.findByText("Amount, not counting rejected")).closest("dl");
    if (!sums) throw new Error("no totals");
    expect(within(sums).getByText("151,900.00")).toBeInTheDocument();
    expect(within(sums).getByText("12")).toBeInTheDocument();
    expect(within(sums).getByText("Of it, waiting").nextElementSibling).toHaveTextContent("9,000.00");
    // The sums are the first thing in the panel, above the table, and no figure carries the currency.
    expect(sums.closest("table")).toBeNull();
    expect(sums).not.toHaveTextContent("KSh");
  });

  it("shows the sums whenever the API sent them, whichever status is listed, and waiting even when nothing waits", async () => {
    mockApi({
      ...people,
      "GET /api/v1/payments": () =>
        list([{ ...payment, status: "rejected" }], 1, {
          amount: "777.00",
          payments: 0,
          waiting: 0,
          waiting_amount: "0.00",
        }),
    });
    open("/payments?status=rejected", VIEW_ALL);
    const sums = (await screen.findByText("Amount, not counting rejected")).closest("dl");
    if (!sums) throw new Error("no totals");
    expect(within(sums).getByText("777.00")).toBeInTheDocument();
    expect(within(sums).getByText("Of it, waiting").nextElementSibling).toHaveTextContent("0.00");
  });

  it("shows no sums when the API sent none, though rows are listed", async () => {
    mockApi({ ...people, "GET /api/v1/payments": () => list([payment], 1, null) });
    open("/payments", VIEW_ALL);
    await screen.findByRole("link", { name: "RC-000088" });
    expect(screen.queryByText("Amount, not counting rejected")).not.toBeInTheDocument();
    expect(screen.queryByText("Of it, waiting")).not.toBeInTheDocument();
  });

  it("writes a payment's number as a link in serial red, and cuts no reference short", async () => {
    const long = "QWERTYUIOP1234567890ABCDEFGHIJKLMNOP";
    mockApi({ ...people, "GET /api/v1/payments": () => list([{ ...payment, reference: long }]) });
    open("/payments", VIEW_ALL);
    const link = await screen.findByRole("link", { name: "RC-000088" });
    expect(link).toHaveAttribute("href", `/payments/${PAYMENT}`);
    expect(link.querySelector(".text-serial")).not.toBeNull();
    expect(screen.getByText(long)).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Payments" }).querySelector(".truncate, [title]")).toBeNull();
  });

  it("opens a payment that leads back to the list as it was left, filters and page kept", async () => {
    mockApi({
      ...people,
      "GET /api/v1/payments": () => list([payment], 40),
      [`GET /api/v1/payments/${PAYMENT}`]: () => payment,
    });
    const { router } = open("/payments?status=pending&page=2", VIEW_ALL);
    await userEvent.click(await screen.findByRole("link", { name: "RC-000088" }));

    await screen.findByRole("heading", { name: "Payment RC-000088" });
    expect(router.state.location.pathname).toBe(`/payments/${PAYMENT}`);
    expect(screen.getByRole("link", { name: "Payments" })).toHaveAttribute(
      "href",
      "/payments?status=pending&page=2",
    );
  });

  it("writes a customer's name in the one look for a link", async () => {
    mockApi({ ...people, "GET /api/v1/payments": () => list([payment], 1, {}) });
    open("/payments", [...VIEW_ALL]);
    const links = await screen.findAllByRole("link", { name: ref.name });
    for (const link of links) expect(link).toHaveClass("decoration-carbon-soft", "aria-[current]:font-bold");
  });

  it("sends a From or To only when it is a day, keeps the other out of its field, and says what to choose on the customer filter", async () => {
    const api = mockApi({ ...people, "GET /api/v1/payments": () => list([payment]) });
    open("/payments?from=2026-12-01&to=2026-12-1", VIEW_ALL);
    await screen.findByRole("link", { name: "RC-000088" });
    const asked = Object.fromEntries(api.to("GET /api/v1/payments")[0]?.url.searchParams ?? []);
    expect(asked).toMatchObject({ date_from: "2026-12-01" });
    expect(asked).not.toHaveProperty("date_to");
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
    expect(screen.getByLabelText("To")).toHaveValue("");
    expect(screen.getByLabelText("Customer")).toHaveTextContent("Choose a customer");
  });

  it("counts none of the values the address should not hold as a filter", async () => {
    mockApi({ ...people, "GET /api/v1/payments": () => list([payment]) });
    open(`/payments?status=bogus&method=gold&from=yesterday&to=2026-12-1&customer=half&by=zzz`, VIEW_ALL);
    await screen.findByRole("link", { name: "RC-000088" });
    expect(screen.getByLabelText("Status")).toHaveValue("");
    expect(screen.getByLabelText("Method")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("puts a chosen filter in the address and goes back to the first page", async () => {
    mockApi({ ...people, "GET /api/v1/payments": () => list([payment]) });
    const { router } = open("/payments?page=3", VIEW_ALL);
    await screen.findByRole("link", { name: "RC-000088" });

    await userEvent.selectOptions(screen.getByLabelText("Status"), "Waiting");
    await userEvent.selectOptions(screen.getByLabelText("Method"), "Cheque");

    expect(router.state.location.search).toBe("?status=pending&method=cheque");
  });

  it("says when a cheque can be banked, and shows a missing reference as a dash", async () => {
    mockApi({
      "GET /api/v1/payments": () =>
        list([{ ...payment, method: "cheque", reference: null, maturity_date: "2027-01-05" }]),
    });
    open("/payments", VIEW);
    expect(await screen.findByText("Can be banked from 5 Jan 2027")).toBeInTheDocument();
    expect(screen.getByText("\u2013")).toBeInTheDocument();
  });

  it("says there are none yet, to a role that can record one and to one that cannot, or that none match", async () => {
    mockApi({ ...people, "GET /api/v1/payments": () => list([]) });
    const first = open("/payments", [...VIEW_ALL, "payments.create"]);
    expect(await screen.findByText("No payments yet")).toBeInTheDocument();
    expect(screen.getByText(/Record the first one with Record payment/)).toBeInTheDocument();
    first.unmount();

    const second = open("/payments", VIEW);
    expect(await screen.findByText("No payments yet")).toBeInTheDocument();
    expect(screen.queryByText(/Record the first one/)).not.toBeInTheDocument();
    second.unmount();

    open("/payments?q=zzz", VIEW);
    expect(await screen.findByText("No payments match")).toBeInTheDocument();
  });

  it("says what the API said when the list cannot be had, and offers another try", async () => {
    mockApi({ "GET /api/v1/payments": () => refusal(500, "server_error", "The server had a problem.") });
    open("/payments", VIEW);
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("gives a role that only looks no way to record, and a role without the permission nothing at all", async () => {
    const api = mockApi({ ...people, "GET /api/v1/payments": () => list([payment]) });
    const looking = open("/payments", VIEW_ALL);
    await screen.findByRole("link", { name: "RC-000088" });
    expect(screen.queryByRole("link", { name: "Record payment" })).not.toBeInTheDocument();
    looking.unmount();
    api.calls.length = 0;

    open("/payments", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("recording a payment", () => {
  const invoice = (order_id: string, number: string, outstanding: string): OpenInvoiceRead => ({
    order_id,
    number,
    customer_id: CUSTOMER,
    customer_name: ref.name,
    customer: ref,
    ordered_at: "2026-12-10T08:00:00Z",
    total: "5000.00",
    paid: "500.00",
    outstanding,
    overdue: false,
  });
  const invoicePage = (items: OpenInvoiceRead[], total = items.length) => ({
    items,
    total,
    limit: 100,
    offset: 0,
    totals: { invoices: total, outstanding: "9000.00" },
  });
  const owing: CustomerBalanceRead = {
    customer_id: CUSTOMER,
    code: ref.code,
    name: ref.name,
    // No minus sign, yet paid ahead: the page says what the API's standing says, not what the sign does.
    balance: "9000.00",
    standing: "paid_ahead",
    oldest_unpaid_at: null,
    overdue: "0.00",
    route: null,
  };
  const lookups = {
    [`GET /api/v1/customers/${CUSTOMER}`]: () => ({ id: CUSTOMER, name: ref.name, code: ref.code }),
    "GET /api/v1/balances": () => ({ items: [owing], total: 1, limit: 1, offset: 0, totals: {} }),
    "GET /api/v1/balances/invoices": (call: { url: URL }) =>
      call.url.searchParams.get("order_id") && !call.url.searchParams.get("customer_id")
        ? invoicePage([invoice(ORDER_B, "SO-000007", "4486.60")], 1)
        : invoicePage([invoice(ORDER_A, "SO-000006", "4500.00"), invoice(ORDER_B, "SO-000007", "4486.60")]),
  };
  const MAY = [...ACCOUNTS];

  it("sends what was typed as text, with only the invoice rows that have an amount, and goes to the payment", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/payments": () => payment });
    const { router } = open(`/payments/new?customer=${CUSTOMER}`, MAY);

    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), " 4000.00");
    await userEvent.selectOptions(screen.getByLabelText("Method"), "M-Pesa");
    await userEvent.type(screen.getByLabelText(/^M-Pesa code/), "TEST12345X");
    // The invoice list is in; the second row is the one to set against.
    await userEvent.click(await screen.findByRole("button", { name: "Use outstanding for SO-000007" }));
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/payments/${PAYMENT}`));
    const body = api.to("POST /api/v1/payments")[0]?.body as Record<string, unknown>;
    expect(body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      customer_id: CUSTOMER,
      amount: "4000.00",
      method: "mpesa",
      reference: "TEST12345X",
      // The outstanding amount was copied as it came, not worked out.
      allocations: [{ order_id: ORDER_B, amount: "4486.60" }],
    });
    // The API stamps the time when it is not told.
    expect(body).not.toHaveProperty("received_at");
  });

  it("sends the amount typed on an invoice's row trimmed", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/payments": () => payment });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), "100.00");
    await userEvent.type(await screen.findByLabelText("Amount to set against SO-000006"), " 40.00 ");
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(api.to("POST /api/v1/payments")).toHaveLength(1));
    expect(api.to("POST /api/v1/payments")[0]?.body).toMatchObject({
      allocations: [{ order_id: ORDER_A, amount: "40.00" }],
    });
  });

  it("shows the customer's balance and the unpaid invoices only to a role that may see balances", async () => {
    const api = mockApi({ ...lookups });
    open(`/payments/new?customer=${CUSTOMER}`, ["payments.create", "customers.view"]);

    expect(await screen.findByLabelText("Amount", { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Set against unpaid invoices" })).not.toBeInTheDocument();
    expect(api.calls.map((call) => call.url.pathname)).toEqual([`/api/v1/customers/${CUSTOMER}`]);
  });

  it("says how the customer stands from the API's standing, not from the sign of the balance", async () => {
    mockApi(lookups);
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    expect(await screen.findByText(/^Paid ahead\. Balance in KSh:/)).toBeInTheDocument();
    expect(screen.queryByText(/Positive: owes/)).not.toBeInTheDocument();
    expect(screen.getByText("9,000.00")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: `Unpaid invoices for ${ref.name}` })).toBeInTheDocument();
  });

  it("leaves the customer to the API: nothing chosen is sent as it is, and the API's words are beside the field", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/payments": () =>
        refusal(422, "invalid_request", "This is required.", [
          { field: "customer_id", message: "This is required." },
        ]),
    });
    open("/payments/new", MAY);
    const field = await screen.findByLabelText("Customer");
    expect(field).toHaveTextContent("Choose a customer");
    await userEvent.type(screen.getByLabelText("Amount", { exact: true }), "100.00");
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(field).toHaveAccessibleDescription(/This is required\./));
    expect(api.to("POST /api/v1/payments")[0]?.body).toMatchObject({ customer_id: "" });
  });

  it("starts the amount and the row at the invoice's outstanding when it arrives from an order", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/payments": () => payment });
    open(`/payments/new?order=${ORDER_B}`, MAY);

    // The invoice says whose it is; no order is read.
    expect(await screen.findByLabelText("Amount", { exact: true })).toHaveValue("4486.60");
    await waitFor(() =>
      expect(screen.getByLabelText("Amount to set against SO-000007")).toHaveValue("4486.60"),
    );
    expect(screen.getByLabelText("Amount to set against SO-000006")).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(api.to("POST /api/v1/payments")).toHaveLength(1));
    expect(api.to("POST /api/v1/payments")[0]?.body).toMatchObject({
      allocations: [{ order_id: ORDER_B, amount: "4486.60" }],
    });
  });

  it("puts what the API says about a row beside that row, keeps what was typed, and reads the invoices again by itself", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/payments": () =>
        refusal(422, "over_allocated", "Order SO-000007 has 4486.60 outstanding; 99999999.00 is too much.", [
          {
            field: "allocations.0.amount",
            message: "Order SO-000007 has 4486.60 outstanding; 99999999.00 is too much.",
          },
        ]),
    });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);

    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), "100.00");
    const row = await screen.findByLabelText("Amount to set against SO-000007");
    await userEvent.type(row, "99999999.00");
    const before = api.to("GET /api/v1/balances/invoices").length;
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(row).toHaveAccessibleDescription(/is too much\./));
    expect(row).toHaveValue("99999999.00");
    expect(screen.getByLabelText("Amount", { exact: true })).toHaveValue("100.00");
    await waitFor(() => expect(api.to("GET /api/v1/balances/invoices").length).toBeGreaterThan(before));
  });

  it("sends the same id on every try, and a new one only when the API says the id is taken", async () => {
    let answer = 0;
    const api = mockApi({
      ...lookups,
      "POST /api/v1/payments": () => {
        answer += 1;
        if (answer === 1) return refusal(500, "server_error", "The server had a problem.");
        if (answer === 2) return refusal(409, "conflict", "That id belongs to another payment.");
        return payment;
      },
    });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), "100.00");

    const press = async () => userEvent.click(screen.getByRole("button", { name: "Record payment" }));
    await press();
    await screen.findByText("The server had a problem.");
    await press();
    await screen.findByText("That id belongs to another payment.");
    await press();
    await waitFor(() => expect(api.to("POST /api/v1/payments")).toHaveLength(3));

    const ids = api.to("POST /api/v1/payments").map((call) => (call.body as { id: string }).id);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it("asks for a reference only when money did not change hands in cash, and sends the banking date of a cheque only", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/payments": () => payment });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), "100.00");
    expect(screen.queryByLabelText(/^M-Pesa code/)).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Method"), "Cheque");
    await userEvent.type(screen.getByLabelText(/^Cheque number/), "000123");
    await userEvent.type(screen.getByLabelText(/^Date it can be banked/), "2027-01-05");
    // Back to cash: the reference and the date no longer apply, and are not sent.
    await userEvent.selectOptions(screen.getByLabelText("Method"), "Cash");
    expect(screen.queryByLabelText(/^Date it can be banked/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(api.to("POST /api/v1/payments")).toHaveLength(1));
    const body = api.to("POST /api/v1/payments")[0]?.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("reference");
    expect(body).not.toHaveProperty("maturity_date");
  });

  it("sends a cheque's number and the date it can be banked", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/payments": () => payment });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), "100.00");
    await userEvent.selectOptions(screen.getByLabelText("Method"), "Cheque");
    await userEvent.type(screen.getByLabelText(/^Cheque number/), "000123");
    await userEvent.type(screen.getByLabelText(/^Date it can be banked/), "2027-01-05");
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(api.to("POST /api/v1/payments")).toHaveLength(1));
    expect(api.to("POST /api/v1/payments")[0]?.body).toMatchObject({
      method: "cheque",
      reference: "000123",
      maturity_date: "2027-01-05",
    });
  });

  it("says before it is recorded that a payment set against no invoice leaves them all unpaid", async () => {
    mockApi(lookups);
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    const said = await screen.findByText(/Nothing is set against an invoice yet/);
    expect(said.closest('[role="note"]')).toHaveTextContent("every invoice above stays unpaid");
    // Set against one, and the note goes: what is not set against is the ordinary paid ahead.
    await userEvent.click(screen.getByRole("button", { name: "Use outstanding for SO-000007" }));
    expect(screen.queryByText(/Nothing is set against an invoice yet/)).not.toBeInTheDocument();
  });

  it("does not warn about invoices a customer does not have", async () => {
    mockApi({ ...lookups, "GET /api/v1/balances/invoices": () => invoicePage([]) });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    await screen.findByText("No unpaid invoices");
    expect(screen.queryByText(/Nothing is set against an invoice yet/)).not.toBeInTheDocument();
  });

  it("does not send a banking date typed for a cheque once the method is another", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/payments": () => payment });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    await userEvent.type(await screen.findByLabelText("Amount", { exact: true }), "100.00");
    await userEvent.selectOptions(screen.getByLabelText("Method"), "Cheque");
    await userEvent.type(screen.getByLabelText(/^Cheque number/), "000123");
    await userEvent.type(screen.getByLabelText(/^Date it can be banked/), "2027-01-05");
    await userEvent.selectOptions(screen.getByLabelText("Method"), "M-Pesa");
    await userEvent.type(screen.getByLabelText(/^M-Pesa code/), "TEST12345X");
    await userEvent.click(screen.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(api.to("POST /api/v1/payments")).toHaveLength(1));
    const body = api.to("POST /api/v1/payments")[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({ method: "mpesa", reference: "TEST12345X" });
    expect(body).not.toHaveProperty("maturity_date");
  });

  it("says when there are more unpaid invoices than the page shows, and when there are none", async () => {
    mockApi({
      ...lookups,
      "GET /api/v1/balances/invoices": () => invoicePage([invoice(ORDER_A, "SO-000006", "4500.00")], 130),
    });
    const first = open(`/payments/new?customer=${CUSTOMER}`, MAY);
    expect(await screen.findByText(/Showing the oldest 1 of 130 unpaid invoices\./)).toBeInTheDocument();
    first.unmount();

    mockApi({ ...lookups, "GET /api/v1/balances/invoices": () => invoicePage([]) });
    open(`/payments/new?customer=${CUSTOMER}`, MAY);
    expect(await screen.findByText("No unpaid invoices")).toBeInTheDocument();
  });

  it("is a page a role without the permission cannot open, and asks the API for nothing", async () => {
    const api = mockApi({});
    open("/payments/new", VIEW_ALL);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("one payment", () => {
  const read = { [`GET /api/v1/payments/${PAYMENT}`]: () => payment };

  it("shows the document, with its stamp saying who and when, and the invoices it was set against", async () => {
    mockApi(read);
    open(`/payments/${PAYMENT}`, ACCOUNTS);

    const heading = await screen.findByRole("heading", { name: "Payment RC-000088" });
    // The number in the heading is in serial red.
    expect(within(heading).getByText("RC-000088")).toHaveClass("text-serial");
    expect(screen.getByText("Waiting")).toBeInTheDocument();
    expect(screen.getByText("17 Dec, W. Kamau")).toBeInTheDocument();
    expect(screen.getAllByText("4,000.00").length).toBeGreaterThan(0);
    expect(screen.getByText("TEST12345X")).toBeInTheDocument();
    expect(screen.getByText("Paid at the shop")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "SO-000006" })).toHaveAttribute("href", `/orders/${ORDER_A}`);
    // What stayed on the account comes from the API, not from taking the rows from the amount.
    expect(screen.getByText("500.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Customer statement" })).toHaveAttribute(
      "href",
      `/balances/customers/${CUSTOMER}`,
    );
    expect(screen.getByRole("link", { name: "Record payment" })).toHaveAttribute(
      "href",
      `/payments/new?customer=${CUSTOMER}`,
    );
  });

  it("gives a role that may only look the whole document and no way to decide, and asks for nothing else", async () => {
    const api = mockApi(read);
    open(`/payments/${PAYMENT}`, VIEW_ALL);

    await screen.findByRole("heading", { name: "Payment RC-000088" });
    expect(screen.queryByRole("button", { name: "Confirm payment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject payment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Customer statement" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Record payment" })).not.toBeInTheDocument();
    // Without the order list's permission an invoice is a number, not a link.
    expect(screen.queryByRole("link", { name: "SO-000006" })).not.toBeInTheDocument();
    expect(api.calls.map((call) => call.url.pathname)).toEqual([`/api/v1/payments/${PAYMENT}`]);
  });

  it("confirms with one dialog, sends no note when none was typed, and the stamp lands", async () => {
    let current = payment;
    const api = mockApi({
      [`GET /api/v1/payments/${PAYMENT}`]: () => current,
      [`POST /api/v1/payments/${PAYMENT}/confirm`]: () => {
        current = {
          ...payment,
          status: "confirmed",
          reviewed_at: "2026-12-18T07:00:00Z",
          reviewed_by_id: "x",
          reviewed_by: { id: "x", full_name: "Achieng Otieno" },
        };
        return current;
      },
    });
    open(`/payments/${PAYMENT}`, ACCOUNTS);

    await userEvent.click(await screen.findByRole("button", { name: "Confirm payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm this payment" });
    expect(within(dialog).getByText(/RC-000088, Baraka Supermarket Buruburu/)).toBeInTheDocument();
    // Enter confirms: the button that confirms has the focus.
    expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm payment" }));

    expect(await screen.findByText("18 Dec, A. Otieno")).toBeInTheDocument();
    expect(api.to(`POST /api/v1/payments/${PAYMENT}/confirm`)[0]?.body).toEqual({});
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Confirm payment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject payment" })).not.toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
  });

  it("rejects only with a reason, shows the API's words beside it, and keeps the dialog and the text", async () => {
    let current = payment;
    const api = mockApi({
      [`GET /api/v1/payments/${PAYMENT}`]: () => current,
      [`POST /api/v1/payments/${PAYMENT}/reject`]: (call) => {
        const note = (call.body as { note: string }).note;
        if (note.length < 3)
          return refusal(422, "invalid_request", "Use at least 3 characters.", [
            { field: "note", message: "Use at least 3 characters." },
          ]);
        current = {
          ...payment,
          status: "rejected",
          review_note: note,
          reviewed_at: "2026-12-18T07:00:00Z",
          reviewed_by_id: "x",
          reviewed_by: { id: "x", full_name: "Achieng Otieno" },
          unallocated: "0.00",
        };
        return current;
      },
    });
    open(`/payments/${PAYMENT}`, ACCOUNTS);

    await userEvent.click(await screen.findByRole("button", { name: "Reject payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject this payment" });
    const reason = within(dialog).getByLabelText("Reason");
    await userEvent.type(reason, "no");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reject payment" }));

    await waitFor(() => expect(reason).toHaveAccessibleDescription(/Use at least 3 characters\./));
    expect(reason).toHaveValue("no");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.clear(reason);
    await userEvent.type(reason, "M-Pesa code not found on the statement.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reject payment" }));

    expect(await screen.findByText("Rejected")).toBeInTheDocument();
    expect(api.to(`POST /api/v1/payments/${PAYMENT}/reject`)[1]?.body).toEqual({
      note: "M-Pesa code not found on the statement.",
    });
    expect(await screen.findByText("M-Pesa code not found on the statement.")).toBeInTheDocument();
    expect(screen.getByText(/so these amounts no longer count against the invoices/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject payment" })).not.toBeInTheDocument();
  });

  it.each([
    ["/orders?x=1", "/payments"],
    ["/paymentsfoo", "/payments"],
    ["/payments", "/payments"],
    ["/payments?status=pending&page=2", "/payments?status=pending&page=2"],
  ])("leads back to %s as %s", async (from, back) => {
    mockApi(read);
    // Arrived from another address, as a link that carries `from` brings it.
    renderPage(<PaymentsRoutes />, {
      path: `/payments/${PAYMENT}`,
      route: "/payments/*",
      permissions: ACCOUNTS,
      state: { from },
    });
    await screen.findByRole("heading", { name: "Payment RC-000088" });
    expect(screen.getByRole("link", { name: "Payments" })).toHaveAttribute("href", back);
  });

  it("names the customer as a link only for a role that may see customers", async () => {
    mockApi(read);
    const first = open(`/payments/${PAYMENT}`, ACCOUNTS);
    expect(await screen.findByRole("link", { name: ref.name })).toHaveAttribute(
      "href",
      `/customers/${CUSTOMER}`,
    );
    first.unmount();

    open(`/payments/${PAYMENT}`, ["payments.view"]);
    await screen.findByRole("heading", { name: "Payment RC-000088" });
    expect(screen.getByText(ref.name)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: ref.name })).not.toBeInTheDocument();
  });

  it("says that the amounts no longer count only on a rejected payment that has some set against invoices", async () => {
    const rejected = {
      ...payment,
      status: "rejected" as const,
      review_note: "Not on the statement.",
      reviewed_at: "2026-12-18T07:00:00Z",
      reviewed_by_id: "x",
      reviewed_by: { id: "x", full_name: "Njeri Mwangi" },
      unallocated: "0.00",
    };
    mockApi({ [`GET /api/v1/payments/${PAYMENT}`]: () => rejected });
    const first = open(`/payments/${PAYMENT}`, VIEW);
    expect(
      await screen.findByText(/so these amounts no longer count against the invoices/),
    ).toBeInTheDocument();
    first.unmount();

    mockApi({ [`GET /api/v1/payments/${PAYMENT}`]: () => ({ ...rejected, allocations: [] }) });
    open(`/payments/${PAYMENT}`, VIEW);
    expect(await screen.findByText("Nothing was set against an invoice.")).toBeInTheDocument();
    expect(screen.queryByText(/no longer count/)).not.toBeInTheDocument();
  });

  it.each([
    ["confirm", "Confirm payment"],
    ["reject", "Reject payment"],
  ] as const)(
    "says in the dialog that someone else decided first, and offers only Close, not the %s form",
    async (kind, opening) => {
      let current = payment;
      mockApi({
        [`GET /api/v1/payments/${PAYMENT}`]: () => current,
        [`POST /api/v1/payments/${PAYMENT}/${kind}`]: () => {
          current = {
            ...payment,
            status: kind === "confirm" ? "rejected" : "confirmed",
            review_note: "Decided.",
            reviewed_at: "2026-12-18T07:00:00Z",
            reviewed_by: { id: "x", full_name: "Njeri Mwangi" },
            reviewed_by_id: "x",
          };
          return refusal(422, "wrong_status", "Payment RC-000088 is already decided.");
        },
      });
      open(`/payments/${PAYMENT}`, ACCOUNTS);

      await userEvent.click(await screen.findByRole("button", { name: opening }));
      const dialog = await screen.findByRole("dialog");
      if (kind === "reject") await userEvent.type(within(dialog).getByLabelText("Reason"), "Not found");
      await userEvent.click(within(dialog).getByRole("button", { name: opening }));

      expect(await within(dialog).findByText("Payment RC-000088 is already decided.")).toBeInTheDocument();
      expect(
        within(dialog)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Close"]);
      expect(within(dialog).queryByLabelText(/Reason|Note/)).not.toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.queryByRole("button", { name: opening })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Reject payment" })).not.toBeInTheDocument();
    },
  );

  it("keeps the dialog open with its form and both buttons when the API refuses and the payment still waits", async () => {
    mockApi({
      ...read,
      [`POST /api/v1/payments/${PAYMENT}/confirm`]: () =>
        refusal(409, "conflict", "Accounts cannot confirm this payment yet."),
    });
    open(`/payments/${PAYMENT}`, ACCOUNTS);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm payment" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm payment" }));

    expect(await within(dialog).findByText("Accounts cannot confirm this payment yet.")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: /^Note/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Confirm payment" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("sends nothing when the dialog is cancelled", async () => {
    const api = mockApi(read);
    open(`/payments/${PAYMENT}`, ACCOUNTS);
    await userEvent.click(await screen.findByRole("button", { name: "Reject payment" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("says not found for a payment the API does not give, with the way back to the list as it was left", async () => {
    mockApi({
      [`GET /api/v1/payments/${PAYMENT}`]: () => refusal(404, "not_found", "Payment not found."),
    });
    renderPage(<PaymentsRoutes />, {
      path: `/payments/${PAYMENT}`,
      route: "/payments/*",
      permissions: VIEW,
    });
    expect(await screen.findByRole("heading", { name: "Payment not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to payments" })).toHaveAttribute("href", "/payments");
  });

  it("says that nothing was set against an invoice, and shows only the API's figure for what stayed on the account", async () => {
    mockApi({
      [`GET /api/v1/payments/${PAYMENT}`]: () => ({ ...payment, allocations: [], unallocated: "4000.00" }),
    });
    open(`/payments/${PAYMENT}`, VIEW);
    expect(await screen.findByText("Nothing was set against an invoice.")).toBeInTheDocument();
    // Not a claim of the page's own: the figure is the API's.
    expect(screen.queryByText(/The whole amount is on/)).not.toBeInTheDocument();
    const line = screen.getByText(/paid ahead \(KSh\)/).closest("p");
    expect(line).toHaveTextContent("4,000.00");
  });

  it("shows the API's 0.00 for a rejected payment, not what the rows would leave", async () => {
    mockApi({
      [`GET /api/v1/payments/${PAYMENT}`]: () => ({
        ...payment,
        status: "rejected",
        review_note: "Not on the statement.",
        reviewed_at: "2026-12-18T07:00:00Z",
        reviewed_by: { id: "x", full_name: "Njeri Mwangi" },
        reviewed_by_id: "x",
        unallocated: "0.00",
      }),
    });
    open(`/payments/${PAYMENT}`, VIEW);
    const line = (await screen.findByText(/paid ahead \(KSh\)/)).closest("p");
    expect(line).toHaveTextContent("0.00");
    expect(line).not.toHaveTextContent("500.00");
  });

  it("keeps a payment on screen when a later refresh of it fails", async () => {
    let fail = false;
    mockApi({
      [`GET /api/v1/payments/${PAYMENT}`]: () =>
        fail ? refusal(500, "server_error", "The server had a problem.") : payment,
      [`POST /api/v1/payments/${PAYMENT}/confirm`]: () => {
        fail = true;
        return { ...payment, status: "confirmed" };
      },
    });
    open(`/payments/${PAYMENT}`, ACCOUNTS);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm payment" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirm payment" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("The server had a problem.")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Payment RC-000088" })).toBeInTheDocument();
  });

  it("sends a rejection's reason trimmed, so spaces alone are not a reason, and stops the reason at 500 characters", async () => {
    const api = mockApi({
      ...read,
      [`POST /api/v1/payments/${PAYMENT}/reject`]: () =>
        refusal(422, "invalid_request", "Use at least 3 characters.", [
          { field: "note", message: "Use at least 3 characters." },
        ]),
    });
    open(`/payments/${PAYMENT}`, ACCOUNTS);
    await userEvent.click(await screen.findByRole("button", { name: "Reject payment" }));
    const dialog = await screen.findByRole("dialog");
    const reason = within(dialog).getByLabelText("Reason");
    expect(reason).toHaveAttribute("maxlength", "500");
    await userEvent.type(reason, "   ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reject payment" }));
    await waitFor(() => expect(api.to(`POST /api/v1/payments/${PAYMENT}/reject`)).toHaveLength(1));
    expect(api.to(`POST /api/v1/payments/${PAYMENT}/reject`)[0]?.body).toEqual({ note: "" });
  });

  it("does not close the dialog while the decision is on its way", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockApi({
      ...read,
      [`POST /api/v1/payments/${PAYMENT}/confirm`]: async () => {
        await held;
        return { ...payment, status: "confirmed" };
      },
    });
    open(`/payments/${PAYMENT}`, ACCOUNTS);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm payment" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm payment" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("is not shown, and asks the API for nothing, to a role that may not see payments", async () => {
    const api = mockApi({});
    open(`/payments/${PAYMENT}`, []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});
