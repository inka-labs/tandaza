// The orders area through the browser and the real API.
import { type ApiHelper, expect, type Trading, test } from "./fixtures";

interface OrderBody {
  id: string;
  number: string;
  status: string;
  total: string;
  lines: { quantity: string }[];
}

/** What the page writes for an amount the API sent: grouped in thousands. Only the test does this. */
const shown = (value: string) => Number(value).toLocaleString("en-US", { minimumFractionDigits: 2 });

let counter = 0;
/** A van of its own holding `cartons`, so no test depends on what another left on the shared one. */
async function newVan(api: ApiHelper, trading: Trading, cartons: string, assignedUserId?: string) {
  counter += 1;
  const code = `V${Date.now().toString(36)}${counter}`.toUpperCase();
  const van = await api.post<{ id: string; name: string }>("/api/v1/inventory/warehouses", {
    code,
    name: `Van ${code}`,
    kind: "van",
    ...(assignedUserId ? { assigned_user_id: assignedUserId } : {}),
  });
  await api.post("/api/v1/inventory/transfers", {
    from_warehouse_id: trading.store.id,
    to_warehouse_id: van.id,
    lines: [{ product_id: trading.product.id, product_unit_id: trading.product.carton, quantity: cartons }],
  });
  return van;
}

function sale(trading: Trading, vanId: string, unit: "packet" | "carton", quantity: string, confirm = false) {
  return {
    customer_id: trading.customer.id,
    warehouse_id: vanId,
    lines: [{ product_unit_id: trading.product[unit], quantity }],
    confirm,
  };
}

async function chooseCustomer(page: import("@playwright/test").Page, name: string) {
  await page.getByRole("button", { name: "Customer", exact: true }).click();
  await page.locator("[cmdk-item]").filter({ hasText: name }).click();
}

test("sell from a van: the server's totals are shown, and Sell now lands on a confirmed order", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const van = await newVan(api, trading, "2");
  await signIn("/orders/new");

  await chooseCustomer(page, trading.customer.name);
  await page.getByLabel("Sold from").selectOption(van.id);
  await page.getByRole("button", { name: "Add products" }).click();
  await page.getByRole("button", { name: `Add ${trading.product.name}, Packet` }).click();
  const quantity = page.getByLabel(`Quantity of ${trading.product.name}, Packet`);
  await expect(quantity).toBeFocused();
  await quantity.fill("10");

  // The page shows what the API says for this sale; the test asks the API too and never adds anything up.
  const quoted = await api.post<{ total: string; subtotal: string }>("/api/v1/orders/quote", {
    customer_id: trading.customer.id,
    warehouse_id: van.id,
    lines: [{ product_unit_id: trading.product.packet, quantity: "10" }],
  });
  const totals = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Totals", exact: true }) });
  await expect(totals.getByText(shown(quoted.total)).first()).toBeVisible();
  await expect(totals.getByText(shown(quoted.subtotal))).toBeVisible();
  await expect(page.getByText("Stock is there for every product.")).toBeVisible();

  const sent = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().endsWith("/orders"),
  );
  await page.getByRole("button", { name: "Sell now" }).click();
  const body = (await sent).postDataJSON();
  expect(body).toMatchObject({ confirm: true, customer_id: trading.customer.id, warehouse_id: van.id });
  expect(body.lines).toEqual([{ product_unit_id: trading.product.packet, quantity: "10" }]);

  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/SO-\d+ sold/)).toBeVisible();

  const stored = await api.get<OrderBody>(`/api/v1/orders/${body.id}`);
  expect(stored.status).toBe("confirmed");
  expect(stored.total).toBe(quoted.total);
});

test("not enough stock is said on the line and under the totals, and a draft can still be saved", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const van = await newVan(api, trading, "1");
  await signIn("/orders/new");
  await chooseCustomer(page, trading.customer.name);
  await page.getByLabel("Sold from").selectOption(van.id);
  await page.getByRole("button", { name: "Add products" }).click();
  await page.getByRole("button", { name: `Add ${trading.product.name}, Carton` }).click();
  await page.getByLabel(`Quantity of ${trading.product.name}, Carton`).fill("40");

  const quoted = await api.post<{ stock: { on_hand: string; needed: string }[] }>("/api/v1/orders/quote", {
    customer_id: trading.customer.id,
    warehouse_id: van.id,
    lines: [{ product_unit_id: trading.product.carton, quantity: "40" }],
  });
  await expect(page.getByRole("heading", { name: "Not enough stock" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Not enough stock/ })).toBeVisible();
  const entry = quoted.stock[0];
  await expect(
    page.getByText(new RegExp(`on hand ${shown(entry?.on_hand ?? "")?.replace(".00", "")}`)),
  ).toBeVisible();
  await expect(
    page.getByText(new RegExp(`needed ${shown(entry?.needed ?? "").replace(".00", "")}`)),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sell now" })).toBeDisabled();

  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm order" })).toBeVisible();
});

test("confirming a draft whose goods have gone is refused in the dialog, and the draft stays", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const van = await newVan(api, trading, "1");
  const draft = await api.post<OrderBody>("/api/v1/orders", sale(trading, van.id, "carton", "1"));
  // Another sale takes the van's stock.
  await api.post("/api/v1/orders", sale(trading, van.id, "carton", "1", true));

  await signIn(`/orders/${draft.id}`);
  await page.getByRole("button", { name: "Confirm order" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirm order" }).click();
  await expect(dialog.getByText(/Not enough stock of/)).toBeVisible();
  await dialog.getByRole("button", { name: "Keep as draft" }).click();
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  expect((await api.get<OrderBody>(`/api/v1/orders/${draft.id}`)).status).toBe("draft");
});

test("a draft can be cancelled, and then it is found under cancelled orders", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const van = await newVan(api, trading, "1");
  const draft = await api.post<OrderBody>("/api/v1/orders", sale(trading, van.id, "packet", "3"));
  await signIn(`/orders/${draft.id}`);

  await page.getByRole("button", { name: "Cancel order" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel order" }).click();
  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(`${draft.number} cancelled`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirm order" })).toHaveCount(0);

  await page.goto("/orders?status=cancelled");
  await expect(page.getByRole("link", { name: draft.number })).toBeVisible();
});

test("a person with one van of their own opens a sale with that van chosen", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const supervisor = await person("Supervisor");
  const users = await api.get<{ items: { id: string; email: string }[] }>("/api/v1/users", {
    query: { limit: 200 },
  });
  const me = users.items.find((one) => one.email === supervisor.email);
  if (!me) throw new Error("the supervisor was not found");
  const van = await newVan(api, trading, "1", me.id);

  await signIn("/orders/new", supervisor);
  await expect(page.getByLabel("Sold from")).toHaveValue(van.id);
  await expect(page.getByLabel("Sold by")).toContainText(supervisor.fullName);
});

test("the list keeps its filters in the address and clears them", async ({ page, api, trading, signIn }) => {
  const van = await newVan(api, trading, "2");
  const first = await api.post<OrderBody>("/api/v1/orders", sale(trading, van.id, "packet", "2", true));
  const second = await api.post<OrderBody>("/api/v1/orders", sale(trading, van.id, "packet", "3"));

  await signIn("/orders");
  await expect(page.getByRole("link", { name: first.number })).toBeVisible();
  await expect(page.getByRole("link", { name: second.number })).toBeVisible();

  await page.getByLabel("Status").selectOption("draft");
  await expect(page).toHaveURL(/\?status=draft$/);
  await expect(page.getByRole("link", { name: second.number })).toBeVisible();
  await expect(page.getByRole("link", { name: first.number })).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel("Status")).toHaveValue("draft");
  await page.getByRole("searchbox", { name: "Search orders", exact: true }).fill("no such customer");
  await expect(page.getByText("No orders match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("link", { name: first.number })).toBeVisible();
});

test("a role that may look but not sell sees no way to sell", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const van = await newVan(api, trading, "1");
  const draft = await api.post<OrderBody>("/api/v1/orders", sale(trading, van.id, "packet", "1"));
  await signIn("/orders", await person("Accountant"));

  await expect(page.getByRole("link", { name: draft.number })).toBeVisible();
  await expect(page.getByRole("link", { name: "New sale" })).toHaveCount(0);

  await page.getByRole("link", { name: draft.number }).click();
  await expect(page.getByRole("heading", { name: draft.number })).toBeVisible();
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm order" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);

  await page.goto("/orders/new");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
});

test("a role without orders access has no menu entry and no page", async ({ page, person, signIn }) => {
  await signIn("/orders", await person("Storekeeper"));
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Orders", exact: true })).toHaveCount(0);
});

test("an order that is not there is simply not found", async ({ page, signIn }) => {
  await signIn("/orders/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Order not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to orders" }).click();
  await expect(page).toHaveURL(/\/orders$/);
});

test("the order pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  trading,
  signIn,
  expectAccessible,
}) => {
  const van = await newVan(api, trading, "2");
  const order = await api.post<OrderBody>("/api/v1/orders", sale(trading, van.id, "packet", "4", true));
  await signIn("/orders");
  await expect(page.getByRole("link", { name: order.number })).toBeVisible();
  await expectAccessible();

  await page.goto(`/orders/${order.id}`);
  await expect(page.getByRole("heading", { name: order.number })).toBeVisible();
  await expectAccessible();

  await page.goto("/orders/new");
  await chooseCustomer(page, trading.customer.name);
  await page.getByLabel("Sold from").selectOption(van.id);
  await page.getByRole("button", { name: "Add products" }).click();
  await page.getByRole("button", { name: `Add ${trading.product.name}, Packet` }).click();
  await expect(page.getByText("Stock is there for every product.")).toBeVisible();
  await expectAccessible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/orders", `/orders/${order.id}`, "/orders/new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});
