// The signed-in person's own account through the browser and the real API: their details, their
// password, and where the page sits (outside every section of the menu).
import { randomBytes } from "node:crypto";
import { type ApiHelper, expect, test } from "./fixtures";

interface Role {
  id: string;
  name: string;
}

const unique = () => randomBytes(3).toString("hex");

async function roleId(api: ApiHelper, name: string): Promise<string> {
  const roles = await api.get<Role[]>("/api/v1/roles");
  const found = roles.find((one) => one.name === name);
  if (!found) throw new Error(`No role called ${name}`);
  return found.id;
}

test("change your own password: wrong current first, then the right one", async ({
  page,
  api,
  company,
  signIn,
}) => {
  const tag = unique();
  const mine = {
    email: `throwaway${tag}@${company.slug}.example.com`,
    password: `Old-${randomBytes(8).toString("hex")}`,
    fullName: `Throwaway ${tag}`,
  };
  await api.post("/api/v1/users", {
    email: mine.email,
    full_name: mine.fullName,
    password: mine.password,
    role_id: await roleId(api, "Storekeeper"),
  });
  await signIn("/account", mine);

  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
  await expect(page.getByText(mine.email)).toBeVisible();

  await page.getByLabel("Current password").fill("not-my-password");
  await page.getByLabel("New password").fill("a-brand-new-password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("That is not your current password.")).toBeVisible();
  await expect(page.getByLabel("Current password")).toHaveValue("");
  await expect(page.getByLabel("Current password")).toBeFocused();
  await expect(page).toHaveURL(/\/account$/);

  await page.getByLabel("Current password").fill(mine.password);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  // The sign-in page says why it is showing.
  await expect(page.getByText("Your password has been changed. Sign in with the new one.")).toBeVisible();

  const old = await page.request.post("/api/v1/auth/login", {
    data: { tenant: company.slug, email: mine.email, password: mine.password },
  });
  expect(old.status()).toBe(401);
  const fresh = await page.request.post("/api/v1/auth/login", {
    data: { tenant: company.slug, email: mine.email, password: "a-brand-new-password" },
  });
  expect(fresh.ok()).toBe(true);
});

test("a person can change their own name and phone", async ({ page, api, company, signIn }) => {
  const tag = unique();
  const mine = {
    email: `own${tag}@${company.slug}.example.com`,
    password: `Pw-${randomBytes(8).toString("hex")}`,
    fullName: `Own Name ${tag}`,
  };
  const made = await api.post<{ id: string }>("/api/v1/users", {
    email: mine.email,
    full_name: mine.fullName,
    password: mine.password,
    role_id: await roleId(api, "Sales Rep"),
  });
  await signIn("/account", mine);
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByLabel("Name").fill(`Renamed ${tag}`);
  await page.getByRole("button", { name: "Save details" }).click();
  expect((await saved).postDataJSON()).toEqual({ full_name: `Renamed ${tag}` });
  await expect(page.getByText("Details saved")).toBeVisible();
  // The bar asks for the person again, and the API holds the new name.
  await expect(page.getByRole("banner")).toContainText(`Renamed ${tag}`);
  const stored = await api.get<{ full_name: string }>(`/api/v1/users/${made.id}`);
  expect(stored.full_name).toBe(`Renamed ${tag}`);
  await page.reload();
  await expect(page.getByLabel("Name")).toHaveValue(`Renamed ${tag}`);
});

test("the account page is reached from the person's menu and belongs to no section", async ({
  page,
  signIn,
  expectAccessible,
}) => {
  // The administrator has a Settings section; the account page must not sit under its tabs.
  await signIn("/");
  await page
    .getByRole("banner")
    .getByRole("button", { name: /E2E Administrator/ })
    .click();
  await page.getByRole("menuitem", { name: "Your account" }).click();

  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /pages$/ })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sections" }).locator("[aria-current]")).toHaveCount(0);
  await expectAccessible();

  // The old address under Settings is gone, and says so plainly.
  await page.goto("/settings/account");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
});

test("the person's menu stays inside a phone's screen, with a margin on both sides, however long the name", async ({
  page,
  api,
  company,
  signIn,
}) => {
  const tag = unique();
  const mine = {
    email: `long${tag}@${company.slug}.example.com`,
    password: `Pw-${randomBytes(8).toString("hex")}`,
    fullName: `Wanjiru Nyambura Kamau-Otieno of the Kilimanjaro Highlands Depot ${tag}`,
  };
  await api.post("/api/v1/users", {
    email: mine.email,
    full_name: mine.fullName,
    password: mine.password,
    role_id: await roleId(api, "Sales Rep"),
  });
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await signIn("/", mine);
    await page
      .getByRole("banner")
      .getByRole("button", { name: /Wanjiru Nyambura/ })
      .click();
    const menu = page.getByRole("menu");
    // The whole name, on as many lines as it needs.
    await expect(menu).toContainText(mine.fullName);
    const box = await menu.boundingBox();
    if (!box) throw new Error("The menu has no box");
    expect(box.x).toBeGreaterThanOrEqual(8);
    expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
    await page.keyboard.press("Escape");
  }
});

test("the account page fits a phone", async ({ page, signIn, expectAccessible }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn("/account");
  await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
  await expect(page.getByLabel("Current password")).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  await expectAccessible();
});
