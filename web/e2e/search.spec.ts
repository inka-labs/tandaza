// The search page through the browser and the real API: one box, three kinds, each for the roles that may see it.
import { expect, test } from "./fixtures";

const LIST_CALLS = /\/api\/v1\/(orders|customers|catalog\/products)\?/;
const BAR = "Search orders, customers and products";
const FIELD = "Search orders, customers, products";

test("search from the bar: outlets and their orders, each with the way on to the full list", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const cafe = await api.post<{ id: string }>("/api/v1/customers", {
    code: "C0501",
    name: "Baraka Cafe Ruiru",
  });
  const market = await api.post<{ id: string }>("/api/v1/customers", {
    code: "C0502",
    name: "Baraka Supermarket Buruburu",
  });
  const order = await api.post<{ id: string; number: string }>("/api/v1/orders", {
    customer_id: market.id,
    warehouse_id: trading.van.id,
    lines: [{ product_unit_id: trading.product.carton, quantity: "1" }],
    confirm: true,
  });

  await signIn("/");
  await page.getByRole("searchbox", { name: BAR }).fill("baraka");
  await page.getByRole("searchbox", { name: BAR }).press("Enter");

  await expect(page).toHaveURL(/\/search\?q=baraka$/);
  await expect(page.getByRole("heading", { level: 1, name: 'Results for "baraka"' })).toBeVisible();

  const customers = page.getByRole("table", { name: 'Customers matching "baraka"' });
  await expect(customers.getByRole("link", { name: "Baraka Cafe Ruiru" })).toHaveAttribute(
    "href",
    `/customers/${cafe.id}`,
  );
  await expect(customers.getByRole("link", { name: "Baraka Supermarket Buruburu" })).toBeVisible();

  // Every order row carries its stamp.
  const orders = page.getByRole("table", { name: 'Orders matching "baraka"' });
  const sale = orders.getByRole("row").filter({ hasText: order.number });
  await expect(sale).toContainText("Baraka Supermarket Buruburu");
  await expect(sale).toContainText("Confirmed");
  await expect(sale.getByRole("link", { name: order.number })).toHaveAttribute("href", `/orders/${order.id}`);
  const rows = await orders.getByRole("row").count();
  expect(rows - 1, "at most five orders").toBeLessThanOrEqual(5);
  await expect(page.getByRole("link", { name: /^(See all \d+ orders|Open in Orders)$/ })).toHaveAttribute(
    "href",
    "/orders?q=baraka",
  );

  // The page shows the API's count of what matches, not one of its own.
  const found = await api.get<{ total: number }>("/api/v1/orders", { query: { q: "baraka", limit: 5 } });
  const link = page.getByRole("link", { name: /^(See all \d+ orders|Open in Orders)$/ });
  await expect(link).toHaveText(found.total > 5 ? `See all ${found.total} orders` : "Open in Orders");

  await customers.getByRole("link", { name: "Baraka Supermarket Buruburu" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${market.id}$`));
});

test("an accountant finds an order by its number", async ({ page, api, trading, person, signIn }) => {
  const order = await api.post<{ id: string; number: string }>("/api/v1/orders", {
    customer_id: trading.customer.id,
    warehouse_id: trading.van.id,
    lines: [{ product_unit_id: trading.product.packet, quantity: "3" }],
    confirm: true,
  });
  await signIn(`/search?q=${order.number}`, await person("Accountant"));

  const orders = page.getByRole("table", { name: `Orders matching "${order.number}"` });
  await expect(orders.getByRole("row")).toHaveCount(2); // the heading row and the one order
  await expect(orders.getByRole("link", { name: order.number })).toHaveAttribute(
    "href",
    `/orders/${order.id}`,
  );
  await expect(page.getByText(`No customers match "${order.number}"`)).toBeVisible();
  await expect(page.getByText(`No products match "${order.number}"`)).toBeVisible();
});

test("a storekeeper searches products only, by SKU", async ({ page, trading, person, signIn }) => {
  await signIn("/search?q=TEA-BLK", await person("Storekeeper"));

  const products = page.getByRole("table", { name: 'Products matching "TEA-BLK"' });
  const row = products.getByRole("row").filter({ hasText: trading.product.sku });
  await expect(row).toContainText(trading.product.name);
  await expect(row).toContainText("Packet, Carton");
  await expect(page.getByRole("link", { name: /^(See all \d+ products|Open in Products)$/ })).toHaveAttribute(
    "href",
    "/catalog/products?q=TEA-BLK",
  );
  await expect(page.getByRole("heading", { name: "Orders" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Customers" })).toHaveCount(0);
});

test("a storekeeper's search never asks for orders or customers", async ({ page, person, signIn }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    // Only what the search asks for; the front page makes calls of its own.
    const url = new URL(request.url());
    if (LIST_CALLS.test(request.url()) && url.searchParams.has("q")) asked.push(url.pathname);
  });
  await signIn("/", await person("Storekeeper"));
  await page.getByRole("searchbox", { name: BAR }).fill("baraka");
  await page.getByRole("searchbox", { name: BAR }).press("Enter");

  await expect(page.getByText('No results for "baraka"')).toBeVisible();
  // The dev server may send a request twice (the first is cancelled on remount), so the kinds are compared, not the count.
  expect([...new Set(asked)]).toEqual(["/api/v1/catalog/products"]);
});

test("a rep's search shows only that rep's own orders", async ({ page, api, trading, person, signIn }) => {
  const rep = await person("Sales Rep");
  const people = await api.get<
    { id: string; full_name: string }[] | { items: { id: string; full_name: string }[] }
  >("/api/v1/people", { query: { can: "orders.create" } });
  const reps = Array.isArray(people) ? people : people.items;
  const repId = reps.find((one) => one.full_name === rep.fullName)?.id;
  expect(repId, "the rep is offered by list_people").toBeTruthy();

  await api.post("/api/v1/customers", { code: "C0510", name: "Wema Split Outlet" });
  const outlet = (
    await api.get<{ items: { id: string }[] }>("/api/v1/customers", { query: { q: "Wema Split" } })
  ).items[0];
  const sell = (rep_id?: string) =>
    api.post("/api/v1/orders", {
      customer_id: outlet?.id,
      warehouse_id: trading.van.id,
      lines: [{ product_unit_id: trading.product.packet, quantity: "1" }],
      confirm: true,
      rep_id,
    });
  await sell(repId);
  await sell();

  await signIn("/search?q=Wema%20Split", rep);
  const own = page.getByRole("table", { name: 'Orders matching "Wema Split"' });
  await expect(own.getByRole("row")).toHaveCount(2);
  await expect(own).toContainText(rep.fullName);
  await expect(own).not.toContainText("E2E Administrator");

  await page.context().clearCookies();
  await signIn("/search?q=Wema%20Split");
  const everyone = page.getByRole("table", { name: 'Orders matching "Wema Split"' });
  await expect(everyone.getByRole("row")).toHaveCount(3);
  await expect(everyone).toContainText(rep.fullName);
  await expect(everyone).toContainText("E2E Administrator");
});

test("nothing found says so once, without tables", async ({ page, signIn }) => {
  await signIn("/search?q=zzzxq");
  await expect(page.getByText('No results for "zzzxq"')).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("text that is too long is refused in the API's words, and typing again clears it", async ({
  page,
  trading,
  signIn,
}) => {
  await signIn(`/search?q=${"a".repeat(101)}`);
  await expect(page.getByRole("alert")).toContainText("Use at most 100 characters.");
  await expect(page.getByRole("table")).toHaveCount(0);

  await page.getByRole("searchbox", { name: FIELD }).fill("tea");
  await expect(page).toHaveURL(/\/search\?q=tea$/);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("link", { name: trading.product.name })).toBeVisible();
});

test("without text there is only an invitation, and no list is asked for", async ({ page, signIn }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (LIST_CALLS.test(request.url())) asked.push(request.url());
  });
  await signIn("/search");
  await expect(page.getByText("Search Tandaza")).toBeVisible();
  await expect(page.getByRole("searchbox", { name: FIELD })).toBeFocused();

  await page.goto("/search?q=%20%20");
  await expect(page.getByText("Search Tandaza")).toBeVisible();
  expect(asked).toEqual([]);
});

test("the search pages pass the accessibility checks and fit a phone", async ({
  page,
  trading,
  signIn,
  expectAccessible,
}) => {
  await signIn(`/search?q=${trading.customer.name.split(" ")[0]}`);
  await expect(page.getByRole("link", { name: trading.customer.name })).toBeVisible();
  await expectAccessible();

  await page.goto("/search");
  await expect(page.getByText("Search Tandaza")).toBeVisible();
  await expectAccessible();

  await page.goto("/search?q=zzzxq");
  await expect(page.getByText('No results for "zzzxq"')).toBeVisible();
  await expectAccessible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/search?q=Baraka", "/search", "/search?q=zzzxq"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});
