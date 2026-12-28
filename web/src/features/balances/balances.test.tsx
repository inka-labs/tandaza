import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type {
  BalancePage,
  CustomerBalanceRead,
  InvoicePage,
  OpenInvoiceRead,
  Statement,
  StatementLineRead,
} from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import BalancesRoutes from "./routes";

const VIEW = ["balances.view"];

const ROUTE = "22222222-2222-4222-8222-222222222222";
const KANGEMI = "11111111-1111-4111-8111-111111111111";
const customer = {
  id: KANGEMI,
  code: "C0008",
  name: "Imani Wholesalers Kangemi",
  channel: "wholesale",
} as const;

const owing: CustomerBalanceRead = {
  customer_id: KANGEMI,
  code: "C0008",
  name: "Imani Wholesalers Kangemi",
  balance: "25025.56",
  standing: "owes",
  oldest_unpaid_at: "2026-12-12T08:11:00+03:00",
  overdue: "4486.60",
  route: { id: ROUTE, name: "Kangemi" },
};

// No minus sign, yet paid ahead: a page that read the sign would call this customer an owing one.
const ahead: CustomerBalanceRead = {
  ...owing,
  customer_id: "77777777-7777-4777-8777-777777777777",
  code: "C0009",
  name: "Wema Traders Kasarani",
  balance: "310.00",
  standing: "paid_ahead",
  overdue: "0.00",
};

// What the API says the overdue limit is: not the 30 a page might be tempted to write.
const AFTER = 45;

const balancePage = (
  items: CustomerBalanceRead[],
  total = items.length,
  totals: BalancePage["totals"] = { balance: "987654.32", overdue: "1234.50", customers: total },
): BalancePage => ({
  items,
  total,
  limit: 25,
  offset: 0,
  // Totals the page must show as sent, though they are not the sum of the rows.
  totals,
  overdue_after_days: AFTER,
});

const invoice: OpenInvoiceRead = {
  order_id: "33333333-3333-4333-8333-333333333333",
  number: "SO-000006",
  customer,
  customer_id: KANGEMI,
  customer_name: "Imani Wholesalers Kangemi",
  ordered_at: "2026-12-12T08:11:00+03:00",
  total: "8972.60",
  paid: "4486.00",
  // Not total minus paid: the page must show what the API said.
  outstanding: "4486.61",
  overdue: true,
};

const invoicePage = (
  items: OpenInvoiceRead[],
  totals: InvoicePage["totals"] = { invoices: items.length, outstanding: "777.77" },
): InvoicePage => ({
  items,
  total: items.length,
  limit: 25,
  offset: 0,
  totals,
  overdue_after_days: AFTER,
});

const line = (over: Partial<StatementLineRead>): StatementLineRead => ({
  id: "a",
  amount: "100.00",
  balance: "100.00",
  entry_type: "invoice",
  occurred_at: "2026-12-12T08:11:00+03:00",
  reference_id: "44444444-4444-4444-8444-444444444444",
  reference_number: "SO-000006",
  reference_type: "order",
  ...over,
});

const statementOf = (
  items: StatementLineRead[],
  balance = "25025.56",
  standing: Statement["standing"] = "owes",
): Statement => ({
  customer,
  balance,
  standing,
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

function open(path: string, permissions: string[]) {
  return renderPage(<BalancesRoutes />, { path, route: "/balances/*", permissions });
}

const params = (call: { url: URL } | undefined) => Object.fromEntries(call?.url.searchParams ?? []);

describe("customer balances", () => {
  const routes = {
    "GET /api/v1/geography/routes": () => ({ items: [{ id: ROUTE, name: "Kangemi" }], total: 1 }),
  };

  it("asks only for who owes, and shows the figures the API sent, totals included", async () => {
    const api = mockApi({ "GET /api/v1/balances": () => balancePage([owing]) });
    open("/balances", VIEW);

    const row = (await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" })).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("25,025.56")).toBeInTheDocument();
    expect(within(row).getByText("Kangemi")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Imani Wholesalers Kangemi" })).toHaveAttribute(
      "href",
      `/balances/customers/${KANGEMI}`,
    );
    expect(screen.getByText("987,654.32")).toBeInTheDocument();
    expect(screen.getByText("1,234.50")).toBeInTheDocument();
    // Nothing is said about owing_only: the API's own default leaves out those who owe nothing.
    expect(params(api.to("GET /api/v1/balances")[0])).toEqual({ limit: "25", offset: "0" });
  });

  it("sends what the address says, and an id only when it is one", async () => {
    const api = mockApi({ ...routes, "GET /api/v1/balances": () => balancePage([owing]) });
    open(`/balances?q=kangemi&route=${ROUTE}&all=1&page=2`, [...VIEW, "geography.view"]);
    await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    expect(params(api.to("GET /api/v1/balances")[0])).toEqual({
      q: "kangemi",
      route_id: ROUTE,
      owing_only: "false",
      limit: "25",
      offset: "25",
    });
  });

  it("sends no value the address should not hold, and counts none of them as a filter", async () => {
    const api = mockApi({ ...routes, "GET /api/v1/balances": () => balancePage([owing]) });
    open("/balances?route=abc&all=yes&overdue=2", [...VIEW, "geography.view"]);
    await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    expect(params(api.to("GET /api/v1/balances")[0])).toEqual({ limit: "25", offset: "0" });
    expect(screen.getByLabelText("Route")).toHaveValue("");
    expect(screen.getByLabelText("Overdue only")).not.toBeChecked();
    expect(screen.getByLabelText("Include customers who owe nothing or have paid ahead")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("shows no sums when the API sent none, because there is no customer to add up", async () => {
    mockApi({ "GET /api/v1/balances": () => balancePage([], 0, null) });
    open("/balances", VIEW);
    await screen.findByText("Nobody owes anything");
    expect(screen.queryByText("Customers")).not.toBeInTheDocument();
    expect(screen.queryByRole("definition")).not.toBeInTheDocument();
  });

  it("shows the sums whenever the API sent them, whatever their count says", async () => {
    mockApi({
      "GET /api/v1/balances": () =>
        balancePage([owing], 1, { balance: "0.00", overdue: "0.00", customers: 0 }),
    });
    open("/balances", VIEW);
    await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    expect(screen.getByText("Customers")).toBeInTheDocument();
  });

  it("agrees with the front page's overdue count: overdue only, and everyone is considered", async () => {
    const api = mockApi({ "GET /api/v1/balances": () => balancePage([owing]) });
    open("/balances?overdue=1&route=half-a-link", VIEW);
    await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    expect(params(api.to("GET /api/v1/balances")[0])).toEqual({
      owing_only: "false",
      overdue_only: "true",
      limit: "25",
      offset: "0",
    });
  });

  it("says in words how each customer stands from the API's standing, and explains no sign", async () => {
    mockApi({ "GET /api/v1/balances": () => balancePage([owing, ahead]) });
    open("/balances?all=1", VIEW);
    const row = (await screen.findByRole("link", { name: "Wema Traders Kasarani" })).closest("tr");
    const other = screen.getByRole("link", { name: "Imani Wholesalers Kangemi" }).closest("tr");
    if (!row || !other) throw new Error("no rows");
    // A narrow screen repeats the word under the balance, so it may be in the markup twice.
    expect(within(row).getAllByText("Paid ahead").length).toBeGreaterThan(0);
    expect(within(row).queryByText("Owes")).not.toBeInTheDocument();
    expect(within(other).getAllByText("Owes").length).toBeGreaterThan(0);
    expect(screen.queryByText(/negative balance/i)).not.toBeInTheDocument();
  });

  it("uses the shared totals block, names no customer by a title, and limits the search to 100 characters", async () => {
    mockApi({ "GET /api/v1/balances": () => balancePage([owing]) });
    open("/balances", VIEW);
    const link = await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    expect(link).not.toHaveAttribute("title");
    // The one look for a link, not a class of the area's own.
    expect(link).toHaveClass("decoration-carbon-soft", "aria-[current]:font-bold");
    const sums = screen.getByText("Customers").closest("dl");
    expect(sums).toHaveClass("gap-x-10");
    expect(screen.getByRole("searchbox", { name: "Search customers" })).toHaveAttribute("maxlength", "100");
  });

  it("puts a ticked box in the address and goes back to the first page", async () => {
    mockApi({ "GET /api/v1/balances": () => balancePage([owing]) });
    const { router } = open("/balances?page=3", VIEW);
    await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    await userEvent.click(screen.getByLabelText("Include customers who owe nothing or have paid ahead"));
    expect(router.state.location.search).toBe("?all=1");
  });

  it("offers the route filter only to a role that may see routes", async () => {
    const api = mockApi({ ...routes, "GET /api/v1/balances": () => balancePage([owing]) });
    const first = open("/balances", VIEW);
    await screen.findByRole("link", { name: "Imani Wholesalers Kangemi" });
    expect(screen.queryByLabelText("Route")).not.toBeInTheDocument();
    expect(api.to("GET /api/v1/geography/routes")).toHaveLength(0);
    first.unmount();

    open("/balances", [...VIEW, "geography.view"]);
    expect(await screen.findByLabelText("Route")).toBeInTheDocument();
  });

  it("says nobody owes anything, or that none match", async () => {
    mockApi({ "GET /api/v1/balances": () => balancePage([]) });
    const first = open("/balances", VIEW);
    expect(await screen.findByText("Nobody owes anything")).toBeInTheDocument();
    first.unmount();
    open("/balances?q=zzz", VIEW);
    expect(await screen.findByText("No customers match")).toBeInTheDocument();
  });

  it("says what the API said when it fails, and offers another try", async () => {
    mockApi({ "GET /api/v1/balances": () => refusal(500, "server_error", "The server could not answer.") });
    open("/balances", VIEW);
    expect(await screen.findByText("The server could not answer.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, to a role without balances.view", async () => {
    const api = mockApi({});
    open("/balances", ["customers.view"]);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("unpaid invoices", () => {
  const find = {
    "GET /api/v1/customers": () => ({
      items: [{ id: KANGEMI, code: "C0008", name: "Imani Wholesalers Kangemi" }],
      total: 1,
      limit: 20,
      offset: 0,
    }),
    [`GET /api/v1/customers/${KANGEMI}`]: () => ({ ...customer, is_active: true }),
  };

  it("shows each figure as the API sent it, and links only what the role may open", async () => {
    const api = mockApi({ "GET /api/v1/balances/invoices": () => invoicePage([invoice]) });
    open("/balances/invoices", VIEW);

    const row = (await screen.findByText("SO-000006")).closest("tr");
    if (!row) throw new Error("no row");
    // Outstanding is the API's figure; the page does not subtract.
    expect(within(row).getByText("4,486.61")).toBeInTheDocument();
    expect(within(row).getByText("4,486.00")).toBeInTheDocument();
    expect(within(row).getAllByText(`Over ${AFTER} days`).length).toBeGreaterThan(0);
    expect(screen.getByText("777.77")).toBeInTheDocument();
    // Without orders.view_all the order's page would answer 404, so the number is not a link.
    expect(within(row).queryByRole("link", { name: "SO-000006" })).not.toBeInTheDocument();
    expect(within(row).getAllByRole("link", { name: "Imani Wholesalers Kangemi" })[0]).toBeInTheDocument();
    expect(params(api.to("GET /api/v1/balances/invoices")[0])).toEqual({ limit: "25", offset: "0" });
  });

  it("marks only an overdue invoice, in words, and names the column and the filter alike", async () => {
    const current: OpenInvoiceRead = {
      ...invoice,
      order_id: "66666666-6666-4666-8666-666666666666",
      number: "SO-000007",
      overdue: false,
    };
    mockApi({ "GET /api/v1/balances/invoices": () => invoicePage([invoice, current]) });
    open("/balances/invoices", VIEW);
    const late = (await screen.findByText("SO-000006")).closest("tr");
    const fresh = screen.getByText("SO-000007").closest("tr");
    if (!late || !fresh) throw new Error("no rows");
    expect(within(late).getAllByText(`Over ${AFTER} days`).length).toBeGreaterThan(0);
    expect(within(fresh).queryByText(`Over ${AFTER} days`)).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Overdue" })).toBeInTheDocument();
    expect(screen.getByLabelText("Overdue only")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search invoices" })).toHaveAttribute("maxlength", "100");
  });

  it("links the number to the order for a role that may see every order", async () => {
    mockApi({ "GET /api/v1/balances/invoices": () => invoicePage([invoice]) });
    open("/balances/invoices", [...VIEW, "orders.view_all"]);
    const link = await screen.findByRole("link", { name: "SO-000006" });
    expect(link).toHaveAttribute("href", `/orders/${invoice.order_id}`);
    expect(link.querySelector(".text-serial")).not.toBeNull();
  });

  it("shows no stand-in name for the chosen customer while it is read, and then the name", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockApi({
      ...find,
      [`GET /api/v1/customers/${KANGEMI}`]: async () => {
        await held;
        return { ...customer, is_active: true };
      },
      "GET /api/v1/balances/invoices": () => invoicePage([invoice]),
    });
    open(`/balances/invoices?customer=${KANGEMI}`, [...VIEW, "customers.view"]);
    await screen.findByText("SO-000006");
    expect(screen.getByLabelText("Customer")).not.toHaveTextContent("One customer");
    release();
    await waitFor(() =>
      expect(screen.getByLabelText("Customer")).toHaveTextContent("Imani Wholesalers Kangemi"),
    );
  });

  it("says what to choose on the customer filter", async () => {
    mockApi({ ...find, "GET /api/v1/balances/invoices": () => invoicePage([invoice]) });
    open("/balances/invoices", [...VIEW, "customers.view"]);
    expect(await screen.findByLabelText("Customer")).toHaveTextContent("Choose a customer");
  });

  it("sends no value the address should not hold, and counts none of them as a filter", async () => {
    const api = mockApi({
      ...find,
      ...{ "GET /api/v1/geography/routes": () => ({ items: [], total: 0 }) },
      "GET /api/v1/balances/invoices": () => invoicePage([invoice]),
    });
    open("/balances/invoices?customer=zzz&route=abc&overdue=2", [
      ...VIEW,
      "customers.view",
      "geography.view",
    ]);
    await screen.findByText("SO-000006");
    expect(params(api.to("GET /api/v1/balances/invoices")[0])).toEqual({ limit: "25", offset: "0" });
    expect(api.to(`GET /api/v1/customers/${KANGEMI}`)).toHaveLength(0);
    expect(screen.getByLabelText("Customer")).toHaveTextContent("Choose a customer");
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("shows no sums when the API sent none, because there is no invoice to add up", async () => {
    mockApi({ "GET /api/v1/balances/invoices": () => invoicePage([], null) });
    open("/balances/invoices", VIEW);
    await screen.findByText("No unpaid invoices");
    expect(screen.queryByText("Invoices")).not.toBeInTheDocument();
    expect(screen.queryByRole("definition")).not.toBeInTheDocument();
  });

  it("shows the invoices' sums whenever the API sent them, whatever their count says", async () => {
    mockApi({
      "GET /api/v1/balances/invoices": () => invoicePage([invoice], { invoices: 0, outstanding: "0.00" }),
    });
    open("/balances/invoices", VIEW);
    await screen.findAllByText(invoice.number);
    expect(screen.getByText("Invoices")).toBeInTheDocument();
  });

  it("asks for one customer, the search, the route and overdue only, as the address says", async () => {
    const api = mockApi({ ...find, "GET /api/v1/balances/invoices": () => invoicePage([invoice]) });
    open(`/balances/invoices?customer=${KANGEMI}&q=SO-6&overdue=1`, [...VIEW, "customers.view"]);
    // The picker names the customer from the address.
    await waitFor(() =>
      expect(screen.getByLabelText("Customer")).toHaveTextContent("Imani Wholesalers Kangemi"),
    );
    expect(params(api.to("GET /api/v1/balances/invoices")[0])).toEqual({
      q: "SO-6",
      customer_id: KANGEMI,
      overdue_only: "true",
      limit: "25",
      offset: "0",
    });
  });

  it("offers the customer picker only to a role that may see customers", async () => {
    const api = mockApi({ ...find, "GET /api/v1/balances/invoices": () => invoicePage([invoice]) });
    const first = open(`/balances/invoices?customer=${KANGEMI}`, VIEW);
    await screen.findByText("SO-000006");
    expect(screen.queryByLabelText("Customer")).not.toBeInTheDocument();
    expect(api.to(`GET /api/v1/customers/${KANGEMI}`)).toHaveLength(0);
    first.unmount();
    open("/balances/invoices", [...VIEW, "customers.view"]);
    expect(await screen.findByLabelText("Customer")).toBeInTheDocument();
  });

  it("says nothing is unpaid for the customer chosen, with a way to see everyone", async () => {
    mockApi({ ...find, "GET /api/v1/balances/invoices": () => invoicePage([]) });
    const { router } = open(`/balances/invoices?customer=${KANGEMI}`, VIEW);
    expect(await screen.findByText("Nothing unpaid for this customer")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all customers" }));
    expect(router.state.location.search).toBe("");
  });

  it("does not call a search with no hits for a chosen customer 'nothing unpaid'", async () => {
    mockApi({ ...find, "GET /api/v1/balances/invoices": () => invoicePage([]) });
    const first = open(`/balances/invoices?customer=${KANGEMI}&q=zzz`, VIEW);
    expect(await screen.findByText("No invoices match")).toBeInTheDocument();
    expect(screen.queryByText("Nothing unpaid for this customer")).not.toBeInTheDocument();
    first.unmount();
    open(`/balances/invoices?customer=${KANGEMI}&overdue=1`, VIEW);
    expect(await screen.findByText("No invoices match")).toBeInTheDocument();
  });

  it("says there are none, or that none match", async () => {
    mockApi({ "GET /api/v1/balances/invoices": () => invoicePage([]) });
    const first = open("/balances/invoices", VIEW);
    expect(await screen.findByText("No unpaid invoices")).toBeInTheDocument();
    first.unmount();
    open("/balances/invoices?q=zzz", VIEW);
    expect(await screen.findByText("No invoices match")).toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, to a role without balances.view", async () => {
    const api = mockApi({});
    open("/balances/invoices", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("a customer's statement", () => {
  const url = `/api/v1/balances/customers/${KANGEMI}/statement`;
  const payment = line({
    id: "b",
    entry_type: "payment",
    amount: "-4486.00",
    balance: "4486.60",
    reference_number: "RC-000006",
    reference_type: "payment",
    reference_id: "55555555-5555-4555-8555-555555555555",
  });

  it("asks for the newest lines first and takes the customer and the balance from the answer", async () => {
    const api = mockApi({ [`GET ${url}`]: () => statementOf([payment, line({})]) });
    open(`/balances/customers/${KANGEMI}`, VIEW);

    expect(await screen.findByRole("heading", { name: "Imani Wholesalers Kangemi" })).toBeInTheDocument();
    expect(params(api.to(`GET ${url}`)[0])).toEqual({ newest_first: "true", limit: "50", offset: "0" });
    // The only calls are the statement's: the balance is not looked up elsewhere.
    expect(api.calls).toHaveLength(1);
    expect(screen.getByText("Balance now (KSh)").nextElementSibling).toHaveTextContent("25,025.56");
    expect(screen.getByRole("link", { name: "Unpaid invoices" })).toHaveAttribute(
      "href",
      `/balances/invoices?customer=${KANGEMI}`,
    );
    // Payments arrive negative and keep their sign; each line carries the API's own running balance.
    expect(screen.getByText("-4,486.00".replace("-", "\u2212"))).toBeInTheDocument();
    expect(screen.getByText("4,486.60")).toBeInTheDocument();
    expect(screen.getByText("Owes")).toBeInTheDocument();
    expect(screen.queryByText(/Above zero/)).not.toBeInTheDocument();
  });

  it("tints the accounts desk's lines pink and leaves invoices white", async () => {
    mockApi({
      [`GET ${url}`]: () =>
        statementOf([
          line({
            id: "c",
            entry_type: "payment_reversal",
            amount: "4486.00",
            reference_number: "RC-000006",
            reference_type: "payment",
          }),
          payment,
          line({}),
        ]),
    });
    open(`/balances/customers/${KANGEMI}`, VIEW);
    await screen.findAllByText("Payment rejected, put back");
    const rowOf = (name: string) => screen.getAllByText(name)[0]?.closest("tr");
    expect(rowOf("Payment rejected, put back")?.className).toContain("bg-copy-pink");
    expect(rowOf("Payment")?.className).toContain("bg-copy-pink");
    expect(rowOf("Invoice")?.className).not.toContain("bg-copy-pink");
  });

  it("links each document only to a page the role may open", async () => {
    mockApi({ [`GET ${url}`]: () => statementOf([payment, line({})]) });
    const first = open(`/balances/customers/${KANGEMI}`, VIEW);
    await screen.findByText("RC-000006");
    expect(screen.queryByRole("link", { name: "RC-000006" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "SO-000006" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Customer details" })).not.toBeInTheDocument();
    first.unmount();

    open(`/balances/customers/${KANGEMI}`, [
      ...VIEW,
      "orders.view_all",
      "payments.view_all",
      "customers.view",
    ]);
    expect(await screen.findByRole("link", { name: "RC-000006" })).toHaveAttribute(
      "href",
      "/payments/55555555-5555-4555-8555-555555555555",
    );
    expect(screen.getByRole("link", { name: "SO-000006" })).toHaveAttribute(
      "href",
      "/orders/44444444-4444-4444-8444-444444444444",
    );
    expect(screen.getByRole("link", { name: "Customer details" })).toHaveAttribute(
      "href",
      `/customers/${KANGEMI}`,
    );
  });

  it.each([
    ["120.00", "paid_ahead", "Paid ahead"],
    ["-30.00", "owes", "Owes"],
    ["7.00", "nothing_owed", "Nothing owed"],
  ] as const)(
    "says %s as %s in the API's words, whatever the sign of the figure",
    async (balance, standing, words) => {
      mockApi({ [`GET ${url}`]: () => statementOf([payment], balance, standing) });
      open(`/balances/customers/${KANGEMI}`, VIEW);
      expect(await screen.findByText(words)).toBeInTheDocument();
      for (const other of ["Paid ahead", "Owes", "Nothing owed"]) {
        if (other !== words) expect(screen.queryByText(other)).not.toBeInTheDocument();
      }
    },
  );

  it("keeps the entry's name on a phone, under the number, beside the tint", async () => {
    mockApi({ [`GET ${url}`]: () => statementOf([payment]) });
    open(`/balances/customers/${KANGEMI}`, VIEW);
    await screen.findByText("RC-000006");
    // Once as a column and once folded under the document number, only one showing at any width.
    expect(screen.getAllByText("Payment")).toHaveLength(2);
  });

  it("says there is nothing yet for a customer with no lines", async () => {
    mockApi({ [`GET ${url}`]: () => statementOf([], "0.00") });
    open(`/balances/customers/${KANGEMI}`, VIEW);
    expect(await screen.findByText("No invoices or payments yet")).toBeInTheDocument();
  });

  it("says not found for a customer the API does not know, with the way back", async () => {
    mockApi({ [`GET ${url}`]: () => refusal(404, "not_found", "Customer not found.") });
    open(`/balances/customers/${KANGEMI}`, VIEW);
    expect(await screen.findByRole("heading", { name: "Customer not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to customer balances" })).toHaveAttribute(
      "href",
      "/balances",
    );
  });

  it("shows the API's sentence, without a retry, when the role has lost the permission", async () => {
    mockApi({
      [`GET ${url}`]: () => refusal(403, "forbidden", "Your role does not allow this (balances.view)."),
    });
    open(`/balances/customers/${KANGEMI}`, VIEW);
    expect(await screen.findByText("Your role does not allow this (balances.view).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("says what the API said when the statement cannot be had, and offers another try", async () => {
    mockApi({ [`GET ${url}`]: () => refusal(500, "server_error", "The server could not answer.") });
    open(`/balances/customers/${KANGEMI}`, VIEW);
    expect(await screen.findByText("The server could not answer.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, to a role without balances.view", async () => {
    const api = mockApi({});
    open(`/balances/customers/${KANGEMI}`, []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});
