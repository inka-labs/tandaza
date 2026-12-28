// The way in and the way out, through the real sign-in page and the real API.
import { expect, test } from "./fixtures";

test("the wrong password is refused in the API's words, and the right one opens the day's book", async ({
  page,
  company,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page).toHaveTitle("Sign in · Tandaza");

  await page.getByLabel("Company").fill(company.slug);
  await page.getByLabel("Email").fill(company.adminEmail);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Wrong company, email or password.");

  await page.getByLabel("Password", { exact: true }).fill(company.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();
  await expect(page).toHaveTitle("Today's book · Tandaza");
  // An administrator's menu has every section.
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
    "Today",
    "Sales",
    "Collections",
    "Inventory",
    "Products",
    "Territories",
    "Settings",
  ]);
});

test("the sign-in survives a reload, and the token is nowhere a script can read", async ({
  page,
  company,
  signIn,
}) => {
  await signIn("/");
  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();

  const stored = await page.evaluate(
    () => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie,
  );
  expect(stored).not.toMatch(/eyJ/); // the start of every token the API issues
  expect(stored).not.toContain(company.password);
});

test("someone not signed in is asked to, and lands on the page they were opening", async ({
  page,
  company,
}) => {
  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.getByLabel("Company").fill(company.slug);
  await page.getByLabel("Email").fill(company.adminEmail);
  await page.getByLabel("Password", { exact: true }).fill(company.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/customers$/);
});

test("signing out ends the sign-in on the server, so going back does not get back in", async ({
  page,
  signIn,
}) => {
  await signIn("/customers");
  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: /E2E Administrator/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const refreshed = await page.request.post("/api/v1/auth/refresh", { data: {} });
  expect(refreshed.status()).toBe(401);
});

test("each role gets its own menu, and a page outside it says so instead of failing", async ({
  page,
  person,
  signIn,
}) => {
  await signIn("/", await person("Storekeeper"));
  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
    "Today",
    "Inventory",
    "Products",
  ]);
  await expect(page.getByRole("link", { name: "New sale" })).toHaveCount(0);

  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
});

test("the sign-in page and the front page pass the accessibility checks", async ({
  page,
  signIn,
  expectAccessible,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expectAccessible();

  await signIn("/");
  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();
  await expectAccessible();
});

test("on a phone the menu opens as one list of every page", async ({ page, signIn }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn("/");
  await expect(page.getByRole("navigation", { name: "Sections" })).toBeHidden();

  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("navigation", { name: "All pages" }).getByRole("link", { name: "Customers" }).click();

  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "All pages" })).toBeHidden();
  // Nothing is wider than the screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("on a phone the tab of the page in view is whole, though the row of tabs is wider than the screen", async ({
  page,
  api,
  signIn,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Inventory has four pages, and their names do not fit a phone side by side.
  for (const [path, name] of [
    ["/inventory/warehouses", "Warehouses and vans"],
    ["/inventory/entries", "Stock statement"],
    ["/inventory/balances", "Stock on hand"],
  ] as const) {
    await signIn(path);
    const tab = page.getByRole("navigation", { name: "Inventory pages" }).getByRole("link", { name });
    await expect(tab).toHaveAttribute("aria-current", "page");
    // Whole, give or take the fraction of a pixel a sideways scroll rounds away.
    await expect(tab).toBeInViewport({ ratio: 0.99 });
  }

  // And when the person moves to another of the section's pages without the app reloading, by a link
  // in the page (a tab clicked here would be scrolled into view by the click itself).
  await api.post("/api/v1/inventory/warehouses", { code: `S${Date.now() % 100000}`, name: "Side store" });
  await signIn("/inventory/warehouses");
  const tabs = page.getByRole("navigation", { name: "Inventory pages" });
  await expect(tabs.getByRole("link", { name: "Warehouses and vans" })).toBeInViewport({ ratio: 0.99 });
  await page
    .getByRole("link", { name: /^See stock/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Stock on hand" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Stock on hand" })).toBeInViewport({ ratio: 0.99 });
});
