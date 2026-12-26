// The inventory area through the browser and the real API: stock on hand, the movement report, the
// stock statement, warehouses and vans, receiving a delivery and moving stock.
import { expect, type Page, test } from "./fixtures";

interface Entries {
  total: number;
  items: {
    quantity: string;
    entry_type: string;
    note: string | null;
    occurred_at: string;
    warehouse: { name: string };
    created_by: { full_name: string };
  }[];
}
interface Balances {
  items: { quantity: string; warehouse_name: string; product_name: string }[];
}

/** Choose the product in the line's picker, by its name. */
async function chooseProduct(page: Page, name: string, line = 0) {
  await page
    .getByLabel(/^Product/)
    .nth(line)
    .click();
  await page.getByRole("option", { name }).click();
}

test("a delivery is recorded as one document, and the statement and stock on hand agree with the API", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const storekeeper = await person("Storekeeper");
  await signIn("/inventory/receive", storekeeper);

  await page.getByLabel("Warehouse").selectOption({ label: "Main store" });
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Carton" });
  await page.getByLabel(/^Quantity/).fill("2");
  await page.getByLabel(/^Note/).fill("DN-4471");
  await page.getByRole("button", { name: "Record stock" }).click();

  await expect(page).toHaveURL(new RegExp(`/inventory/entries\\?warehouse=${trading.store.id}$`));
  await expect(page.getByText("Delivery recorded")).toBeVisible();

  // The newest row is the delivery, with the quantity the API worked out from the carton.
  const stored = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { warehouse_id: trading.store.id, entry_type: "receipt", limit: 1 },
  });
  const top = stored.items[0];
  if (!top) throw new Error("the delivery was not stored");
  expect(top.note).toBe("DN-4471");
  const row = page.getByRole("table", { name: "Stock statement" }).getByRole("row").nth(1);
  await expect(row).toContainText(trading.product.name);
  await expect(row).toContainText("Delivery");
  await expect(row).toContainText(top.created_by.full_name);
  await expect(row).toContainText("DN-4471");
  await expect(row).toContainText(top.quantity.replace(/\.?0+$/, ""));

  // Stock on hand shows the API's figure for the store.
  const held = await api.get<Balances>("/api/v1/inventory/balances", {
    query: { warehouse_id: trading.store.id, product_id: trading.product.id },
  });
  await page.goto(`/inventory/balances?warehouse=${trading.store.id}`);
  await expect(page.getByRole("table", { name: "Stock on hand" }).getByRole("row").nth(1)).toContainText(
    (held.items[0]?.quantity ?? "").replace(/\.?0+$/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ","),
  );
});

test("a van is loaded from the main store, and each side of the move is in the statement", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const storekeeper = await person("Storekeeper");
  await signIn("/inventory/warehouses", storekeeper);
  await page.getByRole("link", { name: "Load Van 1" }).click();
  await expect(page).toHaveURL(new RegExp(`/inventory/transfer\\?to=${trading.van.id}$`));

  await page.getByLabel("From").selectOption({ label: "Main store" });
  await page.getByLabel(/^Note/).fill("Load sheet 12");
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Packet" });
  await expect(page.getByText(/On hand here/)).toBeVisible();
  await page.getByLabel(/^Quantity/).fill("10");
  await page.getByRole("button", { name: "Move stock" }).click();

  await expect(page).toHaveURL(new RegExp(`/inventory/balances\\?warehouse=${trading.van.id}$`));
  await expect(page.getByText("Moved to Van 1")).toBeVisible();

  const moved = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { entry_type: "transfer_out", limit: 5 },
  });
  const out = moved.items.find((one) => one.note === "Load sheet 12");
  expect(out?.quantity).toBe("-10.000");
  const incoming = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { entry_type: "transfer_in", limit: 5 },
  });
  expect(incoming.items.find((one) => one.note === "Load sheet 12")?.quantity).toBe("10.000");

  await page.goto("/inventory/entries");
  const outRow = page.getByRole("row").filter({ hasText: "Load sheet 12" });
  await expect(outRow).toHaveCount(2);
  await expect(outRow.filter({ hasText: "Moved out" })).toContainText("−10");
  await expect(outRow.filter({ hasText: "Moved in" })).toContainText("10");
});

test("when the stock is not there nothing moves, and the message says which product", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const before = await api.get<Entries>("/api/v1/inventory/entries", { query: { limit: 1 } });
  await signIn(
    `/inventory/transfer?from=${trading.store.id}&to=${trading.van.id}`,
    await person("Storekeeper"),
  );
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Carton" });
  await page.getByLabel(/^Quantity/).fill("99999");
  await page.getByRole("button", { name: "Move stock" }).click();

  await expect(
    page.getByRole("alert").filter({ hasText: `Not enough stock of ${trading.product.name}:` }),
  ).toBeVisible();
  await expect(page.getByLabel(/^Quantity/)).toHaveValue("99999");
  await expect(page).toHaveURL(/\/inventory\/transfer/);
  const after = await api.get<Entries>("/api/v1/inventory/entries", { query: { limit: 1 } });
  expect(after.total).toBe(before.total);
});

test("a code another warehouse has is refused beside the code, and a new one adds the van", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  void trading;
  await signIn("/inventory/warehouses/new", await person("Storekeeper"));
  await page.getByLabel("Name").fill("Van 9");
  await page.getByLabel("Code").fill("VAN1");
  await page.getByLabel("Type").selectOption({ label: "Van" });
  await page.getByRole("button", { name: "Add van" }).click();

  await expect(page.getByText("Another warehouse already has this code.")).toBeVisible();
  await expect(page.getByLabel("Code")).toBeFocused();
  await expect(page.getByLabel("Name")).toHaveValue("Van 9");
  const none = await api.get<{ items: unknown[] }>("/api/v1/inventory/warehouses", { query: { q: "Van 9" } });
  expect(none.items).toHaveLength(0);

  await page.getByLabel("Code").fill("VAN9");
  await page.getByRole("button", { name: "Add van" }).click();
  await expect(page).toHaveURL(/\/inventory\/warehouses$/);
  await expect(page.getByText("Van 9 added")).toBeVisible();
  const added = page
    .getByRole("table", { name: "Warehouses and vans" })
    .getByRole("row")
    .filter({ hasText: "VAN9" });
  await expect(added).toContainText("Van");
  await expect(added).not.toContainText("Switched off");
});

test("a warehouse can be switched off, and then it is no longer offered for receiving", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const old = await api.post<{ id: string }>("/api/v1/inventory/warehouses", {
    code: "OLD1",
    name: "Old store",
  });
  await signIn(`/inventory/warehouses/${old.id}/edit`, await person("Storekeeper"));
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByLabel("Active").uncheck();
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await saved).postDataJSON()).toEqual({ is_active: false });
  await expect(page).toHaveURL(/\/inventory\/warehouses$/);

  await page.goto("/inventory/warehouses?state=off");
  await expect(page.getByRole("row").filter({ hasText: "Old store" })).toContainText("Switched off");
  await page.goto("/inventory/receive");
  await expect(page.getByLabel("Warehouse").getByRole("option", { name: "Old store" })).toHaveCount(0);
});

test("a role that may look but not act sees the stock and no way to change it", async ({
  page,
  trading,
  person,
  signIn,
}) => {
  void trading;
  await signIn("/inventory/balances", await person("Supervisor"));
  await expect(page.getByRole("table", { name: "Stock on hand" }).getByRole("row").nth(1)).toBeVisible();
  for (const name of ["Stock on hand", "Stock movement", "Stock statement", "Warehouses and vans"]) {
    await expect(page.getByRole("link", { name, exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Receive stock" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Move stock" })).toHaveCount(0);

  await page.goto("/inventory/entries");
  await expect(page.getByRole("table", { name: "Stock statement" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Receive stock" })).toHaveCount(0);

  await page.goto("/inventory/warehouses");
  await expect(page.getByRole("link", { name: "Main store" })).toHaveCount(0);
  await expect(page.getByText("Main store")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add warehouse or van" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Load/ })).toHaveCount(0);

  for (const path of ["/inventory/receive", "/inventory/transfer", "/inventory/warehouses/new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Record stock|Move stock|Add/ })).toHaveCount(0);
  }
});

test("a role that may not see stock has no Inventory in the menu and is told so at the address", async ({
  page,
  person,
  signIn,
}) => {
  await signIn("/", await person("Accountant"));
  await expect(page.getByRole("link", { name: "Inventory" })).toHaveCount(0);
  await page.goto("/inventory/balances");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
});

test("the movement report keeps its period in the address and agrees with stock on hand", async ({
  page,
  trading,
  person,
  signIn,
}) => {
  await signIn(
    `/inventory/movement?from=2000-01-01&warehouse=${trading.store.id}`,
    await person("Supervisor"),
  );
  const table = page.getByRole("table", { name: /^Stock movement from 2000-01-01/ });
  const row = table.getByRole("row").filter({ hasText: trading.product.name });
  await expect(row).toBeVisible();
  const closing = await row.getByRole("cell").last().innerText();

  await page.reload();
  await expect(page).toHaveURL(/from=2000-01-01/);
  await expect(page).toHaveURL(/to=\d{4}-\d{2}-\d{2}/);

  await page.goto(`/inventory/balances?warehouse=${trading.store.id}`);
  const held = page
    .getByRole("table", { name: "Stock on hand" })
    .getByRole("row")
    .filter({ hasText: trading.product.name });
  await expect(held).toContainText(closing.replace(/\s*packets?$/, ""));

  await page.goto(`/inventory/movement?from=2000-01-01&warehouse=${trading.store.id}`);
  await page.getByLabel("From").fill("");
  await expect(page.getByText("Choose both dates to see the movement.")).toBeVisible();
});

test("a delivery whose answer was lost is recorded once however often it is sent again", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const before = await api.get<Entries>("/api/v1/inventory/entries", { query: { limit: 1 } });
  await signIn(`/inventory/receive?warehouse=${trading.store.id}`, await person("Storekeeper"));
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Packet" });
  await page.getByLabel(/^Quantity/).fill("6");

  const sent: string[] = [];
  let dropped = false;
  await page.route("**/api/v1/inventory/receipts", async (route) => {
    sent.push((route.request().postDataJSON() as { id: string }).id);
    if (!dropped) {
      dropped = true;
      // The server gets it, and the answer never comes back.
      await route.fetch();
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Record stock" }).click();
  await expect(page.getByText(/could not be reached/)).toBeVisible();
  await page.getByRole("button", { name: "Record stock" }).click();
  await expect(page).toHaveURL(/\/inventory\/entries/);

  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
  const after = await api.get<Entries>("/api/v1/inventory/entries", { query: { limit: 1 } });
  expect(after.total - before.total).toBe(1);
});

test("a van running low is tinted and says so, and can be found alone", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const van = await api.post<{ id: string }>("/api/v1/inventory/warehouses", {
    code: "LOW1",
    name: "Van Low",
    kind: "van",
  });
  await api.post("/api/v1/inventory/transfers", {
    from_warehouse_id: trading.store.id,
    to_warehouse_id: van.id,
    lines: [{ product_id: trading.product.id, quantity: "3" }],
  });
  await signIn(`/inventory/balances?warehouse=${van.id}`);
  const row = page.getByRole("row").filter({ hasText: trading.product.name });
  await expect(row).toContainText("Running low");
  await expect(row).toHaveCSS("background-color", "rgb(251, 240, 184)");

  await page.goto("/inventory/balances?low=1");
  await expect(page.getByRole("row").filter({ hasText: "Van Low" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Main store" })).toHaveCount(0);
});

test("the inventory pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  trading,
  signIn,
  expectAccessible,
}) => {
  const paths = [
    "/inventory/balances",
    "/inventory/movement",
    "/inventory/entries",
    "/inventory/warehouses",
    "/inventory/warehouses/new",
    `/inventory/warehouses/${trading.van.id}/edit`,
    "/inventory/receive",
    "/inventory/transfer",
  ];
  void api;
  await signIn("/inventory/balances");
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading the form" })).toHaveCount(0);
    await expectAccessible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});
