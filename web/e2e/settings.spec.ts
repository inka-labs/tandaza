// The settings area through the browser and the real API: people, roles and the signed-in person's account.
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

test("add a user and find them in the list", async ({ page, company, signIn }) => {
  const tag = unique();
  const email = `new${tag}@${company.slug}.example.com`;
  await signIn("/settings/users");
  await page.getByRole("link", { name: "Add user" }).click();

  await expect(page.getByText(company.slug).first()).toBeVisible();
  await page.getByLabel("Full name").fill(`Neema Njeri ${tag}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Phone/).fill("0712 345 678");
  await page.getByLabel("Role").selectOption({ label: "Storekeeper" });
  await page.getByLabel("Password", { exact: true }).fill(`Pw-${randomBytes(8).toString("hex")}`);
  await page.getByRole("button", { name: "Add user" }).click();

  await expect(page).toHaveURL(/\/settings\/users$/);
  await expect(page.getByText("User added")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search users" }).fill(email);
  const row = page.getByRole("row").filter({ hasText: `Neema Njeri ${tag}` });
  await expect(row).toContainText("Storekeeper");
  await expect(row).toContainText("Active");
  await expect(row).toContainText("0712 345 678");
});

test("what the API refuses about a role is said beside the role, and nothing is created", async ({
  page,
  api,
  company,
  signIn,
}) => {
  const tag = unique();
  await api.post("/api/v1/roles", { name: `User clerk ${tag}`, permissions: ["users.manage"] });
  const clerkRole = await roleId(api, `User clerk ${tag}`);
  const clerk = {
    email: `clerk${tag}@${company.slug}.example.com`,
    password: `Pw-${randomBytes(8).toString("hex")}`,
    fullName: `Clerk ${tag}`,
  };
  await api.post("/api/v1/users", {
    email: clerk.email,
    full_name: clerk.fullName,
    password: clerk.password,
    role_id: clerkRole,
  });
  const adminRole = await roleId(api, "Administrator");

  await signIn("/settings/users/new", clerk);
  await expect(page.getByRole("option", { name: `User clerk ${tag}` })).toBeAttached();
  const offered = await page.getByLabel("Role").locator("option").allTextContents();
  expect(offered).not.toContain("Administrator");
  expect(offered).not.toContain("Supervisor");
  expect(offered).toContain(`User clerk ${tag}`);

  // Ask for the role anyway: the page never offers it, but the API is the one that decides.
  await page.route("**/api/v1/users", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.continue({
      postData: JSON.stringify({ ...route.request().postDataJSON(), role_id: adminRole }),
    });
  });
  await page.getByLabel("Full name").fill("Sneaky Admin");
  await page.getByLabel("Email").fill(`sneaky${tag}@${company.slug}.example.com`);
  await page.getByLabel("Password", { exact: true }).fill("a-long-password-1");
  await page.getByLabel("Role").selectOption({ label: `User clerk ${tag}` });
  await page.getByRole("button", { name: "Add user" }).click();

  await expect(page.getByText("You cannot give a role that allows more than your own.")).toBeVisible();
  await expect(page.getByLabel("Role")).toBeFocused();
  const found = await api.get<{ total: number }>("/api/v1/users", { query: { q: "Sneaky" } });
  expect(found.total).toBe(0);
});

test("an email already in use is said beside Email, and what was typed stays", async ({
  page,
  person,
  signIn,
}) => {
  const supervisor = await person("Supervisor");
  await signIn("/settings/users/new");
  await page.getByLabel("Full name").fill("Another Person");
  await page.getByLabel("Email").fill(supervisor.email);
  await page.getByLabel("Role").selectOption({ label: "Storekeeper" });
  await page.getByLabel("Password", { exact: true }).fill("a-long-password-1");
  await page.getByRole("button", { name: "Add user" }).click();

  await expect(page.getByText("Another user already has this email.")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByLabel("Full name")).toHaveValue("Another Person");
  await expect(page).toHaveURL(/\/settings\/users\/new$/);
});

test("a role that may look but not change sees no way to change", async ({ page, person, signIn }) => {
  const supervisor = await person("Supervisor");
  const storekeeper = await person("Storekeeper");
  await signIn("/settings/users", supervisor);

  await expect(page.getByRole("row").filter({ hasText: storekeeper.fullName })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add user" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: storekeeper.fullName })).toHaveCount(0);

  await page.goto("/settings/users/new");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();

  await page.goto("/settings/roles");
  await expect(page.getByRole("link", { name: "Add role" })).toHaveCount(0);
  await page.getByRole("link", { name: "Storekeeper" }).click();
  await expect(page.getByRole("heading", { name: "Storekeeper" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(page.getByLabel("Role name")).toHaveCount(0);

  // Not even by address.
  await page.goto("/settings/roles/new");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Add role" })).toHaveCount(0);
});

test("filters and the page are in the address", async ({ page, api, company, signIn }) => {
  const tag = unique();
  const rep = await roleId(api, "Sales Rep");
  for (const name of ["Alpha", "Bravo"]) {
    await api.post("/api/v1/users", {
      email: `${name.toLowerCase()}${tag}@${company.slug}.example.com`,
      full_name: `${name} Rep ${tag}`,
      password: "a-long-password-1",
      role_id: rep,
    });
  }
  await signIn(`/settings/users?role=${rep}&state=active`);

  await expect(page.getByLabel("Role")).toHaveValue(rep);
  await expect(page.getByRole("row").filter({ hasText: `Alpha Rep ${tag}` })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "E2E Administrator" })).toHaveCount(0);

  await page.getByRole("searchbox", { name: "Search users" }).fill(`bravo${tag}`);
  await expect(page).toHaveURL(new RegExp(`q=bravo${tag}`));
  await expect(page.getByRole("table", { name: "Users" }).getByRole("row")).toHaveCount(2);

  // The address alone is enough to come back to the same list.
  await page.reload();
  await expect(page.getByRole("searchbox", { name: "Search users" })).toHaveValue(`bravo${tag}`);
  await expect(page.getByLabel("Role")).toHaveValue(rep);
});

test("change a user, switch them off and on again", async ({ page, api, company, signIn }) => {
  const tag = unique();
  const user = await api.post<{ id: string }>("/api/v1/users", {
    email: `mwangi${tag}@${company.slug}.example.com`,
    full_name: `Mwangi ${tag}`,
    password: "a-long-password-1",
    role_id: await roleId(api, "Sales Rep"),
  });
  await signIn(`/settings/users/${user.id}/edit`);

  // Only what changed is sent.
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled();
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByLabel(/^Phone/).fill("0722 000 111");
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await saved).postDataJSON()).toEqual({ phone: "0722 000 111" });
  await expect(page).toHaveURL(/\/settings\/users$/);

  await page.goto(`/settings/users/${user.id}/edit`);
  await page.getByRole("button", { name: "Switch off user" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Switch off user" }).click();
  await expect(page.getByRole("button", { name: "Switch on user" })).toBeVisible();
  expect((await api.get<{ is_active: boolean }>(`/api/v1/users/${user.id}`)).is_active).toBe(false);

  await page.getByRole("button", { name: "Switch on user" }).click();
  await expect(page.getByRole("button", { name: "Switch off user" })).toBeVisible();
  expect((await api.get<{ is_active: boolean }>(`/api/v1/users/${user.id}`)).is_active).toBe(true);
});

test("make a role with a prerequisite, change it, and remove it", async ({ page, signIn }) => {
  const tag = unique();
  await signIn("/settings/roles");
  await page.getByRole("link", { name: "Add role" }).click();
  await page.getByLabel("Role name").fill(`Depot clerk ${tag}`);
  await page.getByLabel("Confirm or reject payments").check();
  await expect(page.getByLabel("See everyone's payments")).toBeChecked();
  await expect(page.getByLabel("See own payments")).toBeChecked();
  await page.getByRole("button", { name: "Add role" }).click();

  await expect(page).toHaveURL(/\/settings\/roles$/);
  const row = page.getByRole("row").filter({ hasText: `Depot clerk ${tag}` });
  await expect(row).toContainText("Collections");

  // Unticking what others need unticks them.
  await page.getByRole("link", { name: `Depot clerk ${tag}` }).click();
  await page.getByLabel("See own payments").uncheck();
  await expect(page.getByLabel("Confirm or reject payments")).not.toBeChecked();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/settings\/roles$/);
  await expect(row).toContainText("Nothing");

  // Nobody holds it, so it can go.
  await page.getByRole("link", { name: `Depot clerk ${tag}` }).click();
  await page.getByRole("button", { name: "Remove role" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove role" }).click();
  await expect(page).toHaveURL(/\/settings\/roles$/);
  await expect(page.getByRole("link", { name: `Depot clerk ${tag}` })).toHaveCount(0);
});

test("the Administrator role opens read-only", async ({ page, api, signIn }) => {
  const admin = await roleId(api, "Administrator");
  await signIn(`/settings/roles/${admin}/edit`);
  await expect(
    page.getByText("The Administrator role always has every permission and cannot be edited."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove role" })).toHaveCount(0);
});

test("a role held by someone cannot be removed", async ({ page, api, person, signIn }) => {
  // Someone must hold the role for this to mean anything, whichever tests ran before this one.
  await person("Sales Rep");
  const rep = await roleId(api, "Sales Rep");
  await signIn(`/settings/roles/${rep}/edit`);
  await expect(page.getByLabel("Role name")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove role" })).toHaveCount(0);
});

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
  await signIn("/settings/account", mine);

  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible();
  await expect(page.getByText(mine.email)).toBeVisible();

  await page.getByLabel("Current password").fill("not-my-password");
  await page.getByLabel("New password").fill("a-brand-new-password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("That is not your current password.")).toBeVisible();
  await expect(page.getByLabel("Current password")).toHaveValue("");
  await expect(page.getByLabel("Current password")).toBeFocused();
  await expect(page).toHaveURL(/\/settings\/account$/);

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
  await api.post("/api/v1/users", {
    email: mine.email,
    full_name: mine.fullName,
    password: mine.password,
    role_id: await roleId(api, "Sales Rep"),
  });
  await signIn("/settings/account", mine);
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByLabel("Name").fill(`Renamed ${tag}`);
  await page.getByRole("button", { name: "Save details" }).click();
  expect((await saved).postDataJSON()).toEqual({ full_name: `Renamed ${tag}` });
  await expect(page.getByText("Details saved")).toBeVisible();
});

test("the settings pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  signIn,
  expectAccessible,
}) => {
  const rep = await roleId(api, "Sales Rep");
  await signIn("/settings/users");
  await expect(page.getByRole("table", { name: "Users" })).toBeVisible();
  await expectAccessible();

  const paths = [
    "/settings/users",
    "/settings/users/new",
    "/settings/roles",
    "/settings/roles/new",
    `/settings/roles/${rep}/edit`,
    "/settings/account",
  ];
  for (const path of paths.slice(1)) {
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
