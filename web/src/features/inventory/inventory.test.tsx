import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ProductRead, StockBalanceRead, StockEntryRead, WarehouseRead } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import { notify } from "@/ui";
import InventoryRoutes from "./routes";

const VIEW = ["inventory.view"];
const MANAGE = ["inventory.view", "inventory.manage", "catalog.view"];

const STORE = "11111111-1111-4111-8111-111111111111";
const VAN = "22222222-2222-4222-8222-222222222222";
const TEA = "33333333-3333-4333-8333-333333333333";
const PACKET = "44444444-4444-4444-8444-444444444444";
const CARTON = "55555555-5555-4555-8555-555555555555";

const store: WarehouseRead = {
  id: STORE,
  code: "MAIN",
  name: "Main store",
  kind: "warehouse",
  assigned_user: null,
  assigned_user_id: null,
  is_active: true,
};
const van: WarehouseRead = {
  id: VAN,
  code: "VAN1",
  name: "Van 1",
  kind: "van",
  assigned_user: { id: "66666666-6666-4666-8666-666666666666", full_name: "Kamau Njoroge" } as never,
  assigned_user_id: "66666666-6666-4666-8666-666666666666",
  is_active: true,
};
const oldVan: WarehouseRead = {
  ...van,
  id: "77777777-7777-4777-8777-777777777777",
  name: "Van 7",
  is_active: false,
};

const tea: ProductRead = {
  id: TEA,
  sku: "TEA-BLK-100",
  name: "Highland Black Tea 100g",
  is_active: true,
  tax_rate: "0.00",
  category: null,
  category_id: null,
  units: [
    { id: CARTON, name: "Carton", factor: "48.000", sold: false, is_base: false },
    { id: PACKET, name: "Packet", factor: "1.000", sold: false, is_base: true },
  ],
};

const balance = (change: Partial<StockBalanceRead> = {}): StockBalanceRead => ({
  warehouse_id: VAN,
  warehouse_name: "Van 1",
  product_id: TEA,
  product_name: tea.name,
  sku: tea.sku,
  quantity: "100.000",
  base_unit: "Packet",
  pack_unit: "Carton",
  pack_factor: "48.000",
  whole_packs: 2,
  loose: "4.000",
  low: false,
  ...change,
});

const entry = (change: Partial<StockEntryRead> = {}): StockEntryRead =>
  ({
    id: "88888888-8888-4888-8888-888888888888",
    occurred_at: "2026-12-20T09:30:00Z",
    warehouse: { id: VAN, code: "VAN1", name: "Van 1", kind: "van" },
    warehouse_id: VAN,
    product: { id: TEA, sku: tea.sku, name: tea.name },
    product_id: TEA,
    quantity: "-2.000",
    base_unit: "Packet",
    entry_type: "sale",
    reference_type: "order",
    reference_id: "99999999-9999-4999-8999-999999999999",
    reference_number: "SO-000127",
    document_number: null,
    note: null,
    created_by: { id: "a", full_name: "Mwende Mutua" },
    created_by_id: "a",
    ...change,
  }) as StockEntryRead;

const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 50, offset: 0 });
const lists = {
  "GET /api/v1/inventory/warehouses": () => page([store, van]),
};

function open(path: string, permissions: string[]) {
  return renderPage(<InventoryRoutes />, { path, route: "/inventory/*", permissions });
}

const asked = (call: { url: URL } | undefined) => Object.fromEntries(call?.url.searchParams ?? []);

describe("stock on hand", () => {
  it("asks for what the address says, fifty rows at a time, and sends no empty filter", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/balances": () => page([balance()]) });
    open(`/inventory/balances?q=tea&warehouse=${VAN}&zero=1&low=1&page=2`, VIEW);
    await screen.findByText(tea.name);
    expect(asked(api.to("GET /api/v1/inventory/balances")[0])).toEqual({
      q: "tea",
      warehouse_id: VAN,
      include_zero: "true",
      low_only: "true",
      limit: "50",
      offset: "50",
    });
  });

  it("clears every filter at once, the search included", async () => {
    mockApi({ ...lists, "GET /api/v1/inventory/balances": () => page([balance()]) });
    const { router } = open(`/inventory/balances?q=tea&warehouse=${VAN}&product=${TEA}&zero=1&low=1`, VIEW);
    await screen.findByText(tea.name);
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("sends no filter the address holds that is not of the shape, shows none and counts none", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/balances": () => page([balance()]) });
    open("/inventory/balances?warehouse=zzz&product=abc&zero=2&low=yes", VIEW);
    await screen.findByText(tea.name);
    expect(asked(api.to("GET /api/v1/inventory/balances")[0])).toEqual({ limit: "50", offset: "0" });
    expect(screen.getByLabelText("Warehouse")).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "Show products with none left" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Running low only" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Product: / })).not.toBeInTheDocument();
  });

  it("shows the API's own split into packs, and tints a row that is running low and stamps it LOW", async () => {
    mockApi({
      ...lists,
      "GET /api/v1/inventory/balances": () =>
        page([balance({ low: true }), balance({ product_id: "x", product_name: "Plain Tea", low: false })]),
    });
    open("/inventory/balances", VIEW);
    const low = (await screen.findByText(tea.name)).closest("tr");
    const plain = screen.getByText("Plain Tea").closest("tr");
    if (!low || !plain) throw new Error("no rows");
    expect(low).toHaveTextContent("2 cartons, 4 packets");
    expect(low).toHaveTextContent("1 carton = 48 packets");
    expect(within(low).getByText("Low")).toBeInTheDocument();
    expect(low.className).toContain("bg-copy-yellow");
    expect(within(plain).queryByText("Low")).not.toBeInTheDocument();
    expect(plain.className).not.toContain("bg-copy-yellow");
  });

  it("offers receiving and moving only to a role that manages stock, carrying the warehouse chosen", async () => {
    mockApi({ ...lists, "GET /api/v1/inventory/balances": () => page([balance()]) });
    const looking = open("/inventory/balances", VIEW);
    await screen.findByText(tea.name);
    expect(screen.queryByRole("link", { name: "Receive stock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Move stock" })).not.toBeInTheDocument();
    looking.unmount();

    open(`/inventory/balances?warehouse=${VAN}`, MANAGE);
    expect(await screen.findByRole("link", { name: "Receive stock" })).toHaveAttribute(
      "href",
      `/inventory/receive?warehouse=${VAN}`,
    );
    expect(screen.getByRole("link", { name: "Move stock" })).toHaveAttribute(
      "href",
      `/inventory/transfer?from=${VAN}`,
    );
  });

  it("says there is none yet, or that nothing matches", async () => {
    mockApi({ ...lists, "GET /api/v1/inventory/balances": () => page([]) });
    const first = open("/inventory/balances", MANAGE);
    expect(await screen.findByText("No stock on hand")).toBeInTheDocument();
    first.unmount();
    open("/inventory/balances?q=zzz", MANAGE);
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
  });

  it("says what the API said when it fails, and is not shown to a role that may not see stock", async () => {
    mockApi({
      ...lists,
      "GET /api/v1/inventory/balances": () => refusal(500, "server_error", "The server had a problem."),
    });
    const failed = open("/inventory/balances", VIEW);
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    failed.unmount();

    const api = mockApi({});
    open("/inventory/balances", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("stock movement", () => {
  it("starts with the month so far, puts the period in the address, and shows the API's figures", async () => {
    const api = mockApi({
      ...lists,
      "GET /api/v1/inventory/movement": () =>
        page([
          {
            warehouse_id: VAN,
            warehouse_name: "Van 1",
            product_id: TEA,
            product_name: tea.name,
            sku: tea.sku,
            base_unit: "Packet",
            opening: "10.000",
            received: "30.000",
            issued: "5.000",
            closing: "35.000",
          },
        ]),
    });
    const { router } = open("/inventory/movement", VIEW);
    expect(await screen.findByText(tea.name)).toBeInTheDocument();
    const call = asked(api.to("GET /api/v1/inventory/movement")[0]);
    expect(call.date_from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(call.date_to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(router.state.location.search).toContain(`from=${call.date_from}`);
    // Every figure says what it is counted in.
    const row = screen.getByText(tea.name).closest("tr");
    if (!row) throw new Error("no row");
    for (const text of ["10 packets", "30 packets", "5 packets", "35 packets"])
      expect(row).toHaveTextContent(text);
  });

  it("narrows to the product the address names, sends it as product_id, and offers to remove it", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/movement": () => page([]) });
    const { router } = open(`/inventory/movement?from=2026-12-01&to=2026-12-20&product=${TEA}`, VIEW);
    await screen.findByText("No stock movement");
    expect(asked(api.to("GET /api/v1/inventory/movement")[0])).toMatchObject({ product_id: TEA });
    await userEvent.click(screen.getByRole("button", { name: /^Product: / }));
    await waitFor(() => expect(router.state.location.search).not.toContain("product="));
    await waitFor(() =>
      expect(asked(api.to("GET /api/v1/inventory/movement").at(-1))).not.toHaveProperty("product_id"),
    );
  });

  it("falls back to the month so far for a From or To that is not a day, in the request and in the boxes", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/movement": () => page([]) });
    open("/inventory/movement?from=zzz&to=20-12-2026", VIEW);
    await screen.findByText("No stock movement");
    const sent = asked(api.to("GET /api/v1/inventory/movement")[0]);
    expect(sent.date_from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(sent.date_to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByLabelText("From")).toHaveValue(sent.date_from);
    expect(screen.getByLabelText("To")).toHaveValue(sent.date_to);
    expect(screen.queryByText("Choose both dates to see the movement.")).not.toBeInTheDocument();
  });

  it("keeps a day that is one, and sends no warehouse or product that is not an id, counting neither", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/movement": () => page([]) });
    open("/inventory/movement?from=2026-12-01&to=2026-12-20&warehouse=zzz&product=abc", VIEW);
    await screen.findByText("No stock movement");
    const sent = asked(api.to("GET /api/v1/inventory/movement")[0]);
    expect(sent).toMatchObject({ date_from: "2026-12-01", date_to: "2026-12-20" });
    expect(sent).not.toHaveProperty("warehouse_id");
    expect(sent).not.toHaveProperty("product_id");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Product: / })).not.toBeInTheDocument();
  });

  it("waits for both dates when the person has cleared one, and asks for nothing meanwhile", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/movement": () => page([]) });
    const { router } = open("/inventory/movement?from=2026-12-01&to=2026-12-20", VIEW);
    await screen.findByText("No stock movement");
    expect(api.to("GET /api/v1/inventory/movement")).toHaveLength(1);

    await userEvent.clear(screen.getByLabelText("From"));
    // The box stays as the person left it; it does not snap back to the start of the month.
    expect(await screen.findByText("Choose both dates to see the movement.")).toBeInTheDocument();
    expect(screen.getByLabelText("From")).toHaveValue("");
    expect(router.state.location.search).toContain("from=&");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(api.to("GET /api/v1/inventory/movement")).toHaveLength(1);
  });

  it("waits the same way when it is the To that has been cleared", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/movement": () => page([]) });
    const { router } = open("/inventory/movement?from=2026-12-01&to=2026-12-20", VIEW);
    await screen.findByText("No stock movement");
    await userEvent.clear(screen.getByLabelText("To"));
    expect(await screen.findByText("Choose both dates to see the movement.")).toBeInTheDocument();
    expect(screen.getByLabelText("To")).toHaveValue("");
    expect(router.state.location.search).toMatch(/(^|[?&])to=(&|$)/);
    expect(api.to("GET /api/v1/inventory/movement")).toHaveLength(1);
  });

  it("shows the API's sentence when the period is the wrong way round, with no Try again", async () => {
    mockApi({
      ...lists,
      "GET /api/v1/inventory/movement": () =>
        refusal(422, "period_backwards", "The period's last day is before its first day.", [
          { field: "date_to", message: "The period's last day is before its first day." },
        ]),
    });
    open("/inventory/movement?from=2026-12-20&to=2026-12-01", VIEW);
    expect(await screen.findByText("The period's last day is before its first day.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("stock statement", () => {
  it("asks for one stock document when the address names it, and sends no document otherwise", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/entries": () => page([]) });
    const document = "abababab-abab-4bab-8bab-abababababab";
    const first = open(`/inventory/entries?document=${document}`, VIEW);
    await screen.findByText("Nothing matches");
    expect(asked(api.to("GET /api/v1/inventory/entries")[0])).toMatchObject({ reference_id: document });
    first.unmount();
    open("/inventory/entries?document=not-an-id", VIEW);
    await waitFor(() => expect(api.to("GET /api/v1/inventory/entries")).toHaveLength(2));
    expect(asked(api.to("GET /api/v1/inventory/entries")[1])).not.toHaveProperty("reference_id");
  });

  it("shows the warehouse's name as the API sent it, adding no word to it", async () => {
    mockApi({
      ...lists,
      "GET /api/v1/inventory/entries": () =>
        page([entry({ warehouse: { id: VAN, code: "KAB", name: "Kabete depot", kind: "van" } as never })]),
    });
    open("/inventory/entries", VIEW);
    const row = (await screen.findByText("Mwende Mutua")).closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getAllByText("Kabete depot").length).toBeGreaterThan(0);
    expect(within(row).queryByText("Van")).not.toBeInTheDocument();
    expect(row).not.toHaveTextContent("Kabete depot Van");
  });

  it("gives a note room of its own beside the product, and keeps it under the product on a phone", async () => {
    mockApi({
      ...lists,
      "GET /api/v1/inventory/entries": () =>
        page([
          entry({ note: "Opening delivery" }),
          entry({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2", note: null }),
        ]),
    });
    open("/inventory/entries", VIEW);
    // Twice: its own column on a wide screen, and a line under the product on a narrow one.
    const notes = await screen.findAllByText("Opening delivery");
    expect(notes).toHaveLength(2);
    // Whole words on a line of their own where it is a column: room for the longest of them.
    expect(notes.some((note) => /\bmd:min-w-\d+/.test(note.className))).toBe(true);
    // The kind of entry is under its quantity on a phone, so it is in its row twice too.
    const row = notes[0]?.closest("tr") as HTMLElement;
    expect(within(row).getAllByText("Sale")).toHaveLength(2);
  });

  it("sends no warehouse, product, type, document or day the address holds that is not of the shape, counting none", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/entries": () => page([entry()]) });
    open("/inventory/entries?warehouse=zzz&product=abc&type=nonsense&document=1&from=x&to=y", VIEW);
    await screen.findByText("Mwende Mutua");
    expect(asked(api.to("GET /api/v1/inventory/entries")[0])).toEqual({ limit: "50", offset: "0" });
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "One document only (show all)" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Type")).toHaveValue("");
    expect(screen.getByLabelText("From")).toHaveValue("");
  });

  it("leaves out a From and a To that are not days", async () => {
    const api = mockApi({ ...lists, "GET /api/v1/inventory/entries": () => page([entry()]) });
    open("/inventory/entries?from=yesterday&to=2026-13-45", VIEW);
    await screen.findByText("Mwende Mutua");
    const sent = asked(api.to("GET /api/v1/inventory/entries")[0]);
    expect(sent).not.toHaveProperty("date_from");
    expect(sent).not.toHaveProperty("date_to");
  });

  it("asks for what the address says and leaves out a type that is not one", async () => {
    const api = mockApi({
      ...lists,
      "GET /api/v1/inventory/entries": () => page([entry()]),
    });
    open(`/inventory/entries?warehouse=${VAN}&type=nonsense&from=2026-12-01&to=2026-12-20`, VIEW);
    await screen.findByText("Mwende Mutua");
    expect(asked(api.to("GET /api/v1/inventory/entries")[0])).toEqual({
      warehouse_id: VAN,
      date_from: "2026-12-01",
      date_to: "2026-12-20",
      limit: "50",
      offset: "0",
    });
  });

  it("links a sale to its order only for someone who may open every order", async () => {
    mockApi({ ...lists, "GET /api/v1/inventory/entries": () => page([entry()]) });
    const plain = open("/inventory/entries", VIEW);
    expect((await screen.findAllByText("SO-000127")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "SO-000127" })).not.toBeInTheDocument();
    plain.unmount();

    open("/inventory/entries", [...VIEW, "orders.view_all"]);
    expect((await screen.findAllByRole("link", { name: "SO-000127" }))[0]).toHaveAttribute(
      "href",
      "/orders/99999999-9999-4999-8999-999999999999",
    );
  });

  it("shows each stock document's number in serial red, linking to that document's lines", async () => {
    const document = "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
    mockApi({
      ...lists,
      "GET /api/v1/inventory/entries": () =>
        page([
          entry({
            entry_type: "receipt",
            reference_type: "manual",
            reference_id: document,
            reference_number: null,
            document_number: "GR-000012",
            quantity: "5.000",
          }),
        ]),
    });
    open("/inventory/entries", VIEW);
    const link = (await screen.findAllByRole("link", { name: "GR-000012" }))[0];
    expect(link).toHaveAttribute("href", `/inventory/entries?document=${document}`);
    expect(screen.getByRole("columnheader", { name: "No." })).toBeInTheDocument();
  });

  it("writes the type in words and keeps the sign the API sent", async () => {
    mockApi({
      ...lists,
      "GET /api/v1/inventory/entries": () =>
        page([
          entry({
            entry_type: "transfer_out",
            reference_type: "transfer",
            reference_number: null,
            note: "Load 4",
          }),
        ]),
    });
    open("/inventory/entries", VIEW);
    const row = (await screen.findAllByText("Load 4"))[0]?.closest("tr");
    if (!row) throw new Error("no row");
    expect(row).toHaveTextContent("Moved out");
    expect(row).toHaveTextContent("−2 packets");
  });
});

describe("warehouses and vans", () => {
  const all = { "GET /api/v1/inventory/warehouses": () => page([store, van, oldVan]) };

  it("shows active ones unless asked otherwise", async () => {
    const api = mockApi(all);
    open("/inventory/warehouses", VIEW);
    await screen.findAllByText("Main store");
    expect(asked(api.to("GET /api/v1/inventory/warehouses")[0])).toEqual({
      is_active: "true",
      limit: "50",
      offset: "0",
    });
  });

  it("sends no type or state the address holds that is not one, and shows the defaults", async () => {
    const api = mockApi(all);
    open("/inventory/warehouses?kind=boat&state=zzz", VIEW);
    await screen.findAllByText("Main store");
    expect(asked(api.to("GET /api/v1/inventory/warehouses")[0])).toEqual({
      is_active: "true",
      limit: "50",
      offset: "0",
    });
    expect(screen.getByLabelText("Type")).toHaveValue("");
    expect(screen.getByLabelText("State")).toHaveValue("active");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("gives a role that may only look the list and nothing to change", async () => {
    mockApi(all);
    open("/inventory/warehouses", VIEW);
    await screen.findAllByText("Main store");
    expect(screen.queryByRole("link", { name: "Main store" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add warehouse or van" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Load/ })).not.toBeInTheDocument();
    // jsdom drops the space `about` puts before the name; the browser tests assert it exactly.
    expect(screen.getByRole("link", { name: "See stock Van 1" })).toHaveAttribute(
      "href",
      `/inventory/balances?warehouse=${VAN}`,
    );
  });

  it("offers editing, adding and loading to a role that manages stock, loading only an active van, switched off in words", async () => {
    mockApi(all);
    open("/inventory/warehouses?state=all", MANAGE);
    expect(await screen.findByRole("link", { name: "Main store" })).toHaveAttribute(
      "href",
      `/inventory/warehouses/${STORE}/edit`,
    );
    expect(screen.getByRole("link", { name: "Add warehouse or van" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Load Van 1" })).toHaveAttribute(
      "href",
      `/inventory/transfer?to=${VAN}`,
    );
    expect(screen.queryByRole("link", { name: "Load Van 7" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("Switched off")).toBeInTheDocument();
  });
});

describe("adding and changing a warehouse", () => {
  it("sends the name and code as typed, the type, and no rep when none is chosen", async () => {
    const api = mockApi({ "POST /api/v1/inventory/warehouses": () => ({ ...van, name: "Van 9" }) });
    const { router } = open("/inventory/warehouses/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), " Van 9 ");
    await userEvent.type(screen.getByLabelText("Code"), "VAN9");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "Van");
    await userEvent.click(screen.getByRole("button", { name: "Add van" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/inventory/warehouses"));
    expect(api.to("POST /api/v1/inventory/warehouses")[0]?.body).toEqual({
      name: "Van 9",
      code: "VAN9",
      kind: "van",
    });
  });

  it("sends no rep for a warehouse, even after one was chosen for a van and the type changed", async () => {
    const api = mockApi({
      "GET /api/v1/people": () =>
        page([{ id: "66666666-6666-4666-8666-666666666666", full_name: "Kamau Njoroge", role: "Sales Rep" }]),
      "POST /api/v1/inventory/warehouses": () => van,
    });
    open("/inventory/warehouses/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), "Depot");
    await userEvent.type(screen.getByLabelText("Code"), "DEP");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "Van");
    await userEvent.click(screen.getByLabelText(/^Rep/));
    await userEvent.click(await screen.findByText("Kamau Njoroge"));
    await userEvent.selectOptions(screen.getByLabelText("Type"), "Warehouse");
    await userEvent.click(screen.getByRole("button", { name: "Add warehouse" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/warehouses")).toHaveLength(1));
    expect(api.to("POST /api/v1/inventory/warehouses")[0]?.body).toEqual({
      name: "Depot",
      code: "DEP",
      kind: "warehouse",
    });
  });

  it("says so and goes back to the list when the warehouse is gone by the time it is saved", async () => {
    const problem = vi.spyOn(notify, "problem");
    mockApi({
      [`GET /api/v1/inventory/warehouses/${VAN}`]: () => van,
      [`PATCH /api/v1/inventory/warehouses/${VAN}`]: () => refusal(404, "not_found", "Warehouse not found."),
    });
    const { router } = open(`/inventory/warehouses/${VAN}/edit`, MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), " B");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/inventory/warehouses"));
    expect((problem.mock.calls[0]?.[0] as { detail: string } | undefined)?.detail).toBe(
      "Warehouse not found.",
    );
  });

  it("puts the API's sentence about the code beside it and keeps what was typed", async () => {
    mockApi({
      "POST /api/v1/inventory/warehouses": () =>
        refusal(409, "already_exists", "Another warehouse already has this code.", [
          { field: "code", message: "Another warehouse already has this code." },
        ]),
    });
    const { router } = open("/inventory/warehouses/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), "Van 9");
    await userEvent.type(screen.getByLabelText("Code"), "VAN1");
    await userEvent.click(screen.getByRole("button", { name: "Add warehouse" }));
    const code = screen.getByLabelText("Code");
    await waitFor(() =>
      expect(code).toHaveAccessibleDescription(/Another warehouse already has this code\./),
    );
    expect(code).toHaveValue("VAN1");
    expect(router.state.location.pathname).toBe("/inventory/warehouses/new");
  });

  it("sends only what was changed, and nothing when nothing was", async () => {
    const api = mockApi({
      [`GET /api/v1/inventory/warehouses/${VAN}`]: () => van,
      [`PATCH /api/v1/inventory/warehouses/${VAN}`]: () => ({ ...van, name: "Van One" }),
    });
    const { router } = open(`/inventory/warehouses/${VAN}/edit`, MANAGE);
    const name = await screen.findByLabelText("Name");
    expect(name).toHaveValue("Van 1");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/inventory/warehouses"));
    expect(api.calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("says what Active is for, and does not repeat what the API will refuse", async () => {
    mockApi({ [`GET /api/v1/inventory/warehouses/${VAN}`]: () => van });
    open(`/inventory/warehouses/${VAN}/edit`, MANAGE);
    const active = await screen.findByLabelText("Active");
    expect(active).toHaveAccessibleDescription(
      "Untick to stop offering this warehouse on Receive stock and Move stock.",
    );
  });

  it("switches a warehouse off by sending only that", async () => {
    const api = mockApi({
      [`GET /api/v1/inventory/warehouses/${VAN}`]: () => van,
      [`PATCH /api/v1/inventory/warehouses/${VAN}`]: () => ({ ...van, is_active: false }),
    });
    open(`/inventory/warehouses/${VAN}/edit`, MANAGE);
    await userEvent.click(await screen.findByLabelText("Active"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.to(`PATCH /api/v1/inventory/warehouses/${VAN}`)).toHaveLength(1));
    expect(api.to(`PATCH /api/v1/inventory/warehouses/${VAN}`)[0]?.body).toEqual({ is_active: false });
  });

  it("is not open to a role that may only look, and says not found for an unknown warehouse", async () => {
    const api = mockApi({});
    const looking = open("/inventory/warehouses/new", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
    looking.unmount();

    mockApi({
      [`GET /api/v1/inventory/warehouses/${VAN}`]: () => refusal(404, "not_found", "Warehouse not found."),
    });
    open(`/inventory/warehouses/${VAN}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "Warehouse not found" })).toBeInTheDocument();
  });
});

describe("receiving stock", () => {
  const lookups = {
    ...lists,
    "GET /api/v1/catalog/products": () => page([tea]),
  };

  async function fillLine(quantity: string, pack = "Carton") {
    await userEvent.click(screen.getByLabelText(/^Product/));
    await userEvent.click(await screen.findByText(tea.name));
    await userEvent.selectOptions(screen.getByLabelText(/^Pack/), pack);
    await userEvent.type(screen.getByLabelText(/^Quantity/), quantity);
  }

  it("puts the keyboard on the new line's product after Add a product, and on the next line after Remove", async () => {
    mockApi(lookups);
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.click(screen.getByRole("button", { name: "Add a product" }));
    await waitFor(() => expect(screen.getAllByLabelText(/^Product/)[1]).toHaveFocus());
    await userEvent.click(screen.getByRole("button", { name: "Add a product" }));
    await waitFor(() => expect(screen.getAllByLabelText(/^Product/)[2]).toHaveFocus());

    // Remove the second of three: the one that was third takes its place, and the keyboard.
    screen.getByRole("button", { name: "Remove product 2" }).focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.getAllByLabelText(/^Product/)).toHaveLength(2));
    await waitFor(() => expect(screen.getAllByLabelText(/^Product/)[1]).toHaveFocus());
  });

  it("sends a delivery as one document, the pack left out for the base unit, and goes to the statement", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/receipts": () => [entry({ document_number: "GR-000012" })],
    });
    const done = vi.spyOn(notify, "done");
    const { router } = open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await fillLine("2");
    await userEvent.type(screen.getByLabelText(/^Note/), "DN-4471");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));

    await waitFor(() =>
      expect(router.state.location.pathname + router.state.location.search).toBe(
        `/inventory/entries?warehouse=${STORE}`,
      ),
    );
    const body = api.to("POST /api/v1/inventory/receipts")[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      warehouse_id: STORE,
      note: "DN-4471",
      lines: [{ product_id: TEA, product_unit_id: CARTON, quantity: "2" }],
    });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty("occurred_at");
    expect(done).toHaveBeenCalledWith("GR-000012 recorded");
  });

  it("sends a quantity typed with spaces around it trimmed, in a delivery and in one-by-one entries", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/receipts": () => [entry()],
      "POST /api/v1/inventory/entries": () => entry(),
    });
    const first = open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await fillLine(" 5 ");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/receipts")).toHaveLength(1));
    const sent = api.to("POST /api/v1/inventory/receipts")[0]?.body as { lines: { quantity: string }[] };
    expect(sent.lines[0]?.quantity).toBe("5");
    first.unmount();

    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.selectOptions(screen.getByLabelText("What are you recording?"), "Opening count");
    await fillLine(" 7 ", "Packet");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/entries")).toHaveLength(1));
    expect(api.to("POST /api/v1/inventory/entries")[0]?.body).toMatchObject({ quantity: "7" });
  });

  it("sends the base unit as no pack at all", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/inventory/receipts": () => [entry()] });
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await fillLine("12", "Packet");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/receipts")).toHaveLength(1));
    expect(api.to("POST /api/v1/inventory/receipts")[0]?.body).toMatchObject({
      lines: [{ product_id: TEA, quantity: "12" }],
    });
    const sent = api.to("POST /api/v1/inventory/receipts")[0]?.body as { lines: object[] } | undefined;
    expect(sent?.lines[0]).not.toHaveProperty("product_unit_id");
  });

  it("counts a pack as the smallest by the API's is_base, whatever its size or place in the list", async () => {
    const sachet: ProductRead = {
      ...tea,
      id: "00000000-0000-4000-8000-0000000000a9",
      name: "Sachet Sugar",
      units: [
        { id: CARTON, name: "Carton", factor: "6.000", sold: false, is_base: false },
        { id: PACKET, name: "Sachet", factor: "6.000", sold: false, is_base: true },
      ],
    };
    const api = mockApi({
      ...lists,
      "GET /api/v1/catalog/products": () => page([sachet]),
      "POST /api/v1/inventory/receipts": () => [entry()],
    });
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.click(screen.getByLabelText(/^Product/));
    await userEvent.click(await screen.findByText(sachet.name));
    expect(screen.getByLabelText(/^Pack/)).toHaveValue(PACKET);
    await userEvent.type(screen.getByLabelText(/^Quantity/), "4");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/receipts")).toHaveLength(1));
    const sent = api.to("POST /api/v1/inventory/receipts")[0]?.body as { lines: object[] };
    expect(sent.lines[0]).not.toHaveProperty("product_unit_id");
  });

  it("repeats the same id when the press is repeated, and makes a new one once something is changed", async () => {
    let answers = 0;
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/receipts": () => {
        answers += 1;
        return refusal(500, "server_error", "The server had a problem.");
      },
    });
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await fillLine("2");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await screen.findByText("The server had a problem.");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(answers).toBe(2));
    await userEvent.type(screen.getByLabelText(/^Note/), "x");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(answers).toBe(3));
    const ids = api.to("POST /api/v1/inventory/receipts").map((call) => (call.body as { id: string }).id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("puts the API's sentence about a line beside that line's quantity", async () => {
    mockApi({
      ...lookups,
      "POST /api/v1/inventory/receipts": () =>
        refusal(422, "invalid_quantity", "That quantity cannot be recorded.", [
          { field: "lines.0.quantity", message: "That quantity cannot be recorded." },
        ]),
    });
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await fillLine("99999999");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    const quantity = screen.getByLabelText(/^Quantity/);
    await waitFor(() => expect(quantity).toHaveAccessibleDescription(/That quantity cannot be recorded\./));
  });

  it("records a correction that takes stock out one line at a time, sending the direction and the quantity as typed", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/inventory/entries": () => entry() });
    const { router } = open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.selectOptions(
      screen.getByLabelText("What are you recording?"),
      "Correction after a count, damage or loss",
    );
    await fillLine("3", "Packet");
    await userEvent.selectOptions(screen.getByLabelText(/^Direction/), "Take out of stock");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/inventory/entries"));
    expect(api.to("POST /api/v1/inventory/entries")[0]?.body).toMatchObject({
      entry_type: "adjustment",
      quantity: "3",
      direction: "out",
      product_id: TEA,
      warehouse_id: STORE,
    });
  });

  it("sends no direction for an opening count, even after a correction taking stock out was chosen and changed", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/inventory/entries": () => entry() });
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    const kind = screen.getByLabelText("What are you recording?");
    await userEvent.selectOptions(kind, "Correction after a count, damage or loss");
    await fillLine("3", "Packet");
    await userEvent.selectOptions(screen.getByLabelText(/^Direction/), "Take out of stock");
    await userEvent.selectOptions(kind, "Opening count");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/entries")).toHaveLength(1));
    const sent = api.to("POST /api/v1/inventory/entries")[0]?.body;
    expect(sent).toMatchObject({ entry_type: "opening", quantity: "3" });
    expect(sent).not.toHaveProperty("direction");
  });

  it("says each number when corrections are recorded line by line", async () => {
    let issued = 0;
    mockApi({
      ...lookups,
      "POST /api/v1/inventory/entries": () => {
        issued += 1;
        return entry({ document_number: `AJ-00000${issued}` });
      },
    });
    const done = vi.spyOn(notify, "done");
    open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.selectOptions(
      screen.getByLabelText("What are you recording?"),
      "Correction after a count, damage or loss",
    );
    await fillLine("3", "Packet");
    await userEvent.click(screen.getByRole("button", { name: "Add a product" }));
    await userEvent.click(screen.getAllByLabelText(/^Product/)[1] as HTMLElement);
    await userEvent.click(await screen.findByRole("option", { name: new RegExp(tea.name) }));
    await userEvent.type(screen.getAllByLabelText(/^Quantity/)[1] as HTMLElement, "4");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(done).toHaveBeenCalledWith("AJ-000001, AJ-000002 recorded"));
  });

  it("stops a one-by-one run at a server fault, says so on the line, and keeps the same id for the next try", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/entries": () => refusal(500, "server_error", "The server had a problem."),
    });
    const { router } = open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.selectOptions(screen.getByLabelText("What are you recording?"), "Opening count");
    await fillLine("3", "Packet");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    expect(await screen.findByText("Not recorded: try again.")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/inventory/receive");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/entries")).toHaveLength(2));
    const ids = api.to("POST /api/v1/inventory/entries").map((call) => (call.body as { id: string }).id);
    expect(ids[1]).toBe(ids[0]);
  });

  it("shows the API's sentence when a role is refused one line, and keeps the line", async () => {
    const problem = vi.spyOn(notify, "problem");
    mockApi({
      ...lookups,
      "POST /api/v1/inventory/entries": () => refusal(403, "forbidden", "Your role cannot record stock."),
    });
    const { router } = open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.selectOptions(screen.getByLabelText("What are you recording?"), "Opening count");
    await fillLine("3", "Packet");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(problem).toHaveBeenCalled());
    expect((problem.mock.calls[0]?.[0] as { detail: string } | undefined)?.detail).toBe(
      "Your role cannot record stock.",
    );
    expect(router.state.location.pathname).toBe("/inventory/receive");
  });

  it("keeps a line that was refused on the page, says why on the line, and does not record it twice later", async () => {
    let refuse = true;
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/entries": () =>
        refuse
          ? refusal(
              422,
              "insufficient_stock",
              "Not enough stock of Highland Black Tea 100g: 2 on hand, 5 needed.",
            )
          : entry(),
    });
    const { router } = open(`/inventory/receive?warehouse=${STORE}`, MANAGE);
    await screen.findByLabelText("Warehouse");
    await userEvent.selectOptions(
      screen.getByLabelText("What are you recording?"),
      "Correction after a count, damage or loss",
    );
    await fillLine("5", "Packet");
    await userEvent.selectOptions(screen.getByLabelText(/^Direction/), "Take out of stock");
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    // The refusal sits on the line it is about, inside that line's group, and nowhere else.
    const line = screen.getByRole("group", { name: "Product 1" });
    expect(await within(line).findByRole("alert")).toHaveTextContent(
      /Not enough stock of Highland Black Tea 100g/,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/inventory/receive");
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue("5");

    refuse = false;
    await userEvent.click(screen.getByRole("button", { name: "Record stock" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/inventory/entries"));
    expect(api.to("POST /api/v1/inventory/entries")).toHaveLength(2);
  });

  it("says there is nowhere to receive into, and is not open to a role that may only look", async () => {
    mockApi({ "GET /api/v1/inventory/warehouses": () => page([]) });
    const empty = open("/inventory/receive", MANAGE);
    expect(await screen.findByText("No warehouse to receive into")).toBeInTheDocument();
    empty.unmount();

    const api = mockApi({});
    open("/inventory/receive", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("moving stock", () => {
  const lookups = {
    ...lists,
    "GET /api/v1/catalog/products": () => page([tea]),
    "GET /api/v1/inventory/balances": () => page([balance({ warehouse_id: STORE })]),
  };

  async function fillLine(quantity: string) {
    await userEvent.click(screen.getByLabelText(/^Product/));
    await userEvent.click(await screen.findByText(tea.name));
    await userEvent.selectOptions(screen.getByLabelText(/^Pack/), "Carton");
    await userEvent.type(screen.getByLabelText(/^Quantity/), quantity);
  }

  it("starts with the van to load, shows what is on hand where the stock is leaving, and sends the move", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/transfers": () => ({ id: "x", number: "TR-000034", entries: [] }),
    });
    const done = vi.spyOn(notify, "done");
    const { router } = open(`/inventory/transfer?to=${VAN}`, MANAGE);
    await screen.findByLabelText("From");
    expect(screen.getByLabelText("To")).toHaveValue(VAN);
    await userEvent.selectOptions(screen.getByLabelText("From"), "Main store");
    await fillLine("10");
    expect(await screen.findByText(/On hand here/)).toBeInTheDocument();
    expect(asked(api.to("GET /api/v1/inventory/balances")[0])).toEqual({
      warehouse_id: STORE,
      product_id: TEA,
      limit: "1",
    });
    await userEvent.click(screen.getByRole("button", { name: "Move stock" }));
    await waitFor(() =>
      expect(router.state.location.pathname + router.state.location.search).toBe(
        `/inventory/balances?warehouse=${VAN}`,
      ),
    );
    expect(api.to("POST /api/v1/inventory/transfers")[0]?.body).toMatchObject({
      from_warehouse_id: STORE,
      to_warehouse_id: VAN,
      lines: [{ product_id: TEA, product_unit_id: CARTON, quantity: "10" }],
    });
    expect(done).toHaveBeenCalledWith("TR-000034 moved to Van 1");
  });

  it("says in the API's words when the stock is not there, keeps what was typed, and reads the stock on hand again by itself", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/transfers": () =>
        refusal(
          422,
          "insufficient_stock",
          "Not enough stock of Highland Black Tea 100g: 100 on hand, 480 needed.",
        ),
    });
    const { router } = open(`/inventory/transfer?from=${STORE}&to=${VAN}`, MANAGE);
    await screen.findByLabelText("From");
    await fillLine("10");
    await screen.findByText(/On hand here/);
    const before = api.to("GET /api/v1/inventory/balances").length;
    await userEvent.click(screen.getByRole("button", { name: "Move stock" }));
    expect(await screen.findByText(/Not enough stock of Highland Black Tea 100g/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue("10");
    expect(router.state.location.pathname).toBe("/inventory/transfer");
    // A refusal usually means the screen is behind: what is on hand is asked for again by itself.
    await waitFor(() => expect(api.to("GET /api/v1/inventory/balances").length).toBeGreaterThan(before));
  });

  it("sends a quantity typed with spaces around it trimmed", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/transfers": () => ({ id: "x", number: "TR-000035", entries: [] }),
    });
    open(`/inventory/transfer?from=${STORE}&to=${VAN}`, MANAGE);
    await screen.findByLabelText("From");
    await fillLine(" 10 ");
    await userEvent.click(screen.getByRole("button", { name: "Move stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/transfers")).toHaveLength(1));
    const sent = api.to("POST /api/v1/inventory/transfers")[0]?.body as { lines: { quantity: string }[] };
    expect(sent.lines[0]?.quantity).toBe("10");
  });

  it("repeats the same id when the press is repeated, and makes a new one once anything is edited", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/inventory/transfers": () => refusal(500, "server_error", "The server had a problem."),
    });
    open(`/inventory/transfer?from=${STORE}&to=${VAN}`, MANAGE);
    await screen.findByLabelText("From");
    await fillLine("10");
    await userEvent.click(screen.getByRole("button", { name: "Move stock" }));
    await screen.findByText("The server had a problem.");
    await userEvent.click(screen.getByRole("button", { name: "Move stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/transfers")).toHaveLength(2));
    await userEvent.type(screen.getByLabelText(/^Note/), "x");
    await userEvent.click(screen.getByRole("button", { name: "Move stock" }));
    await waitFor(() => expect(api.to("POST /api/v1/inventory/transfers")).toHaveLength(3));
    const ids = api.to("POST /api/v1/inventory/transfers").map((call) => (call.body as { id: string }).id);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("does not offer a warehouse as both the source and the destination", async () => {
    mockApi(lookups);
    open(`/inventory/transfer?from=${STORE}`, MANAGE);
    const to = await screen.findByLabelText("To");
    expect(within(to).queryByRole("option", { name: "Main store" })).not.toBeInTheDocument();
    expect(within(to).getByRole("option", { name: "Van 1" })).toBeInTheDocument();
  });

  it("needs two warehouses, and is not open to a role that may only look", async () => {
    mockApi({ "GET /api/v1/inventory/warehouses": () => page([store]) });
    const one = open("/inventory/transfer", MANAGE);
    expect(await screen.findByText("Two warehouses are needed")).toBeInTheDocument();
    one.unmount();
    const api = mockApi({});
    open("/inventory/transfer", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});
