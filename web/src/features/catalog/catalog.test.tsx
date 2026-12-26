import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, refusal, renderPage } from "@/test/app";
import CatalogRoutes from "./routes";

const VIEW = ["catalog.view"];
const MANAGE = ["catalog.view", "catalog.manage"];

const TEA = "33333333-3333-4333-8333-333333333333";
const PACKET = "44444444-4444-4444-8444-444444444441";
const CARTON = "44444444-4444-4444-8444-444444444442";
const PRODUCT = "11111111-1111-4111-8111-111111111111";
const LIST = "22222222-2222-4222-8222-222222222222";

const product = {
  id: PRODUCT,
  sku: "TEA-BLK-100",
  name: "Highland Black Tea 100g",
  category_id: TEA,
  category: { id: TEA, name: "Tea" },
  tax_rate: "16.00",
  is_active: true,
  units: [
    { id: PACKET, name: "Packet", factor: "1.000" },
    { id: CARTON, name: "Carton", factor: "48.000" },
  ],
};
const standard = { id: LIST, name: "Standard", currency: "KES", is_default: true, is_active: true };
const price = (unit: string, name: string, amount: string | null) => ({
  product_unit_id: unit,
  product_id: PRODUCT,
  sku: product.sku,
  product_name: product.name,
  unit_name: name,
  factor: "1.000",
  price: amount,
});
const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 25, offset: 0 });
const categories = {
  "GET /api/v1/catalog/categories": () => page([{ id: TEA, name: "Tea", is_active: true }]),
};

function open(path: string, permissions: string[]) {
  return renderPage(<CatalogRoutes />, { path, route: "/catalog/*", permissions });
}

describe("the list of products", () => {
  it("asks the API for what the address says, and shows packs and tax rate", async () => {
    const api = mockApi({ ...categories, "GET /api/v1/catalog/products": () => page([product]) });
    open(`/catalog/products?q=tea&category=${TEA}&state=off&page=2`, VIEW);

    const row = (await screen.findByRole("link", { name: product.name })).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("Packet, Carton")).toBeInTheDocument();
    expect(within(row).getByText("16.00")).toBeInTheDocument();
    expect(Object.fromEntries(api.to("GET /api/v1/catalog/products")[0]?.url.searchParams ?? [])).toEqual({
      q: "tea",
      category_id: TEA,
      is_active: "false",
      limit: "25",
      offset: "25",
    });
  });

  it("shows active products unless asked otherwise", async () => {
    const api = mockApi({ ...categories, "GET /api/v1/catalog/products": () => page([product]) });
    open("/catalog/products", VIEW);
    await screen.findByRole("link", { name: product.name });
    expect(api.to("GET /api/v1/catalog/products")[0]?.url.searchParams.get("is_active")).toBe("true");
  });

  it("offers adding only to a role that manages the catalog", async () => {
    mockApi({ ...categories, "GET /api/v1/catalog/products": () => page([product]) });
    const viewer = open("/catalog/products", VIEW);
    await screen.findByRole("link", { name: product.name });
    expect(screen.queryByRole("link", { name: "Add product" })).not.toBeInTheDocument();
    viewer.unmount();

    open("/catalog/products", MANAGE);
    expect(await screen.findByRole("link", { name: "Add product" })).toBeInTheDocument();
  });

  it("says there are none yet, or that none match", async () => {
    mockApi({ ...categories, "GET /api/v1/catalog/products": () => page([]) });
    const first = open("/catalog/products", VIEW);
    expect(await screen.findByText("No products yet")).toBeInTheDocument();
    expect(screen.getByText(/Ask an administrator to add them/)).toBeInTheDocument();
    first.unmount();
    open("/catalog/products?q=zzz", VIEW);
    expect(await screen.findByText("No products match")).toBeInTheDocument();
  });

  it("shows what the API said when it fails", async () => {
    mockApi({
      ...categories,
      "GET /api/v1/catalog/products": () => refusal(500, "server_error", "The server had a problem."),
    });
    open("/catalog/products", VIEW);
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, to a role without catalog.view", async () => {
    const api = mockApi({});
    open("/catalog/products", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("adding a product", () => {
  it("sends text as typed, no category as null, and goes to the new product", async () => {
    const api = mockApi({
      ...categories,
      "POST /api/v1/catalog/products": () => ({ ...product, id: "55555555-5555-4555-8555-555555555555" }),
    });
    const { router } = open("/catalog/products/new", MANAGE);

    await userEvent.type(await screen.findByLabelText("SKU"), " T-1 ");
    await userEvent.type(screen.getByLabelText("Name"), "Test tea");
    await userEvent.click(screen.getByRole("button", { name: "Add another pack" }));
    await userEvent.type(screen.getAllByLabelText("Pack name")[1] as HTMLElement, "Carton");
    await userEvent.type(screen.getAllByLabelText("Base units in pack")[1] as HTMLElement, "12");
    await userEvent.click(screen.getByRole("button", { name: "Add product" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/catalog/products/55555555-5555-4555-8555-555555555555"),
    );
    expect(api.to("POST /api/v1/catalog/products")[0]?.body).toEqual({
      sku: "T-1",
      name: "Test tea",
      category_id: null,
      tax_rate: "16.00",
      units: [
        { name: "Packet", factor: "1" },
        { name: "Carton", factor: "12" },
      ],
    });
  });

  it("shows the API's sentence beside the field it is about, and keeps what was typed", async () => {
    mockApi({
      ...categories,
      "POST /api/v1/catalog/products": () =>
        refusal(409, "already_exists", "Another product already has this sku.", [
          { field: "sku", message: "Another product already has this sku." },
        ]),
    });
    const { router } = open("/catalog/products/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("SKU"), "TEA-BLK-100");
    await userEvent.type(screen.getByLabelText("Name"), "Again");
    await userEvent.click(screen.getByRole("button", { name: "Add product" }));

    const sku = screen.getByLabelText("SKU");
    await waitFor(() => expect(sku).toHaveAccessibleDescription(/Another product already has this sku\./));
    expect(screen.getByLabelText("Name")).toHaveValue("Again");
    expect(router.state.location.pathname).toBe("/catalog/products/new");
  });

  it("is a page a role without catalog.manage cannot open", async () => {
    const api = mockApi({});
    open("/catalog/products/new", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("one product", () => {
  const routes = {
    ...categories,
    [`GET /api/v1/catalog/products/${PRODUCT}`]: () => product,
    [`GET /api/v1/catalog/products/${PRODUCT}/prices`]: () => [
      { price_list: standard, product_unit_id: PACKET, unit_name: "Packet", factor: "1.000", price: "62.00" },
      { price_list: standard, product_unit_id: CARTON, unit_name: "Carton", factor: "48.000", price: null },
    ],
  };

  it("is read-only for a viewer, and asks for no categories", async () => {
    const api = mockApi(routes);
    open(`/catalog/products/${PRODUCT}`, VIEW);
    expect(await screen.findByRole("heading", { name: product.name })).toBeInTheDocument();
    expect(await screen.findByText("62.00")).toBeInTheDocument();
    expect(screen.getByText("No price yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add pack" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.url.pathname === "/api/v1/catalog/categories")).toBe(false);
  });

  it("sends only the fields that changed", async () => {
    const api = mockApi({
      ...routes,
      [`PATCH /api/v1/catalog/products/${PRODUCT}`]: () => ({ ...product, tax_rate: "0.00" }),
    });
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    const tax = await screen.findByLabelText(/^Tax rate/);
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await userEvent.clear(tax);
    await userEvent.type(tax, "0.00");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}`)[0]?.body).toEqual({ tax_rate: "0.00" }),
    );
  });

  it("adds a pack, and says the API's sentence when it refuses", async () => {
    let refuse = true;
    const api = mockApi({
      ...routes,
      [`POST /api/v1/catalog/products/${PRODUCT}/units`]: () =>
        refuse ? refusal(422, "unprocessable", "This product already has a unit called 'Carton'.") : product,
    });
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    await userEvent.type(await screen.findByLabelText("Pack name"), "Carton");
    await userEvent.type(screen.getAllByLabelText(/^Base units in pack/)[0] as HTMLElement, "24");
    await userEvent.click(screen.getByRole("button", { name: "Add pack" }));
    expect(await screen.findByText("This product already has a unit called 'Carton'.")).toBeInTheDocument();
    refuse = false;
    await userEvent.click(screen.getByRole("button", { name: "Add pack" }));
    await waitFor(() => expect(api.to(`POST /api/v1/catalog/products/${PRODUCT}/units`)).toHaveLength(2));
    expect(api.to(`POST /api/v1/catalog/products/${PRODUCT}/units`)[1]?.body).toEqual({
      name: "Carton",
      factor: "24",
    });
  });

  it("does not offer to remove the base pack", async () => {
    mockApi(routes);
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    await screen.findByRole("heading", { name: product.name });
    expect(screen.getByRole("button", { name: "Remove Carton pack" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Packet pack" })).not.toBeInTheDocument();
  });

  it("says not found for a product the API does not know", async () => {
    mockApi({
      [`GET /api/v1/catalog/products/${PRODUCT}`]: () => refusal(404, "not_found", "Product not found."),
    });
    open(`/catalog/products/${PRODUCT}`, VIEW);
    expect(await screen.findByRole("heading", { name: "Product not found" })).toBeInTheDocument();
  });
});

describe("categories", () => {
  const tea = { id: TEA, name: "Tea", is_active: true };

  it("switches one off with one press and sends only that", async () => {
    const api = mockApi({
      "GET /api/v1/catalog/categories": () => page([tea]),
      [`PATCH /api/v1/catalog/categories/${TEA}`]: () => ({ ...tea, is_active: false }),
    });
    open("/catalog/categories", MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Switch off Tea" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/categories/${TEA}`)[0]?.body).toEqual({ is_active: false }),
    );
  });

  it("gives a viewer no way to change anything", async () => {
    mockApi({ "GET /api/v1/catalog/categories": () => page([tea]) });
    open("/catalog/categories", VIEW);
    await screen.findByText("Tea");
    expect(screen.queryByRole("button", { name: /Switch/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add category" })).not.toBeInTheDocument();
  });

  it("shows the API's sentence beside Name when a category already exists", async () => {
    mockApi({
      "POST /api/v1/catalog/categories": () =>
        refusal(409, "already_exists", "Another product categorie already has this name.", [
          { field: "name", message: "Another product categorie already has this name." },
        ]),
    });
    open("/catalog/categories/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), "Tea");
    await userEvent.click(screen.getByRole("button", { name: "Add category" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(/Another product categor/),
    );
  });

  it("sends only the changed fields when editing", async () => {
    const api = mockApi({
      [`GET /api/v1/catalog/categories/${TEA}`]: () => tea,
      [`PATCH /api/v1/catalog/categories/${TEA}`]: () => tea,
    });
    open(`/catalog/categories/${TEA}/edit`, MANAGE);
    await userEvent.click(await screen.findByLabelText("Active"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/categories/${TEA}`)[0]?.body).toEqual({ is_active: false }),
    );
  });
});

describe("price lists", () => {
  const wholesale = {
    id: "66666666-6666-4666-8666-666666666666",
    name: "Wholesale",
    currency: "KES",
    is_default: false,
    is_active: true,
  };

  it("offers Make default only to a manager, on a list that is not the default", async () => {
    const api = mockApi({
      "GET /api/v1/catalog/price-lists": () => [standard, wholesale],
      [`PATCH /api/v1/catalog/price-lists/${wholesale.id}`]: () => ({ ...wholesale, is_default: true }),
    });
    open("/catalog/price-lists", MANAGE);
    expect(await screen.findAllByRole("button", { name: /^Make default/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Make default Wholesale" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/price-lists/${wholesale.id}`)[0]?.body).toEqual({
        is_default: true,
      }),
    );
  });

  it("gives a viewer no actions", async () => {
    mockApi({ "GET /api/v1/catalog/price-lists": () => [standard, wholesale] });
    open("/catalog/price-lists", VIEW);
    await screen.findByRole("link", { name: "Wholesale" });
    expect(screen.queryByRole("button", { name: /Make default/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add price list" })).not.toBeInTheDocument();
  });

  it("says when no list is the default, to a manager only", async () => {
    mockApi({ "GET /api/v1/catalog/price-lists": () => [wholesale] });
    const manager = open("/catalog/price-lists", MANAGE);
    expect(await screen.findByText(/No list is the default/)).toBeInTheDocument();
    manager.unmount();
    open("/catalog/price-lists", VIEW);
    await screen.findByRole("link", { name: "Wholesale" });
    expect(screen.queryByText(/No list is the default/)).not.toBeInTheDocument();
  });

  it("sends a new list with the currency as typed and goes to it", async () => {
    const api = mockApi({ "POST /api/v1/catalog/price-lists": () => ({ ...wholesale }) });
    const { router } = open("/catalog/price-lists/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), "Wholesale");
    await userEvent.click(screen.getByLabelText("Make this the default list"));
    await userEvent.click(screen.getByRole("button", { name: "Add price list" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/catalog/price-lists/${wholesale.id}`));
    expect(api.to("POST /api/v1/catalog/price-lists")[0]?.body).toEqual({
      name: "Wholesale",
      currency: "KES",
      is_default: true,
    });
  });
});

describe("one price list", () => {
  const rows = [price(PACKET, "Packet", "62.00"), price(CARTON, "Carton", null)];
  const routes = {
    [`GET /api/v1/catalog/price-lists/${LIST}`]: () => standard,
    [`GET /api/v1/catalog/price-lists/${LIST}/prices`]: () => ({
      items: rows,
      total: 2,
      limit: 50,
      offset: 0,
    }),
  };

  it("asks for what the address says, 50 at a time", async () => {
    const api = mockApi(routes);
    open(`/catalog/price-lists/${LIST}?q=tea&show=waiting`, VIEW);
    await screen.findByText("62.00");
    expect(
      Object.fromEntries(api.to(`GET /api/v1/catalog/price-lists/${LIST}/prices`)[0]?.url.searchParams ?? []),
    ).toEqual({
      q: "tea",
      priced: "false",
      limit: "50",
      offset: "0",
    });
  });

  it("shows a viewer figures and words only: no inputs, no bar, no details", async () => {
    mockApi(routes);
    open(`/catalog/price-lists/${LIST}`, VIEW);
    expect(await screen.findByText("62.00")).toBeInTheDocument();
    expect(screen.getByText("No price yet")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Price for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove price/ })).not.toBeInTheDocument();
  });

  it("sends only the prices that were changed, as the text typed, and clears the bar", async () => {
    const api = mockApi({ ...routes, [`PUT /api/v1/catalog/price-lists/${LIST}/prices`]: () => undefined });
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    const carton = await screen.findByLabelText(`Price for ${product.name}, Carton`);
    expect(screen.queryByText(/not saved/)).not.toBeInTheDocument();
    await userEvent.type(carton, "2880.5");
    const packet = screen.getByLabelText(`Price for ${product.name}, Packet`);
    await userEvent.clear(packet);
    await userEvent.type(packet, "65");
    expect(screen.getByText("2 changes not saved")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save prices" }));
    await waitFor(() => expect(api.to(`PUT /api/v1/catalog/price-lists/${LIST}/prices`)).toHaveLength(1));
    expect(api.to(`PUT /api/v1/catalog/price-lists/${LIST}/prices`)[0]?.body).toEqual({
      prices: [
        { product_unit_id: CARTON, price: "2880.5" },
        { product_unit_id: PACKET, price: "65" },
      ],
    });
    await waitFor(() => expect(screen.queryByText(/not saved/)).not.toBeInTheDocument());
  });

  it("puts the stored price back when a priced cell is left empty, and sends nothing for it", async () => {
    mockApi(routes);
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    const packet = await screen.findByLabelText(`Price for ${product.name}, Packet`);
    await userEvent.clear(packet);
    await userEvent.tab();
    expect(packet).toHaveValue("62.00");
    expect(screen.queryByText(/not saved/)).not.toBeInTheDocument();
  });

  it("puts the API's message beside the refused price, and keeps every edit", async () => {
    mockApi({
      ...routes,
      [`PUT /api/v1/catalog/price-lists/${LIST}/prices`]: () =>
        refusal(422, "invalid_request", "Check the values.", [
          { field: "prices.1.price", message: "Use at most 2 decimal places." },
        ]),
    });
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    const carton = await screen.findByLabelText(`Price for ${product.name}, Carton`);
    await userEvent.type(carton, "10");
    const packet = screen.getByLabelText(`Price for ${product.name}, Packet`);
    await userEvent.clear(packet);
    await userEvent.type(packet, "12.345");
    await userEvent.click(screen.getByRole("button", { name: "Save prices" }));

    // The second price in the request is the packet's.
    await waitFor(() => expect(packet).toHaveAccessibleDescription(/Use at most 2 decimal places\./));
    expect(carton).not.toHaveAccessibleDescription(/decimal/);
    // Said once, beside its row: not again at the top of the form.
    expect(screen.getAllByText("Use at most 2 decimal places.")).toHaveLength(1);
    expect(carton).toHaveValue("10");
    expect(screen.getByText("2 changes not saved")).toBeInTheDocument();
  });

  it("counts typing back exactly what is stored as no change", async () => {
    mockApi(routes);
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    const packet = await screen.findByLabelText(`Price for ${product.name}, Packet`);
    await userEvent.type(packet, "1");
    expect(screen.getByText("1 change not saved")).toBeInTheDocument();
    await userEvent.type(packet, "{Backspace}");
    expect(screen.queryByText(/not saved/)).not.toBeInTheDocument();
  });

  it("discards edits with no request", async () => {
    const api = mockApi(routes);
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    await userEvent.type(await screen.findByLabelText(`Price for ${product.name}, Carton`), "5");
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByText(/not saved/)).not.toBeInTheDocument();
    expect(api.calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("removes a price only after a second look", async () => {
    const api = mockApi({
      ...routes,
      [`DELETE /api/v1/catalog/price-lists/${LIST}/prices/${PACKET}`]: () => undefined,
    });
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    await userEvent.click(
      await screen.findByRole("button", { name: `Remove price for ${product.name}, Packet` }),
    );
    expect(api.calls.filter((call) => call.method === "DELETE")).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Remove price" }));
    await waitFor(() => expect(api.calls.filter((call) => call.method === "DELETE")).toHaveLength(1));
  });

  it("says not found for a list the API does not know", async () => {
    mockApi({
      [`GET /api/v1/catalog/price-lists/${LIST}`]: () => refusal(404, "not_found", "Price list not found."),
    });
    open(`/catalog/price-lists/${LIST}`, VIEW);
    expect(await screen.findByRole("heading", { name: "Price list not found" })).toBeInTheDocument();
  });

  it("says nothing is waiting when the Waiting filter is empty", async () => {
    mockApi({
      ...routes,
      [`GET /api/v1/catalog/price-lists/${LIST}/prices`]: () => ({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      }),
    });
    open(`/catalog/price-lists/${LIST}?show=waiting`, VIEW);
    expect(await screen.findByText("Every pack has a price")).toBeInTheDocument();
  });
});
