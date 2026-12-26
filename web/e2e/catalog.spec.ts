// The catalog area through the browser and the real API.
import { expect, test } from "./fixtures";

const unique = () => Math.random().toString(36).slice(2, 8).toUpperCase();

interface Product {
  id: string;
  sku: string;
  name: string;
  units: { id: string; name: string }[];
}

test("add a product, price its packs on the default list, and find the prices after a reload", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const sku = `T-${unique()}`;
  await signIn("/catalog/products");
  await page.getByRole("link", { name: "Add product" }).first().click();
  await page.getByLabel("SKU").fill(sku);
  await page.getByLabel("Name", { exact: true }).fill(`Test tea ${sku}`);
  await page.getByRole("button", { name: "Add another pack" }).click();
  await page.getByLabel("Pack name").nth(1).fill("Carton");
  await page.getByLabel("Base units in pack").nth(1).fill("12");
  await page.getByRole("button", { name: "Add product" }).click();

  await expect(page.getByRole("heading", { name: `Test tea ${sku}` })).toBeVisible();
  await expect(page.getByText("Product added")).toBeVisible();
  // Nothing is priced yet, on any list.
  await expect(page.getByRole("table", { name: "Prices of this product on every price list" })).toContainText(
    "No price yet",
  );

  // The price list, opened on this product's packs.
  await page.getByRole("link", { name: "Standard" }).first().click();
  await expect(page).toHaveURL(new RegExp(`q=${sku}`));
  const packet = page.getByRole("textbox", { name: `Price for Test tea ${sku}, Packet` });
  const carton = page.getByRole("textbox", { name: `Price for Test tea ${sku}, Carton` });
  await expect(packet).toHaveValue("");
  await expect(page.getByText("No price yet")).toHaveCount(2);
  await packet.fill("55.5");
  await carton.fill("600");
  await expect(page.getByText("2 changes not saved")).toBeVisible();
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByText("Prices saved")).toBeVisible();
  await expect(page.getByText(/not saved/)).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("textbox", { name: `Price for Test tea ${sku}, Packet` })).toHaveValue("55.50");
  await expect(page.getByRole("textbox", { name: `Price for Test tea ${sku}, Carton` })).toHaveValue(
    "600.00",
  );

  // What the API holds.
  const stored = await api.get<{ items: { price: string | null }[] }>(
    `/api/v1/catalog/price-lists/${trading.priceList.id}/prices`,
    { query: { q: sku } },
  );
  expect(stored.items.map((row) => row.price).sort()).toEqual(["55.50", "600.00"]);
});

test("a pack waiting for a price is found with the Waiting filter, and leaves it once priced", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const sku = `W-${unique()}`;
  await api.post("/api/v1/catalog/products", {
    sku,
    name: `Waiting ${sku}`,
    units: [{ name: "Packet", factor: "1" }],
  });
  await signIn(`/catalog/price-lists/${trading.priceList.id}?show=waiting&q=${sku}`);
  await expect(page.getByRole("link", { name: `Waiting ${sku}` })).toBeVisible();
  await page.getByRole("textbox", { name: `Price for Waiting ${sku}, Packet` }).fill("10");
  await page.getByRole("button", { name: "Save prices" }).click();
  // Priced, so it is no longer waiting: the search finds nothing.
  await expect(page.getByText("No prices match")).toBeVisible();
});

test("a price refused by the API is marked on its row, and nothing was saved", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const sku = `R-${unique()}`;
  const made = await api.post<Product>("/api/v1/catalog/products", {
    sku,
    name: `Refused ${sku}`,
    units: [
      { name: "Packet", factor: "1" },
      { name: "Carton", factor: "6" },
    ],
  });
  await signIn(`/catalog/price-lists/${trading.priceList.id}?q=${sku}`);
  await page.getByRole("textbox", { name: `Price for Refused ${sku}, Packet` }).fill("12.50");
  await page.getByRole("textbox", { name: `Price for Refused ${sku}, Carton` }).fill("12.345");
  await page.getByRole("button", { name: "Save prices" }).click();

  const bad = page.getByRole("textbox", { name: `Price for Refused ${sku}, Carton` });
  await expect(bad).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Enter a number like 12.50.")).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  // The edits are still there, and the good price was not saved either.
  await expect(page.getByRole("textbox", { name: `Price for Refused ${sku}, Packet` })).toHaveValue("12.50");
  await expect(page.getByText("2 changes not saved")).toBeVisible();
  const stored = await api.get<{ items: { price: string | null }[] }>(
    `/api/v1/catalog/price-lists/${trading.priceList.id}/prices`,
    { query: { q: made.sku } },
  );
  expect(stored.items.map((row) => row.price)).toEqual([null, null]);

  await bad.fill("12.40");
  await page.getByRole("button", { name: "Save prices" }).click();
  await expect(page.getByText("Prices saved")).toBeVisible();
});

test("a SKU that is taken is said beside SKU, and nothing is added", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  await signIn("/catalog/products/new");
  await page.getByLabel("SKU").fill(trading.product.sku);
  await page.getByLabel("Name", { exact: true }).fill("Another tea");
  await page.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByText("Another product already has this sku.")).toBeVisible();
  await expect(page.getByLabel("SKU")).toBeFocused();
  await expect(page).toHaveURL(/\/catalog\/products\/new$/);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Another tea");
  const found = await api.get<{ total: number }>("/api/v1/catalog/products", { query: { q: "Another tea" } });
  expect(found.total).toBe(0);
});

test("a pack can be added, changed and removed on the product page", async ({ page, api, signIn }) => {
  const sku = `P-${unique()}`;
  const made = await api.post<Product>("/api/v1/catalog/products", {
    sku,
    name: `Packs ${sku}`,
    units: [{ name: "Packet", factor: "1" }],
  });
  await signIn(`/catalog/products/${made.id}`);
  const packs = page.getByRole("table", { name: "Packs of this product" });
  await page.getByLabel("Pack name").fill("Carton");
  await page.getByLabel(/^Base units in pack/).fill("24");
  await page.getByRole("button", { name: "Add pack" }).click();
  await expect(page.getByText("Pack added")).toBeVisible();
  await expect(packs.getByRole("row", { name: /^Carton/ })).toContainText("24 packets");

  await page.getByRole("button", { name: "Change Carton pack" }).click();
  await page.getByLabel(/^Base units in pack/).fill("20");
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByRole("button", { name: "Save pack" }).click();
  expect((await saved).postDataJSON()).toEqual({ factor: "20" });
  await expect(packs.getByRole("row", { name: /^Carton/ })).toContainText("20 packets");

  await page.getByRole("button", { name: "Remove Carton pack" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove pack" }).click();
  await expect(packs.getByRole("row", { name: /^Carton/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Packet pack" })).toHaveCount(0);
});

test("a role that may look but not change sees no way to change", async ({
  page,
  trading,
  person,
  signIn,
}) => {
  await signIn("/catalog/products", await person("Supervisor"));
  await expect(page.getByRole("link", { name: trading.product.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add product" })).toHaveCount(0);

  await page.getByRole("link", { name: trading.product.name }).click();
  await expect(page.getByRole("heading", { name: trading.product.name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add pack" })).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Prices of this product on every price list" })).toContainText(
    "100.00",
  );

  await page.goto(`/catalog/price-lists/${trading.priceList.id}`);
  await expect(page.getByRole("heading", { name: "Standard" })).toBeVisible();
  await expect(page.getByText("2,280.00")).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Price for/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Remove price/ })).toHaveCount(0);

  for (const path of ["/catalog/products/new", "/catalog/categories/new", "/catalog/price-lists/new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  }
});

test("filters live in the address, and survive a reload and the back button", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const category = await api.post<{ id: string }>("/api/v1/catalog/categories", { name: `Cat ${unique()}` });
  const sku = `F-${unique()}`;
  await api.post("/api/v1/catalog/products", {
    sku,
    name: `Filtered ${sku}`,
    category_id: category.id,
    units: [{ name: "Packet", factor: "1" }],
  });
  await signIn("/catalog/products");
  await page.getByRole("searchbox", { name: "Search products" }).fill(sku);
  await expect(page).toHaveURL(new RegExp(`q=${sku}`));
  await expect(page.getByRole("table", { name: "Products" }).getByRole("row")).toHaveCount(2);

  await page.getByLabel("State").selectOption("all");
  await expect(page).toHaveURL(/state=all/);
  await page.reload();
  await expect(page.getByLabel("State")).toHaveValue("all");
  await expect(page.getByRole("link", { name: `Filtered ${sku}` })).toBeVisible();

  await page.getByRole("searchbox", { name: "Search products" }).fill("zzzz-nothing");
  await expect(page.getByText("No products match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).last().click();
  await expect(page.getByRole("link", { name: trading.product.name })).toBeVisible();
});

test("a price list can be added as the default, and a category added, refused twice and switched off", async ({
  page,
  signIn,
}) => {
  const list = `Wholesale ${unique()}`;
  await signIn("/catalog/price-lists/new");
  await page.getByLabel("Name", { exact: true }).fill(list);
  await page.getByLabel("Make this the default list").check();
  await page.getByRole("button", { name: "Add price list" }).click();
  await expect(page.getByRole("heading", { name: list })).toBeVisible();
  await expect(page.getByText("Default list")).toBeVisible();
  await page.getByRole("link", { name: "Price lists", exact: true }).first().click();
  await expect(
    page.getByRole("table", { name: "Price lists" }).getByText("Default", { exact: true }),
  ).toHaveCount(1);

  const name = `Spices ${unique()}`;
  await page.goto("/catalog/categories/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("link", { name })).toBeVisible();

  await page.goto("/catalog/categories/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveAccessibleDescription(
    /Another product categor/,
  );
  await expect(page).toHaveURL(/\/categories\/new$/);

  await page.goto("/catalog/categories");
  await page.getByRole("button", { name: `Switch off ${name}` }).click();
  await expect(page.getByRole("link", { name })).toHaveCount(0);
  await page.getByLabel("State").selectOption("off");
  await expect(page.getByRole("link", { name })).toBeVisible();
});

test("the catalog pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  trading,
  signIn,
  expectAccessible,
}) => {
  const category = await api.post<{ id: string }>("/api/v1/catalog/categories", { name: `Axe ${unique()}` });
  const paths = [
    "/catalog/products",
    `/catalog/products/${trading.product.id}`,
    "/catalog/products/new",
    "/catalog/categories",
    `/catalog/categories/${category.id}/edit`,
    "/catalog/price-lists",
    "/catalog/price-lists/new",
    `/catalog/price-lists/${trading.priceList.id}`,
  ];
  await signIn(paths[0]);
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("status", { name: /Loading/ })).toHaveCount(0);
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
