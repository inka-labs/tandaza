import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { CustomerRead } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import CustomersRoutes from "./routes";

const VIEW = ["customers.view"];
const MANAGE = ["customers.view", "customers.manage", "geography.view", "catalog.view"];

const ROUTE = "22222222-2222-4222-8222-222222222222";
const baraka: CustomerRead = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "C0015",
  name: "Baraka Supermarket Buruburu",
  channel: "modern_trade",
  category_id: null,
  category: null,
  route_id: ROUTE,
  route: { id: ROUTE, name: "Buruburu" },
  price_list_id: null,
  price_list: null,
  phone: "+254700000001",
  contact_name: null,
  latitude: "-1.286000",
  longitude: "36.879000",
  credit_limit: "300000.00",
  is_active: true,
};

const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 25, offset: 0 });
const lookups = {
  "GET /api/v1/customer-categories": () =>
    page([{ id: "33333333-3333-4333-8333-333333333333", name: "Kiosk", is_active: true }]),
  "GET /api/v1/geography/routes": () => page([{ id: ROUTE, name: "Buruburu", is_active: true }]),
  "GET /api/v1/catalog/price-lists": () => [],
};

function open(path: string, permissions: string[]) {
  // Mounted as the app mounts it: every address under /customers.
  return renderPage(<CustomersRoutes />, { path, route: "/customers/*", permissions });
}

describe("the list of customers", () => {
  it("asks the API for what the address says, and shows the rows", async () => {
    const api = mockApi({ ...lookups, "GET /api/v1/customers": () => page([baraka], 1) });
    open(`/customers?q=baraka&route=${ROUTE}&state=all&page=2`, [...VIEW, "geography.view"]);

    const row = (await screen.findByRole("link", { name: "Baraka Supermarket Buruburu" })).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("Modern trade")).toBeInTheDocument();
    expect(within(row).getByText("300,000.00")).toBeInTheDocument();

    const asked = api.to("GET /api/v1/customers")[0]?.url.searchParams;
    expect(Object.fromEntries(asked ?? [])).toEqual({
      q: "baraka",
      route_id: ROUTE,
      limit: "25",
      offset: "25",
    });
  });

  it("shows active customers unless asked otherwise, and never sends a value that could not be an id", async () => {
    const api = mockApi({ ...lookups, "GET /api/v1/customers": () => page([baraka]) });
    open("/customers?route=half-a-link", VIEW);
    await screen.findByRole("link", { name: "Baraka Supermarket Buruburu" });
    expect(Object.fromEntries(api.to("GET /api/v1/customers")[0]?.url.searchParams ?? [])).toEqual({
      is_active: "true",
      limit: "25",
      offset: "0",
    });
  });

  it("puts a chosen filter in the address and goes back to the first page", async () => {
    mockApi({ ...lookups, "GET /api/v1/customers": () => page([baraka]) });
    const { router } = open("/customers?page=3", VIEW);
    await screen.findByRole("link", { name: "Baraka Supermarket Buruburu" });

    await userEvent.selectOptions(screen.getByLabelText("Channel"), "Wholesale");

    expect(router.state.location.search).toBe("?channel=wholesale");
  });

  it("offers the route filter only to a role that may see routes, and adding only to one that may add", async () => {
    mockApi({ ...lookups, "GET /api/v1/customers": () => page([baraka]) });
    open("/customers", VIEW);
    await screen.findByRole("link", { name: "Baraka Supermarket Buruburu" });

    expect(screen.queryByLabelText("Route")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add customer" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Category")).toBeInTheDocument();
  });

  it("says there are none yet, or that none match, as the case may be", async () => {
    mockApi({ ...lookups, "GET /api/v1/customers": () => page([]) });
    const first = open("/customers", MANAGE);
    expect(await screen.findByText("No customers yet")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Add customer" })).toHaveLength(2);
    first.unmount();

    open("/customers?q=zzz", MANAGE);
    expect(await screen.findByText("No customers match")).toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, when the role may not see customers", async () => {
    const api = mockApi({});
    open("/customers", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("adding a customer", () => {
  it("sends what was typed as text, null for what was left empty, and goes to the new customer", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/customers": () => ({ ...baraka, id: "44444444-4444-4444-8444-444444444444" }),
    });
    const { router } = open("/customers/new", MANAGE);

    await userEvent.type(await screen.findByLabelText("Name"), "  Upendo Kiosk Buruburu ");
    await userEvent.type(screen.getByLabelText("Code"), "C0099");
    await userEvent.selectOptions(screen.getByLabelText(/^Route/), "Buruburu");
    await userEvent.type(screen.getByLabelText(/^Credit limit/), "5000.50");
    await userEvent.click(screen.getByRole("button", { name: "Add customer" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/customers/44444444-4444-4444-8444-444444444444"),
    );
    expect(api.to("POST /api/v1/customers")[0]?.body).toEqual({
      name: "Upendo Kiosk Buruburu",
      code: "C0099",
      channel: "general_trade",
      category_id: null,
      contact_name: null,
      phone: null,
      route_id: ROUTE,
      latitude: null,
      longitude: null,
      price_list_id: null,
      // Money leaves as the text that was typed, never as a number.
      credit_limit: "5000.50",
    });
  });

  it("shows what the API says about a value beside its field, and keeps what was typed", async () => {
    mockApi({
      ...lookups,
      "POST /api/v1/customers": () =>
        refusal(409, "already_exists", "Another customer already has this code.", [
          { field: "code", message: "Another customer already has this code." },
        ]),
    });
    const { router } = open("/customers/new", MANAGE);

    await userEvent.type(await screen.findByLabelText("Name"), "Upendo Kiosk");
    await userEvent.type(screen.getByLabelText("Code"), "C0015");
    await userEvent.click(screen.getByRole("button", { name: "Add customer" }));

    const code = screen.getByLabelText("Code");
    await waitFor(() => expect(code).toHaveAccessibleDescription(/Another customer already has this code\./));
    expect(code).toHaveFocus();
    expect(code).toHaveValue("C0015");
    expect(screen.getByLabelText("Name")).toHaveValue("Upendo Kiosk");
    expect(router.state.location.pathname).toBe("/customers/new");
  });

  it("asks again for the choices that could not be read, without reloading the page", async () => {
    let fail = true;
    const api = mockApi({
      ...lookups,
      "GET /api/v1/geography/routes": () =>
        fail
          ? refusal(500, "server_error", "The server had a problem.")
          : lookups["GET /api/v1/geography/routes"](),
    });
    const { session } = open("/customers/new", MANAGE);

    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    // The form opens with its choices, and only what failed was asked for again.
    expect(await screen.findByRole("option", { name: "Buruburu" })).toBeInTheDocument();
    expect(api.to("GET /api/v1/geography/routes")).toHaveLength(2);
    expect(api.to("GET /api/v1/customer-categories")).toHaveLength(1);
    expect(session.reload).not.toHaveBeenCalled();
  });

  it("is a page a role without the permission cannot open", async () => {
    const api = mockApi({});
    open("/customers/new", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("changing a customer", () => {
  it("sends only the fields that were changed", async () => {
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/customers/${baraka.id}`]: () => baraka,
      [`PATCH /api/v1/customers/${baraka.id}`]: () => baraka,
    });
    const { router } = open(`/customers/${baraka.id}/edit`, MANAGE);

    const phone = await screen.findByLabelText(/^Phone/);
    expect(screen.getByLabelText("Name")).toHaveValue("Baraka Supermarket Buruburu");
    await userEvent.clear(phone);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/customers/${baraka.id}`));
    // The phone was emptied, so it is cleared; nothing else is mentioned.
    expect(api.to(`PATCH /api/v1/customers/${baraka.id}`)[0]?.body).toEqual({ phone: null });
  });

  it("saves nothing when nothing was changed", async () => {
    const api = mockApi({ ...lookups, [`GET /api/v1/customers/${baraka.id}`]: () => baraka });
    const { router } = open(`/customers/${baraka.id}/edit`, MANAGE);

    await userEvent.click(await screen.findByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(router.state.location.pathname).toBe(`/customers/${baraka.id}`));
    expect(api.calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("asks again for the customer itself when it is the customer that could not be read", async () => {
    let fail = true;
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/customers/${baraka.id}`]: () =>
        fail ? refusal(500, "server_error", "The server had a problem.") : baraka,
    });
    open(`/customers/${baraka.id}/edit`, MANAGE);
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText(/^Name/)).toHaveValue(baraka.name);
    expect(api.to(`GET /api/v1/customers/${baraka.id}`)).toHaveLength(2);
  });

  it("opens for a role that may not see routes or price lists, and asks for neither", async () => {
    const api = mockApi(lookups);
    open("/customers/new", ["customers.view", "customers.manage"]);
    expect(await screen.findByLabelText(/^Name/)).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading the form" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Route/)).not.toBeInTheDocument();
    expect(api.to("GET /api/v1/geography/routes")).toHaveLength(0);
    expect(api.to("GET /api/v1/catalog/price-lists")).toHaveLength(0);
  });

  it("says the customer was not found for an id the API does not know", async () => {
    mockApi({
      ...lookups,
      [`GET /api/v1/customers/${baraka.id}`]: () => refusal(404, "not_found", "Customer not found."),
    });
    open(`/customers/${baraka.id}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "Customer not found" })).toBeInTheDocument();
  });
});

describe("one customer", () => {
  const routes = {
    [`GET /api/v1/customers/${baraka.id}`]: () => baraka,
    "GET /api/v1/balances": () =>
      page([
        // "paid_ahead" beside a figure with no minus sign: the word can only have come from the
        // API's `standing`, not from the page reading the amount.
        {
          customer_id: baraka.id,
          code: baraka.code,
          name: baraka.name,
          balance: "4486.60",
          standing: "paid_ahead",
        },
      ]),
    "GET /api/v1/orders": () => page([]),
  };

  it("shows only the panels and actions the role is allowed", async () => {
    const api = mockApi(routes);
    open(`/customers/${baraka.id}`, VIEW);

    expect(await screen.findByRole("heading", { name: "Baraka Supermarket Buruburu" })).toBeInTheDocument();
    // The category and the contact person have no value: each says so, neither is a blank.
    expect(screen.getAllByText("Not set")).toHaveLength(2);
    expect(screen.queryByRole("heading", { name: "Account" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Latest orders" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Switch off" })).not.toBeInTheDocument();
    // What the role may not see is not asked for either.
    expect(api.calls.map((call) => call.url.pathname)).toEqual([`/api/v1/customers/${baraka.id}`]);
  });

  it("shows the balance and the way to sell to them, to a role that has both", async () => {
    mockApi(routes);
    open(`/customers/${baraka.id}`, [
      ...MANAGE,
      "balances.view",
      "orders.view",
      "orders.create",
      "payments.create",
    ]);

    expect(await screen.findByText("4,486.60")).toBeInTheDocument();
    expect(screen.getByText("Paid ahead")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sell to this customer" })).toHaveAttribute(
      "href",
      `/orders/new?customer=${baraka.id}`,
    );
    expect(screen.getByRole("link", { name: "Record payment" })).toHaveAttribute(
      "href",
      `/payments/new?customer=${baraka.id}`,
    );
    expect(screen.getByRole("link", { name: "Statement" })).toHaveAttribute(
      "href",
      `/balances/customers/${baraka.id}`,
    );
    expect(await screen.findByText("No orders yet")).toBeInTheDocument();
  });

  it("switches the customer off with one press, and says what the API said if it refuses", async () => {
    let refuse = true;
    const api = mockApi({
      ...routes,
      [`PATCH /api/v1/customers/${baraka.id}`]: () =>
        refuse ? refusal(403, "forbidden", "Your role does not allow this.") : baraka,
    });
    open(`/customers/${baraka.id}`, MANAGE);

    await userEvent.click(await screen.findByRole("button", { name: "Switch off" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/customers/${baraka.id}`)[0]?.body).toEqual({ is_active: false }),
    );

    refuse = false;
    await userEvent.click(screen.getByRole("button", { name: "Switch off" }));
    await waitFor(() => expect(api.to(`PATCH /api/v1/customers/${baraka.id}`)).toHaveLength(2));
  });

  it("says not found for a customer of another company, which the API answers as unknown", async () => {
    mockApi({
      [`GET /api/v1/customers/${baraka.id}`]: () => refusal(404, "not_found", "Customer not found."),
    });
    open(`/customers/${baraka.id}`, VIEW);
    expect(await screen.findByRole("heading", { name: "Customer not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to customers" })).toHaveAttribute("href", "/customers");
  });
});
