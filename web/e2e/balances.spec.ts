// The balances area through the browser and the real API: who owes, which invoices are unpaid, and one
// customer's account. Every figure on screen is checked against what the API holds, never worked out here.
import { randomBytes } from "node:crypto";
import { expect, type Trading, test } from "./fixtures";

interface Order {
  id: string;
  number: string;
  total: string;
}
interface Payment {
  id: string;
  number: string;
}
interface Statement {
  balance: string;
  items: { entry_type: string; reference_number: string; reference_id: string; balance: string }[];
}

const written = (amount: string) => Number(amount).toLocaleString("en-KE", { minimumFractionDigits: 2 });
const ACCOUNTS_PINK = "rgb(249, 220, 225)";

/** A customer of its own, so no test depends on what another left on the books. */
async function newCustomer(api: { post: <T>(path: string, body?: unknown) => Promise<T> }, name: string) {
  const code = `B${randomBytes(3).toString("hex").toUpperCase()}`;
  return api.post<{ id: string; code: string; name: string }>("/api/v1/customers", { code, name });
}

async function sell(
  api: { post: <T>(path: string, body?: unknown) => Promise<T> },
  trading: Trading,
  customerId: string,
) {
  return api.post<Order>("/api/v1/orders", {
    customer_id: customerId,
    warehouse_id: trading.van.id,
    lines: [{ product_unit_id: trading.product.carton, quantity: "1" }],
    confirm: true,
  });
}

test("the customer who owes appears with the API's balance, and the statement shows each line tinted by desk", async ({
  page,
  api,
  trading,
  signIn,
  person,
}) => {
  const name = `Wanjiru Duka ${randomBytes(2).toString("hex")}`;
  const customer = await newCustomer(api, name);
  const order = await sell(api, trading, customer.id);
  const payment = await api.post<Payment>("/api/v1/payments", {
    customer_id: customer.id,
    amount: "500.00",
    method: "cash",
    allocations: [{ order_id: order.id, amount: "500.00" }],
  });
  const stored = await api.get<Statement>(`/api/v1/balances/customers/${customer.id}/statement`);

  await signIn("/balances", await person("Accountant"));
  await expect(page.getByRole("heading", { name: "Customer balances" })).toBeVisible();
  await expect(page.getByText("Amounts in KSh")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search customers" }).fill(name);
  const row = page
    .getByRole("table", { name: "Customer balances" })
    .getByRole("row")
    .filter({ hasText: name });
  await expect(row).toContainText(written(stored.balance));

  await row.getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`/balances/customers/${customer.id}$`));
  await expect(page.getByRole("heading", { name })).toBeVisible();
  const now = page.getByText("Balance now (KSh)").locator("xpath=following-sibling::dd");
  await expect(now).toContainText(written(stored.balance));
  await expect(now).toContainText("Owes");

  const lines = page.getByRole("table", { name: `Statement for ${name}` });
  const sale = lines.getByRole("row").filter({ hasText: order.number });
  const paid = lines.getByRole("row").filter({ hasText: payment.number });
  await expect(sale).toContainText("Invoice");
  await expect(paid).toContainText("Payment");
  await expect(paid).toHaveCSS("background-color", ACCOUNTS_PINK);
  await expect(sale).not.toHaveCSS("background-color", ACCOUNTS_PINK);
  // Each line carries the balance after it, as the API worked it out.
  for (const one of stored.items) {
    await expect(lines.getByRole("row").filter({ hasText: one.reference_number })).toContainText(
      written(one.balance),
    );
  }
  // The accountant may open payments and orders from here.
  await expect(sale.getByRole("link", { name: order.number })).toHaveAttribute("href", `/orders/${order.id}`);
  await expect(paid.getByRole("link", { name: payment.number })).toHaveAttribute(
    "href",
    `/payments/${payment.id}`,
  );
});

test("filters live in the address, customers who owe nothing are left out until asked for, and back returns", async ({
  page,
  api,
  signIn,
}) => {
  const name = `Settled Kiosk ${randomBytes(2).toString("hex")}`;
  await newCustomer(api, name);

  await signIn("/balances");
  await page.getByRole("searchbox", { name: "Search customers" }).fill(name);
  await expect(page).toHaveURL(/\?q=Settled/);
  await expect(page.getByText("No customers match")).toBeVisible();

  await page.getByLabel("Include customers who owe nothing or have paid ahead").click();
  await expect(page).toHaveURL(/all=1/);
  await expect(page.getByRole("link", { name })).toBeVisible();
  // Said in words by the API's standing, so no sign needs explaining.
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText("Nothing owed");
  await expect(page.getByText(/negative balance/i)).toHaveCount(0);

  // The address alone is enough to open the same list.
  await page.reload();
  await expect(page.getByRole("link", { name })).toBeVisible();
  await expect(page.getByLabel("Include customers who owe nothing or have paid ahead")).toBeChecked();
});

test("unpaid invoices show the API's figures, and choosing a customer narrows them to that customer", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const name = `Chase Me Cafe ${randomBytes(2).toString("hex")}`;
  const customer = await newCustomer(api, name);
  const order = await sell(api, trading, customer.id);
  const other = await sell(api, trading, trading.customer.id);
  const stored = await api.get<{ items: { number: string; paid: string; outstanding: string }[] }>(
    "/api/v1/balances/invoices",
    { query: { customer_id: customer.id } },
  );
  expect(stored.items).toHaveLength(1);

  await signIn("/balances/invoices");
  const table = page.getByRole("table", { name: "Unpaid invoices" });
  await expect(table.getByRole("row").filter({ hasText: other.number })).toBeVisible();

  await page.getByRole("button", { name: "Customer" }).click();
  await page.getByPlaceholder("Type a name or code").fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();

  await expect(page).toHaveURL(new RegExp(`customer=${customer.id}`));
  await expect(table.getByRole("row")).toHaveCount(2);
  const row = table.getByRole("row").filter({ hasText: order.number });
  await expect(row).toContainText(name);
  await expect(row).toContainText(written(stored.items[0]?.outstanding ?? ""));
  await expect(row.getByRole("link", { name: order.number })).toHaveAttribute("href", `/orders/${order.id}`);
  await expect(row.getByRole("link", { name })).toHaveAttribute("href", `/balances/customers/${customer.id}`);
});

test("a customer with nothing unpaid is told so, and can go back to everyone's", async ({
  page,
  api,
  signIn,
}) => {
  const customer = await newCustomer(api, `Paid Up Shop ${randomBytes(2).toString("hex")}`);
  await signIn(`/balances/invoices?customer=${customer.id}`);
  await expect(page.getByText("Nothing unpaid for this customer")).toBeVisible();
  await page.getByRole("button", { name: "Show all customers" }).click();
  await expect(page).toHaveURL(/\/balances\/invoices$/);
});

test("the statement button on a customer's account leads to that customer's unpaid invoices", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const name = `Link Test Shop ${randomBytes(2).toString("hex")}`;
  const customer = await newCustomer(api, name);
  const order = await sell(api, trading, customer.id);

  await signIn(`/balances/customers/${customer.id}`);
  // The menu has a tab of the same name; this is the button in the page itself.
  await page.getByRole("main").getByRole("link", { name: "Unpaid invoices" }).click();
  await expect(page).toHaveURL(new RegExp(`/balances/invoices\\?customer=${customer.id}$`));
  await expect(page.getByRole("row").filter({ hasText: order.number })).toBeVisible();
});

test("a role without customers or geography sees only what it may use; one with routes sees the filter", async ({
  page,
  person,
  signIn,
}) => {
  await signIn("/balances", await person("Accountant"));
  await expect(page.getByRole("heading", { name: "Customer balances" })).toBeVisible();
  await expect(page.getByLabel("Route")).toHaveCount(0);

  await page.goto("/balances/invoices");
  await expect(page.getByRole("heading", { name: "Unpaid invoices" })).toBeVisible();
  await expect(page.getByLabel("Route")).toHaveCount(0);
  // Nothing on these pages changes anything, so there is no button to change anything.
  await expect(page.getByRole("button", { name: /^(Record|Add|Save|Confirm|Reject)/ })).toHaveCount(0);

  await signIn("/balances", await person("Supervisor"));
  await expect(page.getByLabel("Route")).toBeVisible();
});

test("a role without balances.view is shown the no-access page, and nothing is asked of the API", async ({
  page,
  person,
  signIn,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/balances")) asked.push(request.url());
  });
  await signIn("/", await person("Storekeeper"));
  await expect(page.getByRole("link", { name: "Customer balances" })).toHaveCount(0);

  for (const path of [
    "/balances",
    "/balances/invoices",
    "/balances/customers/00000000-0000-4000-8000-000000000000",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  }
  expect(asked).toEqual([]);
});

test("a customer the API does not know is simply not found", async ({ page, signIn }) => {
  await signIn("/balances/customers/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Customer not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to customer balances" }).click();
  await expect(page).toHaveURL(/\/balances$/);
});

test("an address with a malformed id is a page that is not found, not an error panel", async ({
  page,
  signIn,
}) => {
  await signIn("/balances/customers/abc");
  await expect(page.getByRole("heading", { name: "Customer not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to customer balances" })).toHaveAttribute(
    "href",
    "/balances",
  );
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the balances pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  trading,
  signIn,
  expectAccessible,
}) => {
  const name = `Wide Check Wholesalers ${randomBytes(2).toString("hex")}`;
  const customer = await newCustomer(api, name);
  await sell(api, trading, customer.id);
  const pages = ["/balances", "/balances/invoices", `/balances/customers/${customer.id}`];

  await signIn(pages[0]);
  for (const path of pages) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("table").getByRole("row")).not.toHaveCount(1);
    await expectAccessible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of pages) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("table").getByRole("row")).not.toHaveCount(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});

test("choosing a route narrows the balances to that route, in the address and in the rows", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const tag = randomBytes(2).toString("hex");
  const region = await api.post<{ id: string }>("/api/v1/geography/regions", { name: `Region ${tag}` });
  const territory = await api.post<{ id: string }>("/api/v1/geography/territories", {
    region_id: region.id,
    name: `Territory ${tag}`,
  });
  const here = await api.post<{ id: string; name: string }>("/api/v1/geography/routes", {
    territory_id: territory.id,
    name: `Here ${tag}`,
  });
  const inside = await api.post<{ id: string; name: string }>("/api/v1/customers", {
    code: `R${randomBytes(3).toString("hex").toUpperCase()}`,
    name: `On Route ${tag}`,
    route_id: here.id,
  });
  const outside = await newCustomer(api, `Off Route ${tag}`);
  await sell(api, trading, inside.id);
  await sell(api, trading, outside.id);

  await signIn("/balances", await person("Supervisor"));
  const table = page.getByRole("table", { name: "Customer balances" });
  await page.getByRole("searchbox", { name: "Search customers" }).fill(tag);
  await expect(table.getByRole("row").filter({ hasText: outside.name })).toBeVisible();

  await page.getByLabel("Route").selectOption({ label: here.name });
  await expect(page).toHaveURL(new RegExp(`route=${here.id}`));
  await expect(table.getByRole("row").filter({ hasText: inside.name })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: outside.name })).toHaveCount(0);
});

test("a customer who paid ahead is said to have, by the API's standing", async ({ page, api, signIn }) => {
  const name = `Ahead Shop ${randomBytes(2).toString("hex")}`;
  const customer = await newCustomer(api, name);
  await api.post("/api/v1/payments", { customer_id: customer.id, amount: "700.00", method: "cash" });
  const stored = await api.get<Statement>(`/api/v1/balances/customers/${customer.id}/statement`);
  expect(stored.balance.startsWith("-")).toBe(true);

  await signIn(`/balances/customers/${customer.id}`);
  const now = page.getByText("Balance now (KSh)").locator("xpath=following-sibling::dd");
  await expect(now).toContainText("700.00");
  await expect(now).toContainText("Paid ahead");
  await expect(now).not.toContainText("Owes");
});
