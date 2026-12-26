// The inventory area through the browser and the real API: stock on hand, the movement report, the
// stock statement, warehouses and vans, receiving a delivery and moving stock.
import { expect, type Page, test } from "./fixtures";

interface Entries {
  total: number;
  items: {
    quantity: string;
    entry_type: string;
    document_number: string | null;
    reference_id: string;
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

  // The newest row is the delivery, with the quantity the API worked out from the carton.
  const stored = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { warehouse_id: trading.store.id, entry_type: "receipt", limit: 1 },
  });
  const top = stored.items[0];
  if (!top?.document_number) throw new Error("the delivery was not stored with a number");
  expect(top.note).toBe("DN-4471");
  // The message says the document's own number.
  await expect(page.getByText(`${top.document_number} recorded`)).toBeVisible();
  const row = page.getByRole("table", { name: "Stock statement" }).getByRole("row").nth(1);
  await expect(row).toContainText(trading.product.name);
  await expect(row).toContainText("Delivery");
  // The statement's No. column holds that number, linking to the document's own lines.
  await expect(row.getByRole("link", { name: top.document_number }).first()).toHaveAttribute(
    "href",
    `/inventory/entries?document=${top.reference_id}`,
  );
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

test("a correction that takes stock out is recorded as out, and the stock on hand falls by what was typed", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const held = async () =>
    (
      await api.get<Balances>("/api/v1/inventory/balances", {
        query: { warehouse_id: trading.store.id, product_id: trading.product.id },
      })
    ).items[0]?.quantity ?? "0";
  const before = await held();
  await signIn(`/inventory/receive?warehouse=${trading.store.id}`, await person("Storekeeper"));
  await page
    .getByLabel("What are you recording?")
    .selectOption({ label: "Correction after a count, damage or loss" });
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Packet" });
  await page.getByLabel(/^Direction/).selectOption({ label: "Take out of stock" });
  await page.getByLabel(/^Quantity/).fill("2");
  await page.getByRole("button", { name: "Record stock" }).click();
  await expect(page).toHaveURL(/\/inventory\/entries/);

  const stored = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { warehouse_id: trading.store.id, entry_type: "adjustment", limit: 1 },
  });
  expect(stored.items[0]?.quantity).toBe("-2.000");
  expect(Number(before) - Number(await held())).toBe(2);
});

test("a minus sign typed beside Take out is refused in the API's sentence, beside the quantity", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const before = await api.get<Entries>("/api/v1/inventory/entries", { query: { limit: 1 } });
  await signIn(`/inventory/receive?warehouse=${trading.store.id}`, await person("Storekeeper"));
  await page
    .getByLabel("What are you recording?")
    .selectOption({ label: "Correction after a count, damage or loss" });
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Packet" });
  await page.getByLabel(/^Direction/).selectOption({ label: "Take out of stock" });
  await page.getByLabel(/^Quantity/).fill("-2");
  await page.getByRole("button", { name: "Record stock" }).click();
  await expect(page.getByLabel(/^Quantity/)).toHaveAccessibleDescription(
    /Write the quantity without a minus sign\./,
  );
  await expect(page).toHaveURL(/\/inventory\/receive/);
  const after = await api.get<Entries>("/api/v1/inventory/entries", { query: { limit: 1 } });
  expect(after.total).toBe(before.total);
});

test("a warehouse address with a malformed id shows the not-found page, not an error panel", async ({
  page,
  signIn,
}) => {
  await signIn("/inventory/warehouses/abc/edit");
  await expect(page.getByRole("heading", { name: "Warehouse not found" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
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
  await page.getByRole("link", { name: "Load Van 1", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/inventory/transfer\\?to=${trading.van.id}$`));

  await page.getByLabel("From").selectOption({ label: "Main store" });
  await page.getByLabel(/^Note/).fill("Load sheet 12");
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Packet" });
  await expect(page.getByText(/On hand here/)).toBeVisible();
  await page.getByLabel(/^Quantity/).fill("10");
  await page.getByRole("button", { name: "Move stock" }).click();

  await expect(page).toHaveURL(new RegExp(`/inventory/balances\\?warehouse=${trading.van.id}$`));
  await expect(page.getByText(/TR-\d+ moved to Van 1/)).toBeVisible();

  const moved = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { entry_type: "transfer_out", limit: 5 },
  });
  const out = moved.items.find((one) => one.note === "Load sheet 12");
  expect(out?.quantity).toBe("-10.000");
  expect(out?.document_number).toMatch(/^TR-\d+$/);
  const incoming = await api.get<Entries>("/api/v1/inventory/entries", {
    query: { entry_type: "transfer_in", limit: 5 },
  });
  expect(incoming.items.find((one) => one.note === "Load sheet 12")?.quantity).toBe("10.000");

  await page.goto("/inventory/entries");
  const outRow = page.getByRole("row").filter({ hasText: "Load sheet 12" });
  await expect(outRow).toHaveCount(2);
  await expect(outRow.filter({ hasText: "Moved out" })).toContainText("−10");
  await expect(outRow.filter({ hasText: "Moved in" })).toContainText("10");

  // The move's number is on both sides, and opens the two lines of that move alone.
  await expect(outRow.filter({ hasText: out?.document_number ?? "TR-" })).toHaveCount(2);
  await outRow
    .first()
    .getByRole("link", { name: out?.document_number ?? "TR-" })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`document=${out?.reference_id}`));
  await expect(page.getByRole("table", { name: "Stock statement" }).getByRole("row")).toHaveCount(3);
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
  void trading; // the shared van VAN1 must exist for its code to be taken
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
  await expect(page.getByText("Main store", { exact: true }).first()).toBeVisible();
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

  // A From that is not a day is the month so far, and the report is still there.
  await page.goto(`/inventory/movement?from=zzz&to=qq&warehouse=${trading.store.id}`);
  await expect(page.getByRole("textbox", { name: "From" })).toHaveValue(/^\d{4}-\d{2}-01$/);
  await expect(page.getByRole("textbox", { name: "To" })).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByText("Choose both dates to see the movement.")).toHaveCount(0);
  await expect(page.getByRole("table", { name: /^Stock movement from \d{4}-\d{2}-01/ })).toBeVisible();
});

test("a long note on the statement keeps its words whole on a wide screen, and is not dropped on a phone", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  await api.post("/api/v1/inventory/receipts", {
    id: crypto.randomUUID(),
    warehouse_id: trading.store.id,
    note: "Opening delivery from the Kisumu depot, signed for by the night clerk",
    lines: [{ product_id: trading.product.id, quantity: "3" }],
  });
  await signIn(`/inventory/entries?warehouse=${trading.store.id}&type=receipt`, await person("Storekeeper"));
  // The note is in the page twice, as a column and as a line under the product; one shows at a time.
  const note = page
    .getByRole("table", { name: "Stock statement" })
    .getByText(/^Opening delivery from/)
    .filter({ visible: true });
  await expect(note).toHaveCount(1);
  // As a column: wide enough for the longest word on one line, so no word is broken in two.
  expect((await note.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(150);

  // On a phone it moves under the product it is about. It is all still there, and the kind of entry
  // sits under the quantity; the page is no wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(note).toHaveCount(1);
  await expect(note).toContainText("signed for by the night clerk");
  const row = page.getByRole("row").filter({ hasText: "signed for by the night clerk" });
  await expect(row.getByText("Delivery", { exact: true }).filter({ visible: true })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the lines of a delivery start at the left edge of the fields above them", async ({
  page,
  trading,
  person,
  signIn,
}) => {
  await signIn(`/inventory/receive?warehouse=${trading.store.id}`, await person("Storekeeper"));
  const add = page.getByRole("button", { name: "Add a product" });
  await add.click();
  const edge = (await page.getByLabel("Product 1").first().boundingBox())?.x ?? 0;
  const remove = page.getByRole("button", { name: "Remove product 1" });
  // A quiet button has 12px of padding round its words; it is pulled left by that much, so the words
  // start where the fields do.
  expect(Math.abs(((await add.boundingBox())?.x ?? 0) + 12 - edge)).toBeLessThanOrEqual(1);
  expect(Math.abs(((await remove.boundingBox())?.x ?? 0) + 12 - edge)).toBeLessThanOrEqual(1);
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

test("a van running low is tinted and stamped LOW, and can be found alone", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const code = `LOW${Date.now().toString(36)}`.toUpperCase();
  const van = await api.post<{ id: string }>("/api/v1/inventory/warehouses", {
    code,
    name: `Van ${code}`,
    kind: "van",
  });
  await api.post("/api/v1/inventory/transfers", {
    from_warehouse_id: trading.store.id,
    to_warehouse_id: van.id,
    lines: [{ product_id: trading.product.id, quantity: "3" }],
  });
  await signIn(`/inventory/balances?warehouse=${van.id}`);
  const row = page.getByRole("row").filter({ hasText: trading.product.name });
  await expect(row).toContainText("Low");
  await expect(row).toHaveClass(/bg-copy-yellow/);

  // Under "Running low only" every row is one of these, and this van is among them.
  await page.goto("/inventory/balances?low=1");
  await expect(page.getByRole("row").filter({ hasText: `Van ${code}` })).toBeVisible();
  const table = page.getByRole("table", { name: "Stock on hand" });
  expect(await table.getByRole("row").count()).toBe(
    1 + (await table.getByText("Low", { exact: true }).count()),
  );
});

test("a refused move of stock passes the accessibility checks", async ({
  page,
  trading,
  person,
  signIn,
  expectAccessible,
}) => {
  await signIn(
    `/inventory/transfer?from=${trading.store.id}&to=${trading.van.id}`,
    await person("Storekeeper"),
  );
  await chooseProduct(page, trading.product.name);
  await page.getByLabel(/^Pack/).selectOption({ label: "Carton" });
  await page.getByLabel(/^Quantity/).fill("99999");
  await page.getByRole("button", { name: "Move stock" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not enough stock" })).toBeVisible();
  await expectAccessible();
});

test("the Remove button of a line names its product, and a line can be taken out", async ({
  page,
  trading,
  person,
  signIn,
}) => {
  await signIn(`/inventory/receive?warehouse=${trading.store.id}`, await person("Storekeeper"));
  await chooseProduct(page, trading.product.name);
  await page.getByRole("button", { name: "Add a product" }).click();
  await expect(page.getByRole("button", { name: `Remove ${trading.product.name}` })).toBeVisible();
  await page.getByRole("button", { name: "Remove product 2" }).click();
  await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
});

test("the inventory pages pass the accessibility checks and fit a phone", async ({
  page,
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
