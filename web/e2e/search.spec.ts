// The search page through the browser and the real API: one box, three kinds, each for the roles that may see it.
// There is no page here that takes an id (the area serves /search and nothing under it), so there is no
// malformed-id address to open.
import { expect, test } from "./fixtures";

const LIST_CALLS = /\/api\/v1\/(orders|customers|catalog\/products)\?/;
const BAR = "Search orders, customers and products";
const FIELD = "Search orders, customers, products";

let counter = 0;
/** A word, a code and a number to make customers nobody else has: what a search finds is only this test's. */
function unique() {
  counter += 1;
  const stamp = `${Date.now().toString(36)}${counter}`;
  return { word: `Tz${stamp}`, code: `S${stamp}`.toUpperCase() };
}

test("search from the bar: outlets and their orders, each with the way on to the full list", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const mine = unique();
  const cafeName = `${mine.word} Cafe Ruiru`;
  const marketName = `${mine.word} Supermarket Buruburu`;
  const cafe = await api.post<{ id: string }>("/api/v1/customers", { code: `${mine.code}A`, name: cafeName });
  const market = await api.post<{ id: string }>("/api/v1/customers", {
    code: `${mine.code}B`,
    name: marketName,
  });
  const order = await api.post<{ id: string; number: string }>("/api/v1/orders", {
    customer_id: market.id,
    warehouse_id: trading.van.id,
    lines: [{ product_unit_id: trading.product.carton, quantity: "1" }],
    confirm: true,
  });

  await signIn("/");
  await page.getByRole("searchbox", { name: BAR }).fill(mine.word);
  await page.getByRole("searchbox", { name: BAR }).press("Enter");

  await expect(page).toHaveURL(new RegExp(`/search\\?q=${mine.word}$`));
  await expect(page.getByRole("heading", { level: 1, name: `Results for "${mine.word}"` })).toBeVisible();

  const customers = page.getByRole("table", { name: `Customers matching "${mine.word}"` });
  await expect(customers.getByRole("link", { name: cafeName })).toHaveAttribute(
    "href",
    `/customers/${cafe.id}`,
  );
  await expect(customers.getByRole("link", { name: marketName })).toBeVisible();

  // Every order row carries its stamp.
  const orders = page.getByRole("table", { name: `Orders matching "${mine.word}"` });
  const sale = orders.getByRole("row").filter({ hasText: order.number });
  await expect(sale).toContainText(marketName);
  await expect(sale).toContainText("Confirmed");
  await expect(sale.getByRole("link", { name: order.number })).toHaveAttribute("href", `/orders/${order.id}`);
  const rows = await orders.getByRole("row").count();
  expect(rows - 1, "at most five orders").toBeLessThanOrEqual(5);
  await expect(page.getByRole("link", { name: /^(See all \d+ orders|Open in Orders)$/ })).toHaveAttribute(
    "href",
    `/orders?q=${mine.word}`,
  );

  // The page shows the API's count of what matches, not one of its own.
  const found = await api.get<{ total: number }>("/api/v1/orders", { query: { q: mine.word, limit: 5 } });
  const link = page.getByRole("link", { name: /^(See all \d+ orders|Open in Orders)$/ });
  await expect(link).toHaveText(found.total > 5 ? `See all ${found.total} orders` : "Open in Orders");

  await customers.getByRole("link", { name: marketName }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${market.id}$`));
});

test("five rows at most, and See all opens a list that holds every match, switched-off ones too", async ({
  page,
  api,
  signIn,
}) => {
  const mine = unique();
  const made: { id: string }[] = [];
  for (let n = 1; n <= 6; n++)
    made.push(
      await api.post<{ id: string }>("/api/v1/customers", {
        code: `${mine.code}${n}`,
        name: `${mine.word} Kiosk ${n}`,
      }),
    );
  await api.patch(`/api/v1/customers/${made[5]?.id}`, { is_active: false });

  const text = `${mine.word} Kiosk`;
  await signIn(`/search?q=${encodeURIComponent(text)}`);
  const customers = page.getByRole("table", { name: `Customers matching "${text}"` });
  await expect(customers.getByRole("row")).toHaveCount(1 + 5);
  const all = page.getByRole("link", { name: "See all 6 customers" });
  await expect(all).toHaveAttribute("href", `/customers?q=${encodeURIComponent(text)}&state=all`);

  await all.click();
  await expect(page.getByRole("link", { name: `${mine.word} Kiosk 6` })).toBeVisible();
  await expect(page.getByRole("table", { name: "Customers" }).getByRole("row")).toHaveCount(1 + 6);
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
    "/catalog/products?q=TEA-BLK&state=all",
  );
  // The row shows the SKU in its own cell and the packs under Packs.
  await expect(row.getByRole("cell", { name: trading.product.sku, exact: true })).toBeVisible();
  await expect(row.getByRole("link", { name: trading.product.name })).toHaveAttribute(
    "href",
    `/catalog/products/${trading.product.id}`,
  );
  await expect(page.getByRole("heading", { name: "Orders" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Customers" })).toHaveCount(0);
});

test("a storekeeper's search never asks for orders or customers", async ({ page, person, signIn }) => {
  const word = unique().word;
  const asked: string[] = [];
  page.on("request", (request) => {
    // Only what the search asks for; the front page makes calls of its own.
    const url = new URL(request.url());
    if (LIST_CALLS.test(request.url()) && url.searchParams.has("q")) asked.push(url.pathname);
  });
  await signIn("/", await person("Storekeeper"));
  await page.getByRole("searchbox", { name: BAR }).fill(word);
  await page.getByRole("searchbox", { name: BAR }).press("Enter");

  await expect(page.getByText(`No results for "${word}"`)).toBeVisible();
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

  const mine = unique();
  const outlet = await api.post<{ id: string }>("/api/v1/customers", {
    code: mine.code,
    name: `${mine.word} Split Outlet`,
  });
  const text = `${mine.word} Split`;
  const sell = (rep_id?: string) =>
    api.post("/api/v1/orders", {
      customer_id: outlet.id,
      warehouse_id: trading.van.id,
      lines: [{ product_unit_id: trading.product.packet, quantity: "1" }],
      confirm: true,
      rep_id,
    });
  await sell(repId);
  await sell();

  await signIn(`/search?q=${encodeURIComponent(text)}`, rep);
  const own = page.getByRole("table", { name: `Orders matching "${text}"` });
  await expect(own.getByRole("row")).toHaveCount(2);
  await expect(own).toContainText(rep.fullName);
  await expect(own).not.toContainText("E2E Administrator");

  await page.context().clearCookies();
  await signIn(`/search?q=${encodeURIComponent(text)}`);
  const everyone = page.getByRole("table", { name: `Orders matching "${text}"` });
  await expect(everyone.getByRole("row")).toHaveCount(3);
  await expect(everyone).toContainText(rep.fullName);
  await expect(everyone).toContainText("E2E Administrator");
});

test("nothing found says so once, without tables", async ({ page, signIn }) => {
  await signIn("/search?q=zzzxq");
  await expect(page.getByText('No results for "zzzxq"')).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("text that is too long is no search: the invitation, no list asked for, and typing again searches", async ({
  page,
  trading,
  signIn,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (LIST_CALLS.test(request.url())) asked.push(request.url());
  });
  await signIn(`/search?q=${"a".repeat(101)}`);
  await expect(page.getByText("Search Tandaza")).toBeVisible();
  await expect(page).toHaveTitle("Search \u00b7 Tandaza");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("table")).toHaveCount(0);
  expect(asked).toEqual([]);

  await page.getByRole("searchbox", { name: FIELD }).fill("tea");
  await expect(page).toHaveURL(/\/search\?q=tea$/);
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
  await expect(
    page
      .getByRole("table", { name: /^Customers matching/ })
      .getByRole("link", { name: trading.customer.name }),
  ).toBeVisible();
  await expectAccessible();

  await page.goto("/search");
  await expect(page.getByText("Search Tandaza")).toBeVisible();
  await expectAccessible();

  await page.goto("/search?q=zzzxq");
  await expect(page.getByText('No results for "zzzxq"')).toBeVisible();
  await expectAccessible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [`/search?q=${trading.customer.name.split(" ")[0]}`, "/search", "/search?q=zzzxq"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});
