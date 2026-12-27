import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, refusal, renderPage } from "@/test/app";
import { notify } from "@/ui";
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
    { id: CARTON, name: "Carton", factor: "48.000", sold: false, is_base: false },
    { id: PACKET, name: "Packet", factor: "1.000", sold: false, is_base: true },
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

/** The page opened in a company that keeps its books in another currency (the test kit's is shillings). */
function openIn(currency: string, path: string, permissions: string[]) {
  return renderPage(<CatalogRoutes />, { path, route: "/catalog/*", permissions, currency });
}

describe("the list of products", () => {
  it("asks the API for what the address says, and shows packs and tax rate", async () => {
    const api = mockApi({ ...categories, "GET /api/v1/catalog/products": () => page([product]) });
    open(`/catalog/products?q=tea&category=${TEA}&state=off&page=2`, VIEW);

    const row = (await screen.findByRole("link", { name: product.name })).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("Carton, Packet")).toBeInTheDocument();
    expect(within(row).getByText("16")).toBeInTheDocument();
    expect(Object.fromEntries(api.to("GET /api/v1/catalog/products")[0]?.url.searchParams ?? [])).toEqual({
      q: "tea",
      category_id: TEA,
      is_active: "false",
      limit: "25",
      offset: "25",
    });
  });

  it("sends no category or state the address holds that is not one, shows the defaults and counts none", async () => {
    const api = mockApi({ ...categories, "GET /api/v1/catalog/products": () => page([product]) });
    open("/catalog/products?category=abc&state=zzz", VIEW);
    await screen.findByRole("link", { name: product.name });
    const sent = Object.fromEntries(api.to("GET /api/v1/catalog/products")[0]?.url.searchParams ?? []);
    expect(sent).not.toHaveProperty("category_id");
    expect(sent.is_active).toBe("true");
    expect(screen.getByLabelText("Category")).toHaveValue("");
    expect(screen.getByLabelText("State")).toHaveValue("active");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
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
    await userEvent.type(screen.getAllByLabelText("Holds")[1] as HTMLElement, "12");
    await userEvent.click(screen.getByRole("button", { name: "Add product" }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/catalog/products/55555555-5555-4555-8555-555555555555"),
    );
    expect(api.to("POST /api/v1/catalog/products")[0]?.body).toEqual({
      sku: "T-1",
      name: "Test tea",
      category_id: null,
      units: [
        { name: "Packet", factor: "1" },
        { name: "Carton", factor: "12" },
      ],
    });
  });

  it("sends the tax rate only when one was typed, and the API puts the usual one otherwise", async () => {
    const api = mockApi({ ...categories, "POST /api/v1/catalog/products": () => product });
    open("/catalog/products/new", MANAGE);
    const tax = await screen.findByLabelText(/^Tax rate/);
    expect(tax).toHaveValue("");
    await userEvent.type(screen.getByLabelText("SKU"), "T-2");
    await userEvent.type(screen.getByLabelText("Name"), "Zero tea");
    await userEvent.type(tax, "0");
    await userEvent.click(screen.getByRole("button", { name: "Add product" }));
    await waitFor(() => expect(api.to("POST /api/v1/catalog/products")).toHaveLength(1));
    expect(api.to("POST /api/v1/catalog/products")[0]?.body).toMatchObject({ tax_rate: "0" });
  });

  it("says so under the fields when the categories cannot be read, and asks again from Try again", async () => {
    let fail = true;
    const api = mockApi({
      "GET /api/v1/catalog/categories": () =>
        fail
          ? refusal(500, "server_error", "The server had a problem.")
          : categories["GET /api/v1/catalog/categories"](),
    });
    open("/catalog/products/new", MANAGE);

    const said = await screen.findByRole("alert");
    expect(said).toHaveTextContent("The categories could not be loaded. The server had a problem.");
    // On a line under the field, not the block that fills an empty panel.
    expect(said).not.toHaveClass("py-10");
    // The rest of the form is there to be filled in: a product may have no category.
    expect(screen.getByLabelText("SKU")).toBeEnabled();

    fail = false;
    await userEvent.click(within(said).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(api.to("GET /api/v1/catalog/categories")).toHaveLength(2);
  });

  it("offers no way to ask again for categories the API refused, which it would refuse again", async () => {
    mockApi({
      "GET /api/v1/catalog/categories": () => refusal(403, "forbidden", "Your role does not allow this."),
    });
    open("/catalog/products/new", MANAGE);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The categories could not be loaded. Your role does not allow this.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("asks again for the categories when the API says the one chosen is gone", async () => {
    const api = mockApi({
      ...categories,
      "POST /api/v1/catalog/products": () =>
        refusal(422, "unknown_reference", "That category does not exist.", [
          { field: "category_id", message: "That category does not exist." },
        ]),
    });
    open("/catalog/products/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("SKU"), "T-3");
    await userEvent.type(screen.getByLabelText("Name"), "Tea");
    await userEvent.click(screen.getByRole("button", { name: "Add product" }));
    await screen.findByText("That category does not exist.");
    await waitFor(() => expect(api.to("GET /api/v1/catalog/categories").length).toBeGreaterThan(1));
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

  it.each(["/catalog/products/new", "/catalog/categories/new", "/catalog/price-lists/new"])(
    "is a page a role without catalog.manage cannot open: %s",
    async (path) => {
      const api = mockApi({});
      open(path, VIEW);
      expect(
        await screen.findByRole("heading", { name: "Your role cannot open this page" }),
      ).toBeInTheDocument();
      expect(api.calls).toHaveLength(0);
    },
  );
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
    await userEvent.type(screen.getAllByLabelText(/^Holds/)[0] as HTMLElement, "24");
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

  it("takes the pack the API marks as the smallest, wherever it is and whatever its size", async () => {
    const sachets = {
      ...product,
      units: [
        { id: CARTON, name: "Carton", factor: "12.000", sold: false, is_base: false },
        { id: PACKET, name: "Sachet", factor: "6.000", sold: false, is_base: true },
      ],
    };
    mockApi({ ...routes, [`GET /api/v1/catalog/products/${PRODUCT}`]: () => sachets });
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    await screen.findByRole("heading", { name: product.name });
    expect(screen.getByRole("button", { name: "Remove Carton pack" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Sachet pack" })).not.toBeInTheDocument();
    // A pack's size is said in the smallest pack's name, in a column headed Holds.
    const packs = within(screen.getByRole("table", { name: "Packs of this product" }));
    expect(packs.getByRole("columnheader", { name: "Holds" })).toBeInTheDocument();
    const cartonRow = screen.getByRole("row", { name: /Carton/ });
    expect(cartonRow).toHaveTextContent("12 sachets");
    await userEvent.click(screen.getByRole("button", { name: "Change Sachet pack" }));
    expect(screen.queryByLabelText(/^Holds/)).not.toBeInTheDocument();
  });

  it("counts each price's size in the pack the API marks as the smallest, wherever it is and whatever its size", async () => {
    const sachets = {
      ...product,
      units: [
        { id: CARTON, name: "Carton", factor: "12.000", sold: false, is_base: false },
        { id: PACKET, name: "Sachet", factor: "6.000", sold: false, is_base: true },
      ],
    };
    mockApi({
      ...routes,
      [`GET /api/v1/catalog/products/${PRODUCT}`]: () => sachets,
      [`GET /api/v1/catalog/products/${PRODUCT}/prices`]: () => [
        {
          price_list: standard,
          product_unit_id: CARTON,
          unit_name: "Carton",
          factor: "12.000",
          price: "700.00",
        },
      ],
    });
    open(`/catalog/products/${PRODUCT}`, VIEW);
    const table = await screen.findByRole("table", { name: "Prices of this product on every price list" });
    expect(await within(table).findByText("700.00")).toBeInTheDocument();
    expect(within(table).getByRole("row", { name: /Carton/ })).toHaveTextContent("12 sachets");
  });

  it("asks for a pack's size without saying when it can be changed, leaving that to the API", async () => {
    mockApi(routes);
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    expect(await screen.findAllByLabelText(/^Holds/)).toHaveLength(1);
    expect(screen.getByLabelText(/^Holds/)).toHaveAccessibleDescription(
      "How many of the smallest pack this pack holds.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Change Carton pack" }));
    expect(screen.getByLabelText(/^Holds/)).toHaveAccessibleDescription(
      "How many of the smallest pack this pack holds.",
    );
  });

  it("says what Active is for, without saying what the API will refuse", async () => {
    mockApi(routes);
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    expect(await screen.findByLabelText("Active")).toHaveAccessibleDescription(
      "Untick to stop it being sold.",
    );
  });

  it("does not tell a viewer that a pack is sold", async () => {
    mockApi({ ...routes, [`GET /api/v1/catalog/products/${PRODUCT}`]: () => sold });
    open(`/catalog/products/${PRODUCT}`, VIEW);
    await screen.findByRole("heading", { name: product.name });
    expect(screen.queryByText(/Sold, so its size is fixed/)).not.toBeInTheDocument();
  });

  describe("removing a pack", () => {
    const refused = () => refusal(409, "conflict", "This pack is used by a price list that is in use.");

    it("closes the dialog and says so when it is removed", async () => {
      const done = vi.spyOn(notify, "done");
      const api = mockApi({
        ...routes,
        [`DELETE /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: () => undefined,
      });
      open(`/catalog/products/${PRODUCT}`, MANAGE);
      await userEvent.click(await screen.findByRole("button", { name: "Remove Carton pack" }));
      const dialog = screen.getByRole("dialog");
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove pack" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(api.calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
      expect(done).toHaveBeenCalledWith("Carton pack removed");
    });

    it("stays open with the API's sentence inside it, still offering to remove, when it is refused", async () => {
      const problem = vi.spyOn(notify, "problem");
      mockApi({
        ...routes,
        [`DELETE /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: refused,
      });
      open(`/catalog/products/${PRODUCT}`, MANAGE);
      await userEvent.click(await screen.findByRole("button", { name: "Remove Carton pack" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove pack" }));
      const dialog = screen.getByRole("dialog");
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "This pack is used by a price list that is in use.",
      );
      expect(within(dialog).getByRole("button", { name: "Remove pack" })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Keep it" })).toBeInTheDocument();
      expect(problem).not.toHaveBeenCalled();
    });

    it("offers only Close, beside the sentence, when the pack has since been sold", async () => {
      let reads = 0;
      mockApi({
        ...routes,
        [`GET /api/v1/catalog/products/${PRODUCT}`]: () => {
          reads += 1;
          return reads === 1 ? product : sold;
        },
        [`DELETE /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: () =>
          refusal(409, "conflict", "This pack has been sold, so it cannot be removed."),
      });
      open(`/catalog/products/${PRODUCT}`, MANAGE);
      await userEvent.click(await screen.findByRole("button", { name: "Remove Carton pack" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove pack" }));
      const dialog = screen.getByRole("dialog");
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "This pack has been sold, so it cannot be removed.",
      );
      await waitFor(() =>
        expect(within(dialog).queryByRole("button", { name: "Remove pack" })).not.toBeInTheDocument(),
      );
      expect(within(dialog).queryByRole("button", { name: "Keep it" })).not.toBeInTheDocument();
      expect(within(dialog).getAllByRole("button", { name: "Close" })).toHaveLength(1);
      expect(within(dialog).getByRole("alert")).toBeInTheDocument();
    });

    it("does not carry a refusal over to the next pack asked about", async () => {
      mockApi({
        ...routes,
        [`DELETE /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: refused,
      });
      open(`/catalog/products/${PRODUCT}`, MANAGE);
      await userEvent.click(await screen.findByRole("button", { name: "Remove Carton pack" }));
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove pack" }));
      await within(screen.getByRole("dialog")).findByRole("alert");
      await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Keep it" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await userEvent.click(screen.getByRole("button", { name: "Remove Carton pack" }));
      expect(within(screen.getByRole("dialog")).queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  const sold = {
    ...product,
    units: [
      { id: CARTON, name: "Carton", factor: "48.000", sold: true, is_base: false },
      { id: PACKET, name: "Packet", factor: "1.000", sold: true, is_base: true },
    ],
  };

  it("offers a sold pack to be renamed only: no Remove, no size, and says why", async () => {
    const api = mockApi({
      ...routes,
      [`GET /api/v1/catalog/products/${PRODUCT}`]: () => sold,
      [`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: () => sold,
    });
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    await screen.findByRole("heading", { name: product.name });
    expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("Sold, so its size is fixed")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Rename Carton pack" }));
    expect(screen.getByRole("heading", { name: "Change the Carton pack" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Holds/)).not.toBeInTheDocument();
    expect(screen.getByText("Sold, so its size is fixed.")).toBeInTheDocument();
    const name = screen.getByLabelText("Pack name");
    await userEvent.clear(name);
    await userEvent.type(name, "Case");
    await userEvent.click(screen.getByRole("button", { name: "Save pack" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`)).toHaveLength(1),
    );
    expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`)[0]?.body).toEqual({
      name: "Case",
    });
  });

  it("sends only the size when only the size of a pack that was never sold was changed", async () => {
    const api = mockApi({
      ...routes,
      [`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: () => product,
    });
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Change Carton pack" }));
    const size = screen.getAllByLabelText(/^Holds/)[0] as HTMLElement;
    await userEvent.clear(size);
    await userEvent.type(size, "24");
    await userEvent.click(screen.getByRole("button", { name: "Save pack" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`)).toHaveLength(1),
    );
    expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`)[0]?.body).toEqual({
      factor: "24",
    });
  });

  it("sends only the name when a pack is renamed", async () => {
    const api = mockApi({
      ...routes,
      [`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`]: () => product,
    });
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Change Carton pack" }));
    const name = screen.getByLabelText("Pack name");
    await userEvent.clear(name);
    await userEvent.type(name, "Case");
    await userEvent.click(screen.getByRole("button", { name: "Save pack" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`)).toHaveLength(1),
    );
    expect(api.to(`PATCH /api/v1/catalog/products/${PRODUCT}/units/${CARTON}`)[0]?.body).toEqual({
      name: "Case",
    });
  });

  it("writes None for a product with no category, and names the currency once, not on each price", async () => {
    mockApi({
      ...routes,
      [`GET /api/v1/catalog/products/${PRODUCT}`]: () => ({ ...product, category: null, category_id: null }),
    });
    open(`/catalog/products/${PRODUCT}`, VIEW);
    expect(await screen.findByText("None")).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Prices of this product on every price list" });
    expect(within(table).getByText("62.00")).toBeInTheDocument();
    // The currency is a column of its own (the list's), not a suffix on each figure.
    expect(within(table).getByRole("columnheader", { name: "Currency" })).toBeInTheDocument();
    expect(within(table).getByText("62.00").parentElement?.textContent).toBe("62.00");
  });

  it("links a price list with the SKU search for a manager, and plainly for a viewer", async () => {
    mockApi(routes);
    const viewer = open(`/catalog/products/${PRODUCT}`, VIEW);
    const plain = await screen.findAllByRole("link", { name: "Standard" });
    expect(plain[0]).toHaveAttribute("href", `/catalog/price-lists/${LIST}`);
    viewer.unmount();
    open(`/catalog/products/${PRODUCT}`, MANAGE);
    const manager = await screen.findAllByRole("link", { name: "Standard" });
    expect(manager[0]).toHaveAttribute("href", `/catalog/price-lists/${LIST}?q=TEA-BLK-100`);
  });

  it("shows a switched-off product as switched off in the heading's details", async () => {
    mockApi({
      ...routes,
      [`GET /api/v1/catalog/products/${PRODUCT}`]: () => ({ ...product, is_active: false }),
    });
    open(`/catalog/products/${PRODUCT}`, VIEW);
    await screen.findByRole("heading", { name: product.name });
    expect(screen.getAllByText("Switched off").length).toBeGreaterThan(0);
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

  it("takes a state the address holds that is not one as the default, so an empty list is not 'no match'", async () => {
    const api = mockApi({ "GET /api/v1/catalog/categories": () => page([]) });
    open("/catalog/categories?state=zzz", MANAGE);
    expect(await screen.findByText("No categories yet")).toBeInTheDocument();
    expect(api.to("GET /api/v1/catalog/categories")[0]?.url.searchParams.get("is_active")).toBe("true");
    expect(screen.getByLabelText("State")).toHaveValue("active");
  });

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

  it("offers no Make default for a list that is switched off", async () => {
    mockApi({
      "GET /api/v1/catalog/price-lists": () => [standard, { ...wholesale, is_active: false }],
    });
    open("/catalog/price-lists", MANAGE);
    await screen.findByRole("link", { name: "Wholesale" });
    expect(screen.queryByRole("button", { name: /Make default/ })).not.toBeInTheDocument();
  });

  it("sends no state the address holds that is not one, and shows every list, so an empty one is not 'no match'", async () => {
    const api = mockApi({ "GET /api/v1/catalog/price-lists": () => [standard, wholesale] });
    const first = open("/catalog/price-lists?state=zzz", MANAGE);
    await screen.findByRole("link", { name: "Wholesale" });
    expect(api.to("GET /api/v1/catalog/price-lists")[0]?.url.searchParams.has("is_active")).toBe(false);
    expect(screen.getByLabelText("State")).toHaveValue("all");
    first.unmount();

    mockApi({ "GET /api/v1/catalog/price-lists": () => [] });
    open("/catalog/price-lists?state=zzz", MANAGE);
    expect(await screen.findByText("No price lists yet")).toBeInTheDocument();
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
    expect(await screen.findByRole("note")).toHaveTextContent(
      "No price list is the default. Make one the default: it gives the prices for every customer who has no list of their own.",
    );
    manager.unmount();
    open("/catalog/price-lists", VIEW);
    await screen.findByRole("link", { name: "Wholesale" });
    expect(screen.queryByText(/No price list is the default/)).not.toBeInTheDocument();
  });

  it("does not say no list is the default while a search hides the default list", async () => {
    mockApi({
      "GET /api/v1/catalog/price-lists": (call) =>
        call.url.searchParams.get("q") ? [wholesale] : [standard, wholesale],
    });
    open("/catalog/price-lists?q=whole", MANAGE);
    await screen.findByRole("link", { name: "Wholesale" });
    expect(screen.queryByText(/No price list is the default/)).not.toBeInTheDocument();
  });

  it("writes the company's currency the way the rest of the app does", async () => {
    mockApi({ "GET /api/v1/catalog/price-lists": () => [standard] });
    open("/catalog/price-lists", VIEW);
    await screen.findByRole("link", { name: "Standard" });
    expect(within(screen.getByRole("table")).getByText("KSh")).toBeInTheDocument();
  });

  it("writes another currency by its short form where it has one, and by its code where it has none", async () => {
    mockApi({
      "GET /api/v1/catalog/price-lists": () => [
        { ...standard, currency: "UGX" },
        { ...standard, id: "33333333-3333-4333-8333-333333333333", name: "Export", currency: "EUR" },
      ],
    });
    open("/catalog/price-lists", VIEW);
    await screen.findByRole("link", { name: "Export" });
    const table = within(screen.getByRole("table"));
    expect(table.getByText("USh")).toBeInTheDocument();
    expect(table.getByText("EUR")).toBeInTheDocument();
  });

  it("starts a new list in the company's own currency, and asks for the code in plain words", async () => {
    mockApi({});
    open("/catalog/price-lists/new", MANAGE);
    const currency = await screen.findByLabelText("Currency");
    expect(currency).toHaveValue("KES");
    expect(currency).toHaveAccessibleDescription(/three-letter code/);
    expect(currency).not.toHaveAccessibleDescription(/ISO/);
  });

  it("starts a new list in a company's own currency whatever it is, and sends that", async () => {
    const api = mockApi({ "POST /api/v1/catalog/price-lists": () => ({ ...wholesale, currency: "UGX" }) });
    openIn("UGX", "/catalog/price-lists/new", MANAGE);
    expect(await screen.findByLabelText("Currency")).toHaveValue("UGX");
    await userEvent.type(screen.getByLabelText("Name"), "Wholesale");
    await userEvent.click(screen.getByRole("button", { name: "Add price list" }));
    await waitFor(() => expect(api.to("POST /api/v1/catalog/price-lists")).toHaveLength(1));
    expect(api.to("POST /api/v1/catalog/price-lists")[0]?.body).toMatchObject({ currency: "UGX" });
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

  it("sends no Show the address holds that is not one, and counts none, so an empty list is not 'no match'", async () => {
    const api = mockApi(routes);
    const first = open(`/catalog/price-lists/${LIST}?show=zzz`, VIEW);
    await screen.findByText("62.00");
    expect(api.to(`GET /api/v1/catalog/price-lists/${LIST}/prices`)[0]?.url.searchParams.has("priced")).toBe(
      false,
    );
    expect(screen.getByLabelText("Show")).toHaveValue("");
    first.unmount();

    mockApi({
      ...routes,
      [`GET /api/v1/catalog/price-lists/${LIST}/prices`]: () => ({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
      }),
    });
    open(`/catalog/price-lists/${LIST}?show=zzz`, VIEW);
    expect(await screen.findByText("No products on sale")).toBeInTheDocument();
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
      await screen.findByRole("button", { name: `Remove price ${product.name}, Packet` }),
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

  it("sends a price exactly as typed, trailing zero and all", async () => {
    const api = mockApi({ ...routes, [`PUT /api/v1/catalog/price-lists/${LIST}/prices`]: () => undefined });
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    await userEvent.type(await screen.findByLabelText(`Price for ${product.name}, Carton`), " 150.50 ");
    await userEvent.click(screen.getByRole("button", { name: "Save prices" }));
    await waitFor(() => expect(api.to(`PUT /api/v1/catalog/price-lists/${LIST}/prices`)).toHaveLength(1));
    expect(api.to(`PUT /api/v1/catalog/price-lists/${LIST}/prices`)[0]?.body).toEqual({
      prices: [{ product_unit_id: CARTON, price: "150.50" }],
    });
  });

  it("names the currency once, in the heading, the way the rest of the app does", async () => {
    mockApi(routes);
    open(`/catalog/price-lists/${LIST}`, VIEW);
    await screen.findByText("62.00");
    expect(screen.getByRole("columnheader", { name: "Price (KSh)" })).toBeInTheDocument();
    expect(screen.getByText("Prices in KSh, before tax")).toBeInTheDocument();
  });

  it("offers Make default on the list's own page only while the list is switched on", async () => {
    const wholesale = { ...standard, is_default: false };
    const on = mockApi({ ...routes, [`GET /api/v1/catalog/price-lists/${LIST}`]: () => wholesale });
    const first = open(`/catalog/price-lists/${LIST}`, MANAGE);
    expect(await screen.findByRole("button", { name: "Make default" })).toBeInTheDocument();
    first.unmount();
    expect(on.calls.length).toBeGreaterThan(0);

    mockApi({
      ...routes,
      [`GET /api/v1/catalog/price-lists/${LIST}`]: () => ({ ...wholesale, is_active: false }),
    });
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    await screen.findByRole("button", { name: "Save changes" });
    expect(screen.queryByRole("button", { name: "Make default" })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Switched off/).length).toBeGreaterThan(0);
  });

  it("sends only the name when a list is renamed", async () => {
    const api = mockApi({
      ...routes,
      [`PATCH /api/v1/catalog/price-lists/${LIST}`]: () => ({ ...standard, name: "Retail" }),
    });
    open(`/catalog/price-lists/${LIST}`, MANAGE);
    const name = await screen.findByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Retail");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.to(`PATCH /api/v1/catalog/price-lists/${LIST}`)).toHaveLength(1));
    expect(api.to(`PATCH /api/v1/catalog/price-lists/${LIST}`)[0]?.body).toEqual({ name: "Retail" });
  });

  describe("removing a price", () => {
    const remove = `DELETE /api/v1/catalog/price-lists/${LIST}/prices/${PACKET}`;
    const open_ = async () => {
      open(`/catalog/price-lists/${LIST}`, MANAGE);
      await userEvent.click(
        await screen.findByRole("button", { name: `Remove price ${product.name}, Packet` }),
      );
      return screen.getByRole("dialog");
    };

    it("closes the dialog and says so when it is removed", async () => {
      const done = vi.spyOn(notify, "done");
      mockApi({ ...routes, [remove]: () => undefined });
      const dialog = await open_();
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove price" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(done).toHaveBeenCalledWith(`Price removed from ${product.name}, Packet`);
    });

    it("stays open with the API's sentence inside it, still offering to remove, when it is refused", async () => {
      const problem = vi.spyOn(notify, "problem");
      mockApi({ ...routes, [remove]: () => refusal(409, "conflict", "That price is in use.") });
      const dialog = await open_();
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove price" }));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent("That price is in use.");
      expect(within(dialog).getByRole("button", { name: "Remove price" })).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Keep it" })).toBeInTheDocument();
      expect(problem).not.toHaveBeenCalled();
    });

    it("does not carry a refusal over to the next price asked about", async () => {
      mockApi({ ...routes, [remove]: () => refusal(409, "conflict", "That price is in use.") });
      const dialog = await open_();
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove price" }));
      await within(dialog).findByRole("alert");
      await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await userEvent.click(screen.getByRole("button", { name: `Remove price ${product.name}, Packet` }));
      expect(within(screen.getByRole("dialog")).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("offers only Close, beside the sentence, when someone else has removed the price first", async () => {
      let reads = 0;
      mockApi({
        ...routes,
        [`GET /api/v1/catalog/price-lists/${LIST}/prices`]: () => {
          reads += 1;
          return {
            items: reads === 1 ? rows : [price(PACKET, "Packet", null), price(CARTON, "Carton", null)],
            total: 2,
            limit: 50,
            offset: 0,
          };
        },
        [remove]: () => refusal(404, "not_found", "There is no price for this pack on this list."),
      });
      const dialog = await open_();
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove price" }));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "There is no price for this pack on this list.",
      );
      await waitFor(() =>
        expect(within(dialog).queryByRole("button", { name: "Remove price" })).not.toBeInTheDocument(),
      );
      expect(within(dialog).queryByRole("button", { name: "Keep it" })).not.toBeInTheDocument();
      expect(within(dialog).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    });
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
