// The geography area through the browser and the real API: regions, territories, routes and who works
// each route. The company is shared by every test in this file, so each test makes records under
// names of its own and looks only for those.
import { randomBytes } from "node:crypto";
import { type ApiHelper, expect, test } from "./fixtures";

const unique = (word: string) => `${word} ${randomBytes(3).toString("hex")}`;

interface Made {
  id: string;
  name: string;
}

const region = (api: ApiHelper, name = unique("Region")) =>
  api.post<Made>("/api/v1/geography/regions", { name });
const territory = (api: ApiHelper, regionId: string, name = unique("Territory")) =>
  api.post<Made>("/api/v1/geography/territories", { region_id: regionId, name });
const route = (api: ApiHelper, territoryId: string, name = unique("Route"), repId?: string) =>
  api.post<Made>("/api/v1/geography/routes", {
    territory_id: territoryId,
    name,
    ...(repId ? { assigned_user_id: repId } : {}),
  });

/** A user who can sell, under a name of their own so a test can find exactly them. */
async function rep(api: ApiHelper, name = unique("Rep")): Promise<Made> {
  const roles = await api.get<{ id: string; name: string }[]>("/api/v1/roles");
  const held = roles.find((one) => one.name === "Sales Rep");
  if (!held) throw new Error("The company has no Sales Rep role");
  const email = `${name.toLowerCase().replaceAll(" ", "")}@example.com`;
  const made = await api.post<{ id: string }>("/api/v1/users", {
    email,
    full_name: name,
    password: `Pw-${randomBytes(9).toString("hex")}`,
    role_id: held.id,
  });
  return { id: made.id, name };
}

test("drill down from a region to its routes and who works them, and back", async ({ page, api, signIn }) => {
  const person = await rep(api);
  const nairobi = await region(api);
  const westlands = await territory(api, nairobi.id);
  const kangemi = await route(api, westlands.id, unique("Kangemi"), person.id);
  await region(api); // another region, to be told apart from
  await signIn("/geography");

  await expect(page.getByRole("link", { name: nairobi.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: nairobi.name, exact: true }).click();
  await expect(page).toHaveURL(/region=[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: `Territories in ${nairobi.name}` })).toBeVisible();
  const territories = page.getByRole("table", { name: `Territories in ${nairobi.name}` });
  await expect(territories.getByRole("link", { name: westlands.name, exact: true })).toBeVisible();
  // The region's routes are listed together even before a territory is chosen.
  await expect(page.getByRole("heading", { name: `Routes in ${nairobi.name}` })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(kangemi.name) })).toBeVisible();

  await territories.getByRole("link", { name: westlands.name, exact: true }).click();
  await expect(page).toHaveURL(/territory=/);
  await expect(page.getByRole("heading", { name: `Routes in ${westlands.name}` })).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(kangemi.name) });
  await expect(row).toContainText(person.name);

  // The state is in the address: a reload keeps it, and Back steps out of the territory.
  await page.reload();
  await expect(page.getByRole("heading", { name: `Routes in ${westlands.name}` })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: `Routes in ${nairobi.name}` })).toBeVisible();
  await expect(page).not.toHaveURL(/territory=/);
});

test("add a route and give it a rep, then take the rep off", async ({ page, api, signIn }) => {
  const person = await rep(api);
  const nairobi = await region(api);
  const westlands = await territory(api, nairobi.id);
  await signIn(`/geography?region=${nairobi.id}&territory=${westlands.id}`);

  await page.getByRole("link", { name: "Add route" }).click();
  await expect(page.getByRole("heading", { name: "Add route" })).toBeVisible();
  // The territory that was chosen is already filled in.
  await expect(page.getByLabel("Territory")).toContainText(westlands.name);

  const name = unique("Parklands");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel(/^Rep/).click();
  await page.getByPlaceholder("Type a name").fill(person.name);
  await page.getByRole("option", { name: new RegExp(person.name) }).click();
  await page.getByRole("button", { name: "Add route" }).click();

  await expect(page).toHaveURL(new RegExp(`territory=${westlands.id}`));
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText(person.name);
  await expect(page.getByText(`${name} added`)).toBeVisible();

  // Edit: take the rep off. Only that is sent.
  await page.getByRole("link", { name: `Edit ${name}`, exact: true }).click();
  await expect(page.getByLabel(/^Rep/)).toContainText(person.name);
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByRole("button", { name: "Remove rep" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await saved).postDataJSON()).toEqual({ assigned_user_id: null });
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("No rep");

  const stored = await api.get<{ items: { assigned_user: unknown }[] }>("/api/v1/geography/routes", {
    query: { q: name },
  });
  expect(stored.items).toMatchObject([{ assigned_user: null }]);
});

test("what the API refuses is said beside the name", async ({ page, api, signIn }) => {
  const existing = await region(api);
  await signIn("/geography/regions/new");

  await page.getByLabel("Name").fill(existing.name);
  await page.getByRole("button", { name: "Add region" }).click();
  await expect(page.getByText("Another region already has this name.")).toBeVisible();
  await expect(page.getByLabel("Name")).toBeFocused();
  await expect(page.getByLabel("Name")).toHaveValue(existing.name);
  await expect(page).toHaveURL(/\/geography\/regions\/new$/);

  // A name that is too long: the API says how long a name may be, and nothing typed is lost.
  const long = "N".repeat(201);
  await page.getByLabel("Name").fill(long);
  await page.getByRole("button", { name: "Add region" }).click();
  await expect(page.getByLabel("Name")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Name")).toHaveValue(long);
  await expect(page).toHaveURL(/\/geography\/regions\/new$/);
});

test("find one rep's routes, and the routes nobody works", async ({ page, api, signIn }) => {
  const first = await rep(api);
  const second = await rep(api);
  const area = await region(api);
  const place = await territory(api, area.id);
  const [a, b, c] = [unique("Buruburu"), unique("Juja"), unique("Ruiru")];
  await route(api, place.id, a, first.id);
  await route(api, place.id, b, second.id);
  await route(api, place.id, c);
  await signIn(`/geography?region=${area.id}`);

  const routes = page.getByRole("table", { name: `Routes in ${area.name}` });
  await expect(routes.getByRole("row")).toHaveCount(4); // the heading row and three routes

  await page.getByLabel("Rep").selectOption({ label: first.name });
  await expect(page).toHaveURL(/rep=/);
  await expect(routes.getByRole("row")).toHaveCount(2);
  await expect(routes).toContainText(a);

  await page.getByLabel("Rep").selectOption({ label: "No rep" });
  await expect(page).toHaveURL(/rep=none/);
  await expect(routes.getByRole("row")).toHaveCount(2);
  await expect(routes).toContainText(c);

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(routes.getByRole("row")).toHaveCount(4);
  await expect(page).not.toHaveURL(/rep=/);
});

test("switch a route off and on again", async ({ page, api, signIn }) => {
  const area = await region(api);
  const place = await territory(api, area.id);
  const name = unique("Umoja");
  await route(api, place.id, name);
  await signIn(`/geography?region=${area.id}&territory=${place.id}`);

  await page.getByRole("button", { name: `Switch off ${name}`, exact: true }).click();
  await expect(page.getByText(`${name} switched off`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);

  await page.getByLabel("Show").selectOption("off");
  await expect(page).toHaveURL(/state=off/);
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("Switched off");
  await page.getByRole("button", { name: `Switch on ${name}`, exact: true }).click();
  await expect(page.getByText(`${name} switched on`)).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.getByLabel("Show").selectOption("active");
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Active");
});

test("add a region, then a territory in it, then a route in that", async ({ page, signIn }) => {
  await signIn("/geography");
  const [r, t, n] = [unique("Coast"), unique("Nyali"), unique("Bamburi")];

  await page.getByRole("link", { name: "Add region" }).click();
  await page.getByLabel("Name").fill(r);
  await page.getByRole("button", { name: "Add region" }).click();
  await expect(page.getByRole("heading", { name: `Territories in ${r}` })).toBeVisible();
  await expect(page.getByText(`No territories in ${r} yet`)).toBeVisible();

  await page.getByRole("link", { name: "Add territory" }).click();
  await expect(page.getByLabel(/^Region/)).toHaveValue(/[0-9a-f-]{36}/);
  await page.getByLabel("Name").fill(t);
  await page.getByRole("button", { name: "Add territory" }).click();
  await expect(page.getByRole("heading", { name: `Routes in ${t}` })).toBeVisible();

  await page.getByRole("link", { name: "Add route" }).click();
  await page.getByLabel("Name").fill(n);
  await page.getByRole("button", { name: "Add route" }).click();
  await expect(page.getByRole("row", { name: new RegExp(n) })).toContainText("No rep");
});

test("change a territory's name and move it to another region", async ({ page, api, signIn }) => {
  const from = await region(api);
  const to = await region(api);
  const place = await territory(api, from.id);
  await signIn(`/geography?region=${from.id}`);

  await page.getByRole("link", { name: `Edit ${place.name}`, exact: true }).click();
  await expect(page.getByLabel("Name")).toHaveValue(place.name);
  const renamed = unique("Renamed");
  await page.getByLabel("Name").fill(renamed);
  const saved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await saved).postDataJSON()).toEqual({ name: renamed });
  await expect(page.getByText(`${renamed} saved`)).toBeVisible();

  await page.getByRole("link", { name: `Edit ${renamed}`, exact: true }).click();
  await page.getByLabel(/^Region/).selectOption({ label: to.name });
  const moved = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await moved).postDataJSON()).toEqual({ region_id: to.id });

  await expect(page).toHaveURL(new RegExp(`region=${to.id}`));
  const stored = await api.get<{ name: string; region_id: string }>(
    `/api/v1/geography/territories/${place.id}`,
  );
  expect(stored).toMatchObject({ name: renamed, region_id: to.id });
});

test("a role that may look but not change sees no way to change", async ({ page, api, person, signIn }) => {
  const area = await region(api);
  const place = await territory(api, area.id);
  await route(api, place.id);
  await signIn(`/geography?region=${area.id}`, await person("Sales Rep"));

  await expect(page.getByRole("heading", { name: "Regions and routes" })).toBeVisible();
  await expect(page.getByRole("link", { name: area.name, exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: `Territories in ${area.name}` })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Add / })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Switch o/ })).toHaveCount(0);

  for (const path of ["/geography/routes/new", `/geography/territories/${place.id}/edit`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
    await expect(page.getByLabel("Name")).toHaveCount(0);
  }
});

test("a role without the permission is told so and nothing is asked for", async ({
  page,
  person,
  signIn,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/geography/")) asked.push(request.url());
  });
  await signIn("/", await person("Accountant"));
  await expect(page.getByRole("link", { name: "Territories" })).toHaveCount(0);

  await page.goto("/geography");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  expect(asked).toEqual([]);
});

test("on a phone the panels stack and a rep can be changed without sideways scrolling", async ({
  page,
  api,
  signIn,
}) => {
  const [old, next] = [await rep(api), await rep(api)];
  const area = await region(api);
  const place = await territory(api, area.id);
  const name = unique("Kangemi");
  await route(api, place.id, name, old.id);
  await page.setViewportSize({ width: 390, height: 844 });
  // With nothing chosen, a route's territory and region are lines under its name, so two routes of
  // the same name in different places can be told apart.
  await signIn(`/geography?q=${encodeURIComponent(name)}`);
  const lone = page.getByRole("row", { name: new RegExp(name) });
  await expect(lone).toContainText(place.name);
  await expect(lone).toContainText(area.name);
  await page.goto(`/geography?region=${area.id}&territory=${place.id}`);

  const headings = page.getByRole("heading", { level: 2 });
  await expect(headings).toHaveText(["Regions", `Territories in ${area.name}`, `Routes in ${place.name}`]);
  // The route's rep is on screen, and the columns that do not fit are left out.
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText(old.name);
  await expect(page.getByRole("columnheader", { name: "Territory", exact: true })).toHaveCount(1); // the territories table's own
  await expect(page.getByRole("columnheader", { name: "Region", exact: true })).toHaveCount(1); // the regions table's own
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole("link", { name: `Edit ${name}`, exact: true }).click();
  await page.getByLabel(/^Rep/).click();
  await page.getByPlaceholder("Type a name").fill(next.name);
  await page.getByRole("option", { name: new RegExp(next.name) }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText(next.name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the geography pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  signIn,
  expectAccessible,
}) => {
  const person = await rep(api);
  const area = await region(api);
  const place = await territory(api, area.id);
  const made = await route(api, place.id, unique("Kasarani"), person.id);
  const selected = `/geography?region=${area.id}&territory=${place.id}`;
  const forms = [
    "/geography/regions/new",
    `/geography/regions/${area.id}/edit`,
    `/geography/territories/new?region=${area.id}`,
    `/geography/territories/${place.id}/edit`,
    `/geography/routes/new?territory=${place.id}`,
    `/geography/routes/${made.id}/edit`,
  ];

  await signIn(selected);
  await expect(page.getByRole("row", { name: new RegExp(made.name) })).toBeVisible();
  await expectAccessible();

  await page.goto("/geography?state=off");
  await expect(page.getByText("Nothing switched off").first()).toBeVisible();
  await expectAccessible();

  for (const path of forms) {
    await page.goto(path);
    await expect(page.getByLabel("Name")).toBeVisible();
    await expectAccessible();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [selected, "/geography?state=off", ...forms]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});

test("an address with a malformed id shows the not-found page, not an error", async ({ page, signIn }) => {
  await signIn("/geography/regions/abc/edit");
  await expect(page.getByRole("heading", { name: "Region not found" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.goto("/geography/territories/abc/edit");
  await expect(page.getByRole("heading", { name: "Territory not found" })).toBeVisible();

  await page.goto("/geography/routes/abc/edit");
  await expect(page.getByRole("heading", { name: "Route not found" })).toBeVisible();
});

test("an address that does not fit shows the lists unfiltered, with no error", async ({
  page,
  api,
  signIn,
}) => {
  await region(api);
  await signIn(`/geography?q=${"x".repeat(150)}&state=whenever&rep=zzz&region=half-a-link`);

  await expect(page.getByRole("table", { name: "Regions" }).getByRole("link").first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Show")).toHaveValue("active");
  await expect(page.getByLabel("Rep")).toHaveValue("");
  await expect(page.getByRole("heading", { name: "Routes", exact: true })).toBeVisible();
});
