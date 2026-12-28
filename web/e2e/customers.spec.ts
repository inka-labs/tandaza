// The customers area through the browser and the real API: the worked example for every other area.
import { expect, test } from "./fixtures";

test("add a customer, find it in the list, change it, and switch it off", async ({ page, api, signIn }) => {
  await signIn("/customers");
  await expect(page.getByText("No customers yet")).toBeVisible();

  // Add
  await page.getByRole("link", { name: "Add customer" }).first().click();
  await page.getByLabel("Name").fill("Upendo Kiosk Buruburu");
  await page.getByLabel("Code").fill("C0100");
  await page.getByLabel(/^Phone/).fill("+254700000100");
  await page.getByLabel(/^Credit limit/).fill("5000.50");
  await page.getByRole("button", { name: "Add customer" }).click();

  await expect(page.getByRole("heading", { name: "Upendo Kiosk Buruburu" })).toBeVisible();
  await expect(page).toHaveURL(/\/customers\/[0-9a-f-]{36}$/);
  await expect(page.getByText("5,000.50")).toBeVisible();
  await expect(page.getByText("Customer added")).toBeVisible();

  // The API holds exactly what was typed.
  const stored = await api.get<{ items: { name: string; credit_limit: string; phone: string }[] }>(
    "/api/v1/customers",
    {
      query: { q: "C0100" },
    },
  );
  expect(stored.items).toMatchObject([
    { name: "Upendo Kiosk Buruburu", credit_limit: "5000.50", phone: "+254700000100" },
  ]);

  // Find
  await page.getByRole("link", { name: "Customers", exact: true }).first().click();
  await page.getByRole("searchbox", { name: "Search customers" }).fill("upendo");
  await expect(page).toHaveURL(/\?q=upendo$/);
  await expect(page.getByRole("table", { name: "Customers" }).getByRole("row")).toHaveCount(2);

  // Change: only the phone is sent, and the page shows the stored result.
  await page.getByRole("link", { name: "Upendo Kiosk Buruburu" }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Upendo Kiosk Buruburu");
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByLabel(/^Phone/).fill("+254711111111");
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await saved).postDataJSON()).toEqual({ phone: "+254711111111" });
  await expect(page.getByText("+254711111111")).toBeVisible();

  // Switch off: it leaves the default list, and can still be found.
  await page.getByRole("button", { name: "Switch off" }).click();
  await expect(page.getByRole("button", { name: "Switch on" })).toBeVisible();
  await page.goto("/customers");
  await expect(page.getByText("No customers yet")).toBeVisible();
  await page.goto("/customers?state=off");
  await expect(page.getByRole("link", { name: "Upendo Kiosk Buruburu" })).toBeVisible();
});

test("what the API refuses is said beside the field it is about", async ({ page, api, signIn }) => {
  await api.post("/api/v1/customers", { code: "C0200", name: "Neema Wholesalers" });
  await signIn("/customers/new");

  await page.getByLabel("Name").fill("Another Outlet");
  await page.getByLabel("Code").fill("C0200");
  await page.getByLabel(/^Credit limit/).fill("12.345");
  await page.getByRole("button", { name: "Add customer" }).click();

  // The API checks the shape of the values first.
  const limit = page.getByLabel(/^Credit limit/);
  await expect(limit).toHaveAttribute("aria-invalid", "true");
  await expect(limit).toBeFocused();
  await expect(page.getByText("Use at most 2 decimal places.")).toBeVisible();

  await limit.fill("12.34");
  await expect(page.getByText("Use at most 2 decimal places.")).toBeHidden();
  await page.getByRole("button", { name: "Add customer" }).click();

  // Then that the code is free.
  await expect(page.getByText("Another customer already has this code.")).toBeVisible();
  await expect(page.getByLabel("Code")).toBeFocused();
  await expect(page).toHaveURL(/\/customers\/new$/);
  // Nothing typed was lost.
  await expect(page.getByLabel("Name")).toHaveValue("Another Outlet");
});

test("a role that may look but not change sees no way to change", async ({ page, api, person, signIn }) => {
  const customer = await api.post<{ id: string }>("/api/v1/customers", { code: "C0300", name: "Jamii Cafe" });
  await signIn("/customers", await person("Accountant"));

  await expect(page.getByRole("link", { name: "Jamii Cafe" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add customer" })).toHaveCount(0);

  await page.getByRole("link", { name: "Jamii Cafe" }).click();
  await expect(page.getByRole("heading", { name: "Jamii Cafe" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Switch off" })).toHaveCount(0);
  // An accountant sees what the customer owes.
  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();

  await page.goto(`/customers/${customer.id}/edit`);
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
});

test("a customer of another company is simply not found", async ({ page, signIn }) => {
  await signIn("/customers/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Customer not found" })).toBeVisible();
  await page.getByRole("link", { name: "Back to customers" }).click();
  await expect(page).toHaveURL(/\/customers$/);
});

test("categories can be added, renamed and switched off", async ({ page, signIn }) => {
  await signIn("/customers/categories");
  await expect(page.getByText("No categories yet")).toBeVisible();

  await page.getByRole("link", { name: "Add category" }).click();
  await page.getByLabel("Name").fill("Kiosk");
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByRole("link", { name: "Kiosk" })).toBeVisible();

  await page.getByRole("link", { name: "Kiosk" }).click();
  await page.getByLabel("Name").fill("Kiosk and duka");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("link", { name: "Kiosk and duka" })).toBeVisible();

  await page.getByRole("button", { name: "Switch off Kiosk and duka" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Kiosk and duka" })).toContainText("Switched off");
});

test("a button whose save takes a moment keeps the keyboard, and the next Tab goes on from it", async ({
  page,
  api,
  signIn,
}) => {
  // Names of this test's own: the tests in a file share one company.
  const slow = "Slow Save Duka";
  for (const name of ["Slow Save Mart", "Slow Save Wholesaler", slow])
    await api.post("/api/v1/customer-categories", { name });
  // Every change takes half a second to come back, as it may on a slow connection.
  await page.route("**/api/v1/customer-categories/**", async (route) => {
    if (route.request().method() !== "GET") await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await signIn("/customers/categories");
  await page.getByRole("button", { name: `Switch off ${slow}`, exact: true }).focus();
  await page.keyboard.press("Enter");

  // While it works, and after: the keyboard is on the button that was pressed, never on nothing.
  await page.waitForTimeout(150);
  await expect(page.getByRole("button", { name: new RegExp(`^Switch (off|on) ${slow}$`) })).toBeFocused();
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: slow, exact: true }) });
  await expect(row).toContainText("Switched off");
  await expect(page.getByRole("button", { name: `Switch on ${slow}`, exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("link", { name: slow, exact: true })).toBeFocused();
});

test("the customer pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  signIn,
  expectAccessible,
}) => {
  const customer = await api.post<{ id: string }>("/api/v1/customers", {
    code: "C0400",
    name: "Tumaini Supermarket Parklands",
  });
  await signIn("/customers");
  await expect(page.getByRole("link", { name: "Tumaini Supermarket Parklands" })).toBeVisible();
  await expectAccessible();

  await page.goto(`/customers/${customer.id}`);
  await expect(page.getByRole("heading", { name: "Tumaini Supermarket Parklands" })).toBeVisible();
  await expectAccessible();

  await page.goto("/customers/new");
  await expect(page.getByLabel("Name")).toBeVisible();
  await expectAccessible();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/customers", `/customers/${customer.id}`, "/customers/new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});
