import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { CustomerRead, OrderSummary, ProductRead } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import SearchRoutes from "./routes";

const ALL = ["orders.view", "customers.view", "catalog.view"];
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const baraka = {
  id: ID(1),
  code: "C0015",
  name: "Baraka Supermarket Buruburu",
  is_active: true,
  route: { id: ID(2), name: "Buruburu" },
  phone: "+254700000001",
} as CustomerRead;
const closed = {
  ...baraka,
  id: ID(3),
  name: "Baraka Cafe Ruiru",
  is_active: false,
  route: null,
  phone: null,
} as CustomerRead;
const tea = {
  id: ID(4),
  sku: "TEA-BLK-100",
  name: "Highland Black Tea 100g",
  is_active: true,
  category: { id: ID(5), name: "Tea" },
  units: [
    { id: ID(7), name: "Carton", factor: "24", is_base: false },
    { id: ID(6), name: "Packet", factor: "1", is_base: true },
  ],
} as ProductRead;
const order = (status: string, n = 98) =>
  ({
    id: ID(10 + n),
    number: `SO-0000${n}`,
    status,
    total: "5568.00",
    ordered_at: "2026-12-20T08:30:00Z",
    customer: { id: ID(1), code: "C0015", name: "Baraka Supermarket Buruburu" },
    rep: { id: ID(9), full_name: "Kamau Njoroge" },
  }) as OrderSummary;

const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 5, offset: 0 });
const ORDERS = "GET /api/v1/orders";
const CUSTOMERS = "GET /api/v1/customers";
const PRODUCTS = "GET /api/v1/catalog/products";

function open(path: string, permissions: string[]) {
  return renderPage(<SearchRoutes />, { path, route: "/search/*", permissions });
}

describe("the search page", () => {
  it("asks each kind for the trimmed text, five rows, and nothing else", async () => {
    const api = mockApi({
      [ORDERS]: () => page([order("confirmed")]),
      [CUSTOMERS]: () => page([baraka]),
      [PRODUCTS]: () => page([tea]),
    });
    open("/search?q=%20baraka%20", ALL);
    await screen.findByRole("link", { name: "SO-000098" });
    for (const route of [ORDERS, CUSTOMERS, PRODUCTS]) {
      expect(Object.fromEntries(api.to(route)[0]?.url.searchParams ?? [])).toEqual({
        q: "baraka",
        limit: "5",
        offset: "0",
      });
    }
    expect(screen.getByRole("heading", { level: 1, name: 'Results for "baraka"' })).toBeInTheDocument();
  });

  it("shows each kind's rows with their links, stamps and switched-off words", async () => {
    mockApi({
      [ORDERS]: () => page([order("confirmed", 98), order("draft", 99), order("cancelled", 97)]),
      [CUSTOMERS]: () => page([baraka, closed]),
      [PRODUCTS]: () => page([tea]),
    });
    open("/search?q=baraka", ALL);

    await screen.findByRole("link", { name: "SO-000098" });
    await screen.findByRole("link", { name: "Highland Black Tea 100g" });
    const orders = await screen.findByRole("table", { name: 'Orders matching "baraka"' });
    expect(within(orders).getByRole("link", { name: "SO-000098" })).toHaveAttribute(
      "href",
      `/orders/${ID(108)}`,
    );
    // The table also holds each stamp a second time, for a narrow screen.
    expect(within(orders).getAllByText("Confirmed").length).toBeGreaterThan(0);
    expect(within(orders).getAllByText("Draft").length).toBeGreaterThan(0);
    expect(within(orders).getAllByText("Cancelled").length).toBeGreaterThan(0);
    expect(within(orders).getAllByText("5,568.00")).toHaveLength(3);

    const customers = screen.getByRole("table", { name: 'Customers matching "baraka"' });
    expect(within(customers).getByRole("link", { name: "Baraka Cafe Ruiru" })).toHaveAttribute(
      "href",
      `/customers/${ID(3)}`,
    );
    // Only the switched-off customer says so, and in words.
    expect(within(customers).getAllByText("Switched off")).toHaveLength(1);
    expect(within(customers).getByText("Buruburu")).toBeInTheDocument();

    const products = screen.getByRole("table", { name: 'Products matching "baraka"' });
    expect(within(products).getByRole("link", { name: "Highland Black Tea 100g" })).toHaveAttribute(
      "href",
      `/catalog/products/${ID(4)}`,
    );
    expect(within(products).getByText("Carton, Packet")).toBeInTheDocument();
    // Every name and footer link is the shared link: set heavy, in carbon, underlined.
    for (const link of [
      within(customers).getByRole("link", { name: "Baraka Cafe Ruiru" }),
      within(products).getByRole("link", { name: "Highland Black Tea 100g" }),
      within(orders).getAllByRole("link", { name: "Baraka Supermarket Buruburu" })[0],
    ])
      expect(link).toHaveClass("font-semibold", "text-carbon", "underline", "rounded-sm");
  });

  it("gives the keyboard to the search box as the page opens, and keeps it there", async () => {
    mockApi({ [ORDERS]: () => page([]), [CUSTOMERS]: () => page([]), [PRODUCTS]: () => page([]) });
    open("/search", ALL);
    const box = await screen.findByRole("searchbox");
    await waitFor(() => expect(box).toHaveFocus());
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();
  });

  it("links to the full list with the API's count, or just opens it when everything is shown", async () => {
    mockApi({
      [ORDERS]: () => page([order("confirmed")], 104),
      [CUSTOMERS]: () => page([baraka], 1),
      [PRODUCTS]: () => page([]),
    });
    open("/search?q=bara%26ka", ALL);
    const all = await screen.findByRole("link", { name: "See all 104 orders" });
    expect(all).toHaveAttribute("href", "/orders?q=bara%26ka");
    // The lists open on the records in use; the search counted the switched-off ones too.
    expect(screen.getByRole("link", { name: "Open in Customers" })).toHaveAttribute(
      "href",
      "/customers?q=bara%26ka&state=all",
    );
    // A panel with nothing says so, and has no way on.
    expect(await screen.findByText('No products match "bara&ka"')).toBeInTheDocument();
    expect(all).toHaveAttribute("href", "/orders?q=bara%26ka");
    expect(screen.queryByRole("link", { name: /Products$/ })).not.toBeInTheDocument();
  });

  it("asks only for the kinds the role may see, and leaves the other panels out", async () => {
    const api = mockApi({ [PRODUCTS]: () => page([tea]) });
    open("/search?q=tea", ["catalog.view"]);
    await screen.findByRole("link", { name: "Highland Black Tea 100g" });
    expect(api.calls.map((call) => call.url.pathname)).toEqual(["/api/v1/catalog/products"]);
    expect(screen.queryByRole("heading", { name: "Orders" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Customers" })).not.toBeInTheDocument();
  });

  it("says nothing was found once, and only about what the role could see", async () => {
    mockApi({ [PRODUCTS]: () => page([]) });
    open("/search?q=zzz", ["catalog.view"]);
    expect(await screen.findByText('No results for "zzz"')).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("keeps the other panels when one has nothing", async () => {
    mockApi({ [ORDERS]: () => page([]), [CUSTOMERS]: () => page([baraka]), [PRODUCTS]: () => page([]) });
    open("/search?q=baraka", ALL);
    expect(await screen.findByText('No orders match "baraka"')).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Baraka Supermarket Buruburu" })).toBeInTheDocument();
    expect(screen.queryByText('No results for "baraka"')).not.toBeInTheDocument();
  });

  it("makes no calls without text, and invites a search", async () => {
    const api = mockApi({});
    const first = open("/search", ALL);
    expect(await screen.findByText("Search Tandaza")).toBeInTheDocument();
    // The box takes the keyboard when the page opens: it is the page's whole purpose.
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search orders, customers, products" })).toHaveFocus(),
    );
    first.unmount();
    open("/search?q=%20%20", ALL);
    expect(await screen.findByText("Search Tandaza")).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it("makes no calls and says so when the role sees none of the three", async () => {
    const api = mockApi({});
    open("/search?q=tea", ["inventory.view"]);
    expect(await screen.findByText("Nothing to search")).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it("shows a refusal on its own panel, with no retry, and the others as usual", async () => {
    mockApi({
      [ORDERS]: () => refusal(403, "forbidden", "Your role does not allow this (orders.view)."),
      [CUSTOMERS]: () => page([baraka]),
      [PRODUCTS]: () => page([]),
    });
    open("/search?q=baraka", ALL);
    expect(await screen.findByText("Your role does not allow this (orders.view).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Baraka Supermarket Buruburu" })).toBeInTheDocument();
  });

  it("offers to try again for a failed panel, and asks that kind only", async () => {
    let fail = true;
    const api = mockApi({
      [ORDERS]: () =>
        fail ? refusal(500, "server_error", "Something went wrong on our side.") : page([order("confirmed")]),
      [CUSTOMERS]: () => page([baraka]),
      [PRODUCTS]: () => page([]),
    });
    open("/search?q=baraka", ALL);
    const again = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    await userEvent.click(again);
    expect(await screen.findByRole("link", { name: "SO-000098" })).toBeInTheDocument();
    expect(api.to(CUSTOMERS)).toHaveLength(1);
  }, 15_000);

  it("a failed panel is not counted as empty", async () => {
    mockApi({
      [ORDERS]: () => refusal(500, "server_error", "Something went wrong on our side."),
      [CUSTOMERS]: () => page([]),
      [PRODUCTS]: () => page([]),
    });
    open("/search?q=zzz", ALL);
    expect(await screen.findByText('No customers match "zzz"')).toBeInTheDocument();
    expect(screen.queryByText('No results for "zzz"')).not.toBeInTheDocument();
  }, 15_000);

  it("takes a text longer than the API does as no search: the invitation, no request, the title Search", async () => {
    const api = mockApi({});
    open(`/search?q=${"a".repeat(101)}`, ALL);
    expect(await screen.findByText("Search Tandaza")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Search" })).toBeInTheDocument();
    expect(document.title).toBe("Search \u00b7 Tandaza");
    expect(screen.getByRole("searchbox", { name: "Search orders, customers, products" })).toHaveValue("");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it("takes a text of exactly the length the API takes as a search", async () => {
    const api = mockApi({
      [ORDERS]: () => page([]),
      [CUSTOMERS]: () => page([]),
      [PRODUCTS]: () => page([]),
    });
    open(`/search?q=${"a".repeat(100)}`, ALL);
    await screen.findByText(`No results for "${"a".repeat(100)}"`);
    expect(api.to(ORDERS)[0]?.url.searchParams.get("q")).toBe("a".repeat(100));
  });

  it("puts new text in the address as a new step, so Back returns to the last search", async () => {
    mockApi({ [PRODUCTS]: () => page([tea]) });
    const { router } = open("/search?q=tea", ["catalog.view"]);
    await screen.findByRole("link", { name: "Highland Black Tea 100g" });

    const box = screen.getByRole("searchbox", { name: "Search products" });
    expect(box).toHaveValue("tea");
    expect(box).toHaveAttribute("maxlength", "100");
    await userEvent.clear(box);
    await userEvent.type(box, "coffee");
    await screen.findByRole("heading", { name: 'Results for "coffee"' });
    expect(router.state.location.search).toBe("?q=coffee");

    await router.navigate(-1);
    expect(await screen.findByRole("heading", { name: 'Results for "tea"' })).toBeInTheDocument();
  });

  it("marks a switched-off product in words, as it does a customer", async () => {
    mockApi({
      [PRODUCTS]: () =>
        page([
          { ...tea, is_active: false },
          { ...tea, id: ID(40), name: "Kenya Tea 50g" },
        ]),
    });
    open("/search?q=tea", ["catalog.view"]);
    await screen.findByRole("link", { name: "Kenya Tea 50g" });
    const products = screen.getByRole("table", { name: 'Products matching "tea"' });
    expect(within(products).getAllByText("Switched off")).toHaveLength(1);
  });

  it("opens the lists of customers and products with the switched-off ones too, so the counts agree", async () => {
    mockApi({
      [ORDERS]: () => page([order("confirmed")], 9),
      [CUSTOMERS]: () => page([baraka], 8),
      [PRODUCTS]: () => page([tea], 7),
    });
    open("/search?q=baraka", ALL);
    expect(await screen.findByRole("link", { name: "See all 9 orders" })).toHaveAttribute(
      "href",
      "/orders?q=baraka",
    );
    expect(screen.getByRole("link", { name: "See all 8 customers" })).toHaveAttribute(
      "href",
      "/customers?q=baraka&state=all",
    );
    expect(screen.getByRole("link", { name: "See all 7 products" })).toHaveAttribute(
      "href",
      "/catalog/products?q=baraka&state=all",
    );
  });

  it("links an order's customer only for a role that may open customers", async () => {
    mockApi({ [ORDERS]: () => page([order("confirmed")]), [CUSTOMERS]: () => page([]) });
    const first = open("/search?q=baraka", ["orders.view", "customers.view"]);
    await screen.findByRole("link", { name: "SO-000098" });
    const orders = screen.getByRole("table", { name: 'Orders matching "baraka"' });
    expect(within(orders).getAllByRole("link", { name: "Baraka Supermarket Buruburu" })[0]).toHaveAttribute(
      "href",
      `/customers/${ID(1)}`,
    );
    first.unmount();
    mockApi({ [ORDERS]: () => page([order("confirmed")]) });
    open("/search?q=baraka", ["orders.view"]);
    await screen.findByRole("link", { name: "SO-000098" });
    const plain = screen.getByRole("table", { name: 'Orders matching "baraka"' });
    expect(
      within(plain).queryByRole("link", { name: "Baraka Supermarket Buruburu" }),
    ).not.toBeInTheDocument();
  });

  it("names only the kinds the role may see in its field and its invitation", async () => {
    mockApi({});
    open("/search", ["catalog.view"]);
    expect(await screen.findByRole("searchbox", { name: "Search products" })).toHaveAttribute(
      "placeholder",
      "Name or SKU",
    );
    expect(screen.getByText("Type a product's name or SKU.")).toBeInTheDocument();
    expect(screen.queryByText(/order|customer/i, { selector: "p" })).not.toBeInTheDocument();
  });

  it("shows three rows of the table's shape while a panel loads", async () => {
    mockApi({ [PRODUCTS]: () => new Promise(() => {}) });
    open("/search?q=tea", ["catalog.view"]);
    const products = await screen.findByRole("table", { name: 'Products matching "tea"' });
    expect(within(products).getAllByRole("row")).toHaveLength(1 + 3);
  });

  it("sets nothing by hand on the field: the length limit comes from the search box", async () => {
    mockApi({});
    open("/search", ALL);
    const box = await screen.findByRole("searchbox", { name: "Search orders, customers, products" });
    expect(box).toHaveAttribute("maxlength", "100");
  });
});
