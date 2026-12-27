import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { OrderQuote, OrderRead, OrderSummary } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import OrdersRoutes from "./routes";

const ME = "00000000-0000-4000-8000-0000000000a1";
const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const VAN = "22222222-2222-4222-8222-222222222222";
const PACK = "33333333-3333-4333-8333-333333333333";
const PRODUCT = "44444444-4444-4444-8444-444444444444";
const ORDER = "55555555-5555-4555-8555-555555555555";

const VIEW = ["orders.view"];
const LOOK = ["orders.view", "orders.view_all", "customers.view", "inventory.view"];
const SELL = [...LOOK, "orders.create", "catalog.view", "payments.create", "balances.view"];

const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 25, offset: 0 });
const refs = {
  customer: { id: CUSTOMER, code: "C0015", name: "Baraka Supermarket", channel: "general_trade" },
  warehouse: { id: VAN, code: "VAN2", name: "Van 2", kind: "van" },
  rep: { id: ME, full_name: "Achieng Otieno" },
  price_list: { id: "p1", name: "Standard", currency: "KES" },
};
const summary = {
  id: ORDER,
  number: "SO-000127",
  status: "confirmed",
  customer_id: CUSTOMER,
  warehouse_id: VAN,
  rep_id: ME,
  price_list_id: "p1",
  ordered_at: "2026-12-25T10:00:00+03:00",
  confirmed_at: "2026-12-25T10:05:00+03:00",
  cancelled_at: null,
  cancelled_by: null,
  confirmed_by: refs.rep,
  created_by: refs.rep,
  note: null,
  subtotal: "525.00",
  tax_total: "84.00",
  total: "609.00",
  paid: "100.00",
  outstanding: "509.00",
  settled: false,
  ...refs,
} as unknown as OrderSummary;
const totals = {
  orders: 7,
  subtotal: "1.00",
  tax_total: "0.00",
  total: "7000.00",
  paid: "2.00",
  outstanding: "3.00",
};
const list = (items: OrderSummary[] = [summary], sums: typeof totals | null = totals) => ({
  ...page(items),
  totals: sums,
});
const read = (over: Partial<OrderRead> = {}) =>
  ({
    ...summary,
    lines: [
      {
        id: "l1",
        product_id: PRODUCT,
        product_name: "Coast Drinking Chocolate 200g",
        product_unit_id: PACK,
        unit_name: "Packet",
        quantity: "3",
        base_quantity: "3",
        unit_price: "175.00",
        tax_rate: "16.00",
        subtotal: "525.00",
        tax: "84.00",
        total: "609.00",
      },
    ],
    ...over,
  }) as OrderRead;

const open = (path: string, permissions: string[]) =>
  renderPage(<OrdersRoutes />, { path, route: "/orders/*", permissions });

describe("the list of orders", () => {
  it("asks the API for what the address says, and shows the rows and the server's totals", async () => {
    const api = mockApi({
      // A list of drafts holds no confirmed order, so the API's totals are null.
      "GET /api/v1/orders": () => list([summary], null),
      "GET /api/v1/inventory/warehouses": () => page([]),
      "GET /api/v1/people": () => page([]),
      [`GET /api/v1/customers/${CUSTOMER}`]: () => ({
        id: CUSTOMER,
        name: "Baraka Supermarket",
        code: "C0015",
      }),
    });
    open(`/orders?q=baraka&status=draft&from=2026-12-01&to=2026-12-25&customer=${CUSTOMER}&page=2`, LOOK);
    await screen.findByRole("link", { name: "SO-000127" });
    const asked = Object.fromEntries(api.to("GET /api/v1/orders")[0]?.url.searchParams ?? []);
    expect(asked).toEqual({
      q: "baraka",
      status: "draft",
      date_from: "2026-12-01",
      date_to: "2026-12-25",
      customer_id: CUSTOMER,
      limit: "25",
      offset: "25",
    });
    // The page does not decide when the totals apply: the API says there is nothing to add up.
    expect(screen.queryByText("Confirmed orders")).not.toBeInTheDocument();
    expect(screen.queryByText("Confirmed order")).not.toBeInTheDocument();
    expect(screen.queryByRole("definition")).not.toBeInTheDocument();
  });

  it("shows the sums whenever they came, whatever their count says", async () => {
    mockApi({ "GET /api/v1/orders": () => list([summary], { ...totals, orders: 0, total: "0.00" }) });
    open("/orders?status=draft", VIEW);
    expect(await screen.findByText("Confirmed orders")).toBeInTheDocument();
  });

  it("sends a From or To from the address only when it is a day", async () => {
    const api = mockApi({ "GET /api/v1/orders": () => list() });
    open("/orders?from=2026-13-45&to=soon", VIEW);
    await screen.findByRole("link", { name: "SO-000127" });
    const asked = api.to("GET /api/v1/orders")[0]?.url.searchParams;
    expect(asked?.has("date_from")).toBe(false);
    expect(asked?.has("date_to")).toBe(false);
  });

  it("takes a filter from the address only when it has the shape of one, and counts only those", async () => {
    const api = mockApi({
      "GET /api/v1/orders": () => list(),
      "GET /api/v1/inventory/warehouses": () => page([]),
      "GET /api/v1/people": () => page([]),
    });
    open("/orders?status=sold&from=soon&to=2026-02-30&customer=abc&warehouse=x&rep=y", LOOK);
    await screen.findByRole("link", { name: "SO-000127" });
    expect(Object.fromEntries(api.to("GET /api/v1/orders")[0]?.url.searchParams ?? [])).toEqual({
      limit: "25",
      offset: "0",
    });
    expect(screen.getByLabelText("Status")).toHaveValue("");
    expect(screen.getByLabelText("From")).toHaveValue("");
    expect(screen.getByLabelText("To")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Customer" })).toHaveTextContent("All customers");
    expect(api.calls.some((call) => call.url.pathname.startsWith("/api/v1/customers"))).toBe(false);
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.queryByText("No orders match")).not.toBeInTheDocument();
  });

  it("writes the customer of a row as a link only for a role that may open customers", async () => {
    mockApi({
      "GET /api/v1/orders": () => list(),
      "GET /api/v1/inventory/warehouses": () => page([]),
      "GET /api/v1/people": () => page([]),
    });
    const first = open("/orders", LOOK);
    const links = await screen.findAllByRole("link", { name: "Baraka Supermarket" });
    for (const link of links) {
      expect(link).toHaveAttribute("href", `/customers/${CUSTOMER}`);
      expect(link).toHaveClass("font-semibold", "text-carbon");
    }
    first.unmount();
    mockApi({ "GET /api/v1/orders": () => list() });
    open("/orders", VIEW);
    await screen.findByRole("link", { name: "SO-000127" });
    expect(screen.getAllByText("Baraka Supermarket").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Baraka Supermarket" })).not.toBeInTheDocument();
  });

  it("shows the totals the API gives when confirmed orders can be in the list", async () => {
    mockApi({
      "GET /api/v1/orders": () => list(),
      "GET /api/v1/inventory/warehouses": () => page([]),
      "GET /api/v1/people": () => page([]),
    });
    open("/orders", LOOK);
    expect(await screen.findByText("7,000.00")).toBeInTheDocument();
    expect(screen.getByText("2.00")).toBeInTheDocument();
    // They are the shared block: a definition list inside the panel, above the table.
    expect(screen.getByText("Confirmed orders").closest("dl")).toBeInTheDocument();
  });

  it("offers a customer, van and rep filter from the address only to a role that may use it", async () => {
    const api = mockApi({ "GET /api/v1/orders": () => list() });
    const WHO = "66666666-6666-4666-8666-666666666666";
    open(`/orders?customer=${CUSTOMER}&warehouse=${VAN}&rep=${WHO}`, VIEW);
    await screen.findByRole("link", { name: "SO-000127" });
    const asked = Object.fromEntries(api.to("GET /api/v1/orders")[0]?.url.searchParams ?? []);
    expect(asked).toEqual({ limit: "25", offset: "0" });
  });

  it("lists switched-off people under Sold by, so a rep who has left can still be chosen", async () => {
    const api = mockApi({
      "GET /api/v1/orders": () => list(),
      "GET /api/v1/inventory/warehouses": () => page([]),
      "GET /api/v1/people": () =>
        page([
          { id: ME, full_name: "Achieng Otieno", is_active: true },
          { id: "77777777-7777-4777-8777-777777777777", full_name: "Juma Mwangi", is_active: false },
        ]),
    });
    open("/orders", LOOK);
    expect(await screen.findByRole("option", { name: "Juma Mwangi (switched off)" })).toBeInTheDocument();
    expect(api.to("GET /api/v1/people")[0]?.url.searchParams.get("include_inactive")).toBe("true");
  });

  it("writes an order number as a link and a customer's name whole, with nothing cut or repeated in a title", async () => {
    mockApi({ "GET /api/v1/orders": () => list() });
    open("/orders", VIEW);
    expect(await screen.findByRole("link", { name: "SO-000127" })).toHaveAttribute(
      "href",
      `/orders/${ORDER}`,
    );
    for (const name of screen.getAllByText("Baraka Supermarket")) {
      expect(name.closest("[title]")).toBeNull();
      expect(name.className).not.toContain("truncate");
    }
  });

  it("offers each filter only to a role that may use it, and the sale button only to one that may sell", async () => {
    const api = mockApi({ "GET /api/v1/orders": () => list() });
    open("/orders", VIEW);
    await screen.findByRole("link", { name: "SO-000127" });
    for (const label of ["Customer", "Sold from", "Sold by"])
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New sale" })).not.toBeInTheDocument();
    expect(api.calls.map((call) => call.url.pathname)).toEqual(["/api/v1/orders"]);
    expect(api.calls[0]?.url.searchParams.get("rep_id")).toBeNull();
  });

  it("says there are none yet, or that none match", async () => {
    mockApi({ "GET /api/v1/orders": () => list([]) });
    const first = open("/orders", VIEW);
    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
    first.unmount();
    open("/orders?q=zzz", VIEW);
    expect(await screen.findByText("No orders match")).toBeInTheDocument();
  });

  it("says what the API said when it fails, and asks nothing of a role that may not look", async () => {
    mockApi({
      "GET /api/v1/orders": () => refusal(422, "invalid_request", "The orders could not be listed."),
    });
    const first = open("/orders", VIEW);
    expect(await screen.findByText("The orders could not be listed.")).toBeInTheDocument();
    // Asking again would be refused again.
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    first.unmount();

    const api = mockApi({});
    open("/orders", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

const sellable = {
  product_unit_id: PACK,
  product_id: PRODUCT,
  sku: "COC-DRK-200",
  product_name: "Coast Drinking Chocolate 200g",
  unit_name: "Packet",
  factor: "1",
  price: "175.00",
  tax_rate: "16.00",
  base_unit: "Packet",
  on_hand: "15",
  packs_available: 15,
};
const quote = (over: Partial<OrderQuote> = {}): OrderQuote => ({
  can_confirm: true,
  price_list: refs.price_list,
  subtotal: "1234.00",
  tax_total: "197.44",
  total: "1431.44",
  lines: [
    {
      product_unit_id: PACK,
      product_id: PRODUCT,
      product_name: "Coast Drinking Chocolate 200g",
      unit_name: "Packet",
      quantity: "10",
      base_quantity: "10",
      unit_price: "123.40",
      tax_rate: "16.00",
      subtotal: "1234.00",
      tax: "197.44",
      total: "1431.44",
    },
  ],
  stock: [
    {
      product_id: PRODUCT,
      product_name: "Coast Drinking Chocolate 200g",
      base_unit: "Packet",
      on_hand: "15",
      needed: "10",
      enough: true,
    },
  ],
  ...over,
});

function saleApi(over: Record<string, () => unknown> = {}) {
  return mockApi({
    "GET /api/v1/inventory/warehouses": () =>
      page([{ ...refs.warehouse, is_active: true, assigned_user_id: ME, assigned_user: refs.rep }]),
    "GET /api/v1/people": () =>
      page([{ id: ME, full_name: "Achieng Otieno", is_active: true, role: "Supervisor" }]),
    "GET /api/v1/customers": () => page([{ ...refs.customer, is_active: true }]),
    "GET /api/v1/orders/sellable": () => page([sellable]),
    "POST /api/v1/orders/quote": () => quote(),
    "POST /api/v1/orders": () => read({ status: "confirmed" }),
    ...over,
  });
}

async function startSale() {
  await userEvent.click(await screen.findByRole("button", { name: "Customer" }));
  await userEvent.click(await screen.findByText("Baraka Supermarket"));
  await userEvent.click(screen.getByRole("button", { name: "Add products" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "Add Coast Drinking Chocolate 200g, Packet" }),
  );
}

describe("a new sale", () => {
  it("keeps the person's place when a line is removed: the keyboard goes to the line that took its place", async () => {
    const carton = {
      ...sellable,
      product_unit_id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
      unit_name: "Carton",
      factor: "24",
    };
    saleApi({ "GET /api/v1/orders/sellable": () => page([sellable, carton]) });
    open("/orders/new", SELL);
    await startSale();
    await userEvent.click(screen.getByRole("button", { name: "Add Coast Drinking Chocolate 200g, Carton" }));

    screen.getByRole("button", { name: "Remove Coast Drinking Chocolate 200g, Packet" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity of Coast Drinking Chocolate 200g, Carton")).toHaveFocus(),
    );
  });

  it("preselects the person's only van, and sells what the server priced, sending the typed quantity as text", async () => {
    const api = saleApi();
    const { router } = open("/orders/new", SELL);
    await startSale();

    expect(screen.getByLabelText("Sold from")).toHaveValue(VAN);
    const quantity = screen.getByLabelText("Quantity of Coast Drinking Chocolate 200g, Packet");
    await userEvent.clear(quantity);
    await userEvent.type(quantity, "10");

    // The totals are the API's, written as it gave them.
    expect(await screen.findByText("1,234.00", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText("1,431.44", { selector: "dd span" })).toBeInTheDocument();
    // The closing figures are the shared sums, with the total ruled off.
    expect(screen.getByText("1,431.44", { selector: "dd span" }).closest("dd")).toHaveClass("border-double");
    expect(screen.getByText("Stock is there for every product.")).toBeInTheDocument();
    expect(api.to("POST /api/v1/orders/quote").at(-1)?.body).toEqual({
      customer_id: CUSTOMER,
      warehouse_id: VAN,
      lines: [{ product_unit_id: PACK, quantity: "10" }],
    });

    const sell = screen.getByRole("button", { name: "Sell now" });
    await waitFor(() => expect(sell).toBeEnabled());
    await userEvent.click(sell);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/orders/${ORDER}`));
    const sent = api.to("POST /api/v1/orders")[0]?.body as Record<string, unknown>;
    expect(sent).toMatchObject({
      customer_id: CUSTOMER,
      warehouse_id: VAN,
      lines: [{ product_unit_id: PACK, quantity: "10" }],
      confirm: true,
      note: null,
      rep_id: ME,
    });
    expect(String(sent.id)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("saves a draft without confirming, and keeps Sell now off while the stock is short", async () => {
    const short = quote({
      can_confirm: false,
      stock: [
        {
          product_id: PRODUCT,
          product_name: "Coast Drinking Chocolate 200g",
          base_unit: "Packet",
          on_hand: "15",
          needed: "480",
          enough: false,
        },
      ],
    });
    const api = saleApi({
      "POST /api/v1/orders/quote": () => short,
      "POST /api/v1/orders": () => read({ status: "draft" }),
    });
    open("/orders/new", SELL);
    await startSale();

    expect(
      await screen.findByRole("heading", { name: "Not enough stock" }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("480", { selector: ".num" })).toBeInTheDocument();
    expect(screen.getAllByText("Not enough stock").length).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Sell now" })).toBeDisabled();
    // Beside the buttons, in words, why Sell now cannot be pressed and what to do.
    expect(
      screen.getByText("Not enough stock. Save as a draft or change the quantities."),
    ).toBeInTheDocument();
    // The shortfall is the shared refusal, one to a product.
    expect(screen.getByText("480", { selector: ".num" }).closest("p")).toHaveAttribute("role", "alert");

    await userEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    await waitFor(() => expect(api.to("POST /api/v1/orders")).toHaveLength(1));
    expect(api.to("POST /api/v1/orders")[0]?.body).toMatchObject({ confirm: false });
  });

  it("disables both ways to save with no lines, and sends no quote", async () => {
    const api = saleApi();
    open("/orders/new", SELL);
    expect(await screen.findByText("No products yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sell now" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as draft" })).toBeDisabled();
    // Beside the buttons, in words, what is still needed.
    expect(screen.getByText("Add a product to sell.")).toBeInTheDocument();
    expect(api.to("POST /api/v1/orders/quote")).toHaveLength(0);
  });

  it("asks the customer picker to choose a customer, and keeps the typing hint for its search box", async () => {
    saleApi();
    open("/orders/new", SELL);
    const picker = await screen.findByRole("button", { name: "Customer" });
    expect(picker).toHaveTextContent("Choose a customer");
    await userEvent.click(picker);
    expect(await screen.findByPlaceholderText("Type a name or code")).toBeInTheDocument();
  });

  it("says nothing can be sold until a customer and van are chosen, and asks for nothing", async () => {
    const api = saleApi({ "GET /api/v1/inventory/warehouses": () => page([]) });
    open("/orders/new", SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Add products" }));
    expect(
      screen.getByText("Choose a customer and a van or warehouse to see what can be sold."),
    ).toBeInTheDocument();
    expect(api.to("GET /api/v1/orders/sellable")).toHaveLength(0);
  });

  it("keeps the sale as typed and says the API's words when selling is refused", async () => {
    saleApi({
      "POST /api/v1/orders": () =>
        refusal(422, "insufficient_stock", "Not enough stock of Coast: 15 on hand, 480 needed."),
    });
    const { router } = open("/orders/new", SELL);
    await startSale();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sell now" })).toBeEnabled(), {
      timeout: 3000,
    });
    await userEvent.click(screen.getByRole("button", { name: "Sell now" }));

    expect(await screen.findByText("Not enough stock of Coast: 15 on hand, 480 needed.")).toBeInTheDocument();
    expect(
      screen.getByText("Nothing was saved. Save as a draft instead, or change the quantities."),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/orders/new");
    expect(screen.getByLabelText("Quantity of Coast Drinking Chocolate 200g, Packet")).toHaveValue("1");
  });

  it("puts what the API says about a line beside that line", async () => {
    saleApi({
      "POST /api/v1/orders/quote": () =>
        refusal(422, "no_price", "No price.", [
          { field: "lines.0.product_unit_id", message: "Coast has no price on Standard." },
        ]),
    });
    open("/orders/new", SELL);
    await startSale();
    expect(
      await screen.findByText("Coast has no price on Standard.", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it("shows a dash for each figure and rules nothing off until the sale has been priced", async () => {
    saleApi();
    open("/orders/new", SELL);
    await screen.findByText("No products yet");
    for (const label of [/^Subtotal \(/, /^Tax \(/, /^Total \(/]) {
      const term = screen.getAllByText(label, { selector: "dt" }).at(-1) as HTMLElement;
      expect(term.nextElementSibling).toHaveTextContent("Not yet known");
      expect(term.nextElementSibling).not.toHaveClass("border-double");
    }
  });

  it("says a quote refused with no field is a refusal under the totals", async () => {
    saleApi({
      "POST /api/v1/orders/quote": () => refusal(422, "invalid_request", "This sale cannot be priced yet."),
    });
    open("/orders/new", SELL);
    await startSale();
    const said = await screen.findByText("This sale cannot be priced yet.", {}, { timeout: 3000 });
    expect(said).toHaveAttribute("role", "alert");
    expect(said).toHaveClass("text-ink-red");
    const totals = screen.getByRole("heading", { name: "Totals" }).closest("section") as HTMLElement;
    expect(within(totals).getByText("This sale cannot be priced yet.")).toBe(said);
  });

  it("says a price check the API refused outright as a refusal, and points at no Try again", async () => {
    saleApi({
      "POST /api/v1/orders/quote": () => refusal(403, "forbidden", "Your role does not allow this."),
    });
    open("/orders/new", SELL);
    await startSale();
    const said = await screen.findByText("Your role does not allow this.", {}, { timeout: 3000 });
    expect(said).toHaveAttribute("role", "alert");
    // Asking again would be refused again, so nothing offers it and nothing speaks of it.
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Try again above/)).not.toBeInTheDocument();
  });

  it("says why Sell now is off when the prices could not be checked, and asks again from Try again", async () => {
    let fail = true;
    const api = saleApi({
      "POST /api/v1/orders/quote": () =>
        fail ? refusal(500, "server_error", "The server had a problem.") : quote(),
    });
    open("/orders/new", SELL);
    await startSale();
    expect(
      await screen.findByText("The prices could not be checked. Try again above.", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sell now" })).toBeDisabled();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sell now" })).toBeEnabled(), {
      timeout: 3000,
    });
    expect(api.to("POST /api/v1/orders/quote")).toHaveLength(2);
  });

  it("prices the sale again after the van's stock has moved under it", async () => {
    const api = saleApi({
      "POST /api/v1/orders": () =>
        refusal(422, "insufficient_stock", "Not enough stock of Coast: 15 on hand, 480 needed."),
    });
    open("/orders/new", SELL);
    await startSale();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sell now" })).toBeEnabled(), {
      timeout: 3000,
    });
    expect(api.to("POST /api/v1/orders/quote")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Sell now" }));
    await screen.findByText("Not enough stock of Coast: 15 on hand, 480 needed.");
    await waitFor(() => expect(api.to("POST /api/v1/orders/quote")).toHaveLength(2), { timeout: 3000 });
  });

  it("shows each pack's SKU under its name in Add products", async () => {
    saleApi();
    open("/orders/new", SELL);
    await startSale();
    const table = screen.getByRole("table", { name: "What can be sold" });
    const sku = within(table).getByText("COC-DRK-200");
    expect(sku).toHaveClass("num");
    expect(sku.parentElement).toHaveTextContent("Coast Drinking Chocolate 200g");
  });

  it("is not shown to a role that may not sell", async () => {
    const api = mockApi({});
    open("/orders/new", LOOK);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("a new sale: who is sent and what is checked", () => {
  it("sends no rep to the API from a role that sees only its own orders", async () => {
    const api = saleApi();
    open("/orders/new", ["orders.create", "orders.view", "customers.view", "inventory.view", "catalog.view"]);
    await startSale();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sell now" })).toBeEnabled(), {
      timeout: 3000,
    });
    await userEvent.click(screen.getByRole("button", { name: "Sell now" }));
    await waitFor(() => expect(api.to("POST /api/v1/orders")).toHaveLength(1));
    expect(api.to("POST /api/v1/orders")[0]?.body).not.toHaveProperty("rep_id");
    expect(api.to("GET /api/v1/people")).toHaveLength(0);
  });

  it("asks again for the choices after a failure, without reloading the page", async () => {
    let fail = true;
    const api = saleApi({
      "GET /api/v1/inventory/warehouses": () =>
        fail
          ? refusal(500, "server_error", "The server had a problem.")
          : page([{ ...refs.warehouse, is_active: true, assigned_user_id: ME, assigned_user: refs.rep }]),
    });
    open("/orders/new", SELL);
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Sold from")).toHaveValue(VAN);
    expect(api.to("GET /api/v1/inventory/warehouses").length).toBeGreaterThan(1);
  });

  it("says what a role that can sell but not see customers or vans must do", async () => {
    mockApi({
      "GET /api/v1/inventory/warehouses": () => refusal(403, "forbidden", "Your role does not allow this."),
      "GET /api/v1/people": () => page([]),
    });
    open("/orders/new", ["orders.create", "orders.view", "orders.view_all"]);
    expect(
      await screen.findByText(
        "Your role can make sales but not see all customers and vans. Ask an administrator to change the role.",
      ),
    ).toBeInTheDocument();
  });
});

describe("one order", () => {
  const reading = (order: OrderRead) => ({ [`GET /api/v1/orders/${ORDER}`]: () => order });

  it("shows the stamp, the lines, and the totals and payment as the API gave them", async () => {
    mockApi(reading(read()));
    open(`/orders/${ORDER}`, SELL);
    expect(await screen.findByRole("heading", { name: "Order SO-000127" })).toBeInTheDocument();
    expect(screen.getByText("Confirmed", { selector: "span" })).toBeInTheDocument();
    const lines = screen.getByRole("table", { name: "Lines" });
    expect(within(lines).getByText("Coast Drinking Chocolate 200g")).toBeInTheDocument();
    expect(screen.getByText("509.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Record payment" })).toHaveAttribute(
      "href",
      `/payments/new?customer=${CUSTOMER}&order=${ORDER}`,
    );
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
    // The number is in the heading, in serial red.
    const heading = screen.getByRole("heading", { level: 1 });
    expect(within(heading).getByText("SO-000127").className).toContain("text-serial");
    expect(screen.queryByText("Paid in full")).not.toBeInTheDocument();
    // The customer's name is the shared link, and the closing figures are the shared sums with the total ruled off.
    expect(screen.getByRole("link", { name: "Baraka Supermarket" })).toHaveClass(
      "font-semibold",
      "text-carbon",
    );
    const closing = screen.getAllByText(/^Total \(/, { selector: "dt" }).at(-1) as HTMLElement;
    expect(closing.nextElementSibling).toHaveClass("border-double");
    expect(closing.nextElementSibling).toHaveTextContent("609.00");
  });

  it("writes the customer as plain text for a role that may not open customers", async () => {
    mockApi(reading(read()));
    open(`/orders/${ORDER}`, VIEW);
    await screen.findByRole("heading", { name: "Order SO-000127" });
    expect(screen.getByText("Baraka Supermarket", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Baraka Supermarket" })).not.toBeInTheDocument();
  });

  it("says a settled order is paid in full and offers no Record payment", async () => {
    mockApi(reading(read({ settled: true, paid: "609.00", outstanding: "0.00" })));
    open(`/orders/${ORDER}`, SELL);
    expect(await screen.findByText("Paid in full")).toBeInTheDocument();
    expect(screen.getByText("609.00", { selector: ".text-xl" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Record payment" })).not.toBeInTheDocument();
  });

  it("says Van or warehouse once, and shows Confirmed only once it is", async () => {
    mockApi(reading(read({ status: "draft", confirmed_at: null, confirmed_by: null, outstanding: null })));
    open(`/orders/${ORDER}`, SELL);
    await screen.findByRole("button", { name: "Confirm order" });
    expect(screen.queryByText("(van)")).not.toBeInTheDocument();
    expect(screen.queryByText("Not confirmed")).not.toBeInTheDocument();
    expect(screen.queryByText("Confirmed", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("leaves out the payment panel and Record payment for a role without them", async () => {
    mockApi(reading(read()));
    open(`/orders/${ORDER}`, VIEW);
    await screen.findByRole("heading", { name: "Order SO-000127" });
    expect(screen.queryByRole("heading", { name: "Payment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Record payment" })).not.toBeInTheDocument();
  });

  it("gives a draft to someone who may sell to confirm or cancel, and to nobody else", async () => {
    mockApi(reading(read({ status: "draft", confirmed_at: null, confirmed_by: null, outstanding: null })));
    const first = open(`/orders/${ORDER}`, SELL);
    expect(await screen.findByRole("button", { name: "Confirm order" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel order" })).toBeInTheDocument();
    first.unmount();
    open(`/orders/${ORDER}`, LOOK);
    await screen.findByRole("heading", { name: "Order SO-000127" });
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel order" })).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the API's sentence when confirming is refused", async () => {
    mockApi({
      ...reading(read({ status: "draft", confirmed_at: null, confirmed_by: null, outstanding: null })),
      [`POST /api/v1/orders/${ORDER}/confirm`]: () =>
        refusal(422, "insufficient_stock", "Not enough stock of Coast: 15 on hand, 480 needed."),
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm order" }));
    expect(
      await within(dialog).findByText("Not enough stock of Coast: 15 on hand, 480 needed."),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows the order cancelled once cancelling succeeds", async () => {
    let order = read({ status: "draft", confirmed_at: null, confirmed_by: null, outstanding: null });
    mockApi({
      [`GET /api/v1/orders/${ORDER}`]: () => order,
      [`POST /api/v1/orders/${ORDER}/cancel`]: () => {
        order = read({ status: "cancelled", confirmed_at: null, outstanding: null });
        return order;
      },
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel order" }),
    );
    expect(await screen.findByText("Cancelled", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
  });

  it("says not found for an order the API will not show", async () => {
    mockApi({ [`GET /api/v1/orders/${ORDER}`]: () => refusal(404, "not_found", "Order not found.") });
    open(`/orders/${ORDER}`, VIEW);
    expect(await screen.findByRole("heading", { name: "Order not found" })).toBeInTheDocument();
  });
});

describe("the stamp and a refusal on one order", () => {
  const draft = () => read({ status: "draft", confirmed_at: null, confirmed_by: null, outstanding: null });

  it("presses the stamp in for a sale just made, then clears that from the history entry so a reload does not", async () => {
    mockApi({
      "GET /api/v1/orders": () => list(),
      [`GET /api/v1/orders/${ORDER}`]: () => read(),
    });
    const { router } = open("/orders", SELL);
    await screen.findByRole("link", { name: "SO-000127" });
    await router.navigate(`/orders/${ORDER}`, { state: { landed: "confirmed" } });
    await screen.findByRole("heading", { name: "Order SO-000127" });
    expect(document.querySelector(".animate-stamp")).not.toBeNull();
    await waitFor(() => expect(router.state.location.state).toBeNull());
  });

  it("does not press the stamp in when the order is opened from a list", async () => {
    mockApi({
      "GET /api/v1/orders": () => list(),
      [`GET /api/v1/orders/${ORDER}`]: () => read(),
    });
    const { router } = open("/orders", SELL);
    await screen.findByRole("link", { name: "SO-000127" });
    await router.navigate(`/orders/${ORDER}`);
    await screen.findByRole("heading", { name: "Order SO-000127" });
    expect(document.querySelector(".animate-stamp")).toBeNull();
  });

  it("says someone else got there first, and reads the order again by itself with no button for it", async () => {
    let order = draft();
    const api = mockApi({
      [`GET /api/v1/orders/${ORDER}`]: () => order,
      [`POST /api/v1/orders/${ORDER}/confirm`]: () => {
        order = read({ status: "cancelled", confirmed_at: null, outstanding: null });
        return refusal(409, "wrong_status", "This order is no longer a draft.");
      },
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm order" }));
    const said = await within(dialog).findByText("This order is no longer a draft.");
    // The shared refusal: red ink over one red rule.
    expect(said).toHaveClass("border-b", "border-ink-red");
    // The order is read again without anyone asking, and shows as it now stands beside the refusal.
    expect(await screen.findByText("Cancelled", { selector: "span" })).toBeInTheDocument();
    expect(api.to(`GET /api/v1/orders/${ORDER}`)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show the order as it is now" })).not.toBeInTheDocument();
    expect(within(dialog).getByText("This order is no longer a draft.")).toBeInTheDocument();
    // Nothing is left to decide: the dialog offers only Close, over an order that says Cancelled.
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Close"]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the confirm dialog's own buttons while the order is still a draft after a refusal", async () => {
    mockApi({
      [`GET /api/v1/orders/${ORDER}`]: () => draft(),
      [`POST /api/v1/orders/${ORDER}/confirm`]: () =>
        refusal(422, "insufficient_stock", "Not enough stock of Coast: 15 on hand, 480 needed."),
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Confirm order" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm order" }));
    await within(dialog).findByText("Not enough stock of Coast: 15 on hand, 480 needed.");
    expect(within(dialog).getByRole("button", { name: "Confirm order" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "Keep as draft" })).toBeInTheDocument();
  });

  it.each([
    ["Confirm order", "confirm", "Keep as draft"],
    ["Cancel order", "cancel", "Keep order"],
  ])("does not show an earlier refusal when %s is asked again", async (action, route, keep) => {
    mockApi({
      [`GET /api/v1/orders/${ORDER}`]: () => draft(),
      [`POST /api/v1/orders/${ORDER}/${route}`]: () => refusal(409, "busy", "An earlier answer."),
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: action }));
    let dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: action }));
    await within(dialog).findByText("An earlier answer.");
    await userEvent.click(within(dialog).getByRole("button", { name: keep }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: action }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says a refused cancel inside its dialog, as the shared refusal, and keeps the dialog open", async () => {
    mockApi({
      [`GET /api/v1/orders/${ORDER}`]: () => draft(),
      [`POST /api/v1/orders/${ORDER}/cancel`]: () =>
        refusal(409, "has_payments", "This order has payments set against it."),
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    const said = await within(dialog).findByText("This order has payments set against it.");
    expect(said).toHaveAttribute("role", "alert");
    expect(said).toHaveClass("border-b", "border-ink-red");
    expect(within(dialog).getByRole("button", { name: "Cancel order" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "Keep order" })).toBeInTheDocument();
  });

  it("withdraws a refused cancel's action when someone else decided the order first", async () => {
    let order = draft();
    mockApi({
      [`GET /api/v1/orders/${ORDER}`]: () => order,
      [`POST /api/v1/orders/${ORDER}/cancel`]: () => {
        order = read();
        return refusal(409, "wrong_status", "This order is no longer a draft.");
      },
    });
    open(`/orders/${ORDER}`, SELL);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel order" }));
    await within(dialog).findByText("This order is no longer a draft.");
    expect(await screen.findByText("Confirmed", { selector: "span" })).toBeInTheDocument();
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Close"]);
  });
});
