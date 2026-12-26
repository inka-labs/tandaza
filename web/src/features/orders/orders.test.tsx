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
const list = (items: OrderSummary[] = [summary]) => ({ ...page(items), totals });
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
      "GET /api/v1/orders": () => list(),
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
    // Totals are for confirmed orders, so they are left out when the list is only drafts.
    expect(screen.queryByText(/confirmed orders/)).not.toBeInTheDocument();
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
    mockApi({ "GET /api/v1/orders": () => refusal(422, "invalid_request", "That date is not valid.") });
    const first = open("/orders?from=nonsense", VIEW);
    expect(await screen.findByText("That date is not valid.")).toBeInTheDocument();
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
    expect(screen.getAllByText("Not enough stock").length).toBeGreaterThan(2);
    expect(screen.getByRole("button", { name: "Sell now" })).toBeDisabled();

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
    expect(api.to("POST /api/v1/orders/quote")).toHaveLength(0);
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

  it("is not shown to a role that may not sell", async () => {
    const api = mockApi({});
    open("/orders/new", LOOK);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("one order", () => {
  const reading = (order: OrderRead) => ({ [`GET /api/v1/orders/${ORDER}`]: () => order });

  it("shows the stamp, the lines, and the totals and payment as the API gave them", async () => {
    mockApi(reading(read()));
    open(`/orders/${ORDER}`, SELL);
    expect(await screen.findByRole("heading", { name: "SO-000127" })).toBeInTheDocument();
    expect(screen.getByText("Confirmed", { selector: "span" })).toBeInTheDocument();
    const lines = screen.getByRole("table", { name: "Lines" });
    expect(within(lines).getByText("Coast Drinking Chocolate 200g")).toBeInTheDocument();
    expect(screen.getByText("509.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Record payment" })).toHaveAttribute(
      "href",
      `/payments/new?customer=${CUSTOMER}&order=${ORDER}`,
    );
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
  });

  it("leaves out the payment panel and Record payment for a role without them", async () => {
    mockApi(reading(read()));
    open(`/orders/${ORDER}`, VIEW);
    await screen.findByRole("heading", { name: "SO-000127" });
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
    await screen.findByRole("heading", { name: "SO-000127" });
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
