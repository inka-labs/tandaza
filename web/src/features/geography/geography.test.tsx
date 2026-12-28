import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RegionRead, RouteRead, TerritoryRead } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import { notify } from "@/ui";
import GeographyRoutes from "./routes";

const VIEW = ["geography.view"];
const MANAGE = ["geography.view", "geography.manage"];

const NAIROBI: RegionRead = { id: "11111111-1111-4111-8111-111111111111", name: "Nairobi", is_active: true };
const KIAMBU: RegionRead = { id: "11111111-1111-4111-8111-111111111112", name: "Kiambu", is_active: false };
const WESTLANDS: TerritoryRead = {
  id: "22222222-2222-4222-8222-222222222221",
  name: "Westlands",
  is_active: true,
  region_id: NAIROBI.id,
  region: { id: NAIROBI.id, name: NAIROBI.name },
};
const KAMAU = "33333333-3333-4333-8333-333333333331";
const MWENDE = "33333333-3333-4333-8333-333333333332";
const kangemi: RouteRead = {
  id: "44444444-4444-4444-8444-444444444441",
  name: "Kangemi",
  is_active: true,
  territory_id: WESTLANDS.id,
  territory: { id: WESTLANDS.id, name: WESTLANDS.name, region: WESTLANDS.region },
  assigned_user_id: MWENDE,
  assigned_user: { id: MWENDE, full_name: "Mwende Mutua", is_active: true },
};
const parklands: RouteRead = {
  ...kangemi,
  id: "44444444-4444-4444-8444-444444444442",
  name: "Parklands",
  assigned_user_id: KAMAU,
  assigned_user: { id: KAMAU, full_name: "Kamau Njoroge", is_active: false },
};
const nobody: RouteRead = {
  ...kangemi,
  id: "44444444-4444-4444-8444-444444444443",
  name: "Lavington",
  assigned_user_id: null,
  assigned_user: null,
};

const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 25, offset: 0 });
const people = () =>
  page([
    { id: KAMAU, full_name: "Kamau Njoroge", is_active: true, role: "Sales Rep" },
    { id: MWENDE, full_name: "Mwende Mutua", is_active: true, role: "Sales Rep" },
  ]);

/** What the page asks for on a plain open, so a test only says what it is about. */
const listing = {
  "GET /api/v1/geography/regions": () => page([NAIROBI]),
  "GET /api/v1/geography/territories": () => page([WESTLANDS]),
  "GET /api/v1/geography/routes": () => page([kangemi, parklands, nobody]),
  "GET /api/v1/people": people,
};

function open(path: string, permissions: string[]) {
  return renderPage(<GeographyRoutes />, { path, route: "/geography/*", permissions });
}
const asked = (api: ReturnType<typeof mockApi>, route: string) =>
  Object.fromEntries(api.to(route)[0]?.url.searchParams ?? []);

describe("the page of regions, territories and routes", () => {
  it("asks each list for what the address says", async () => {
    const api = mockApi({
      ...listing,
      [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI,
      [`GET /api/v1/geography/territories/${WESTLANDS.id}`]: () => WESTLANDS,
    });
    open(
      `/geography?region=${NAIROBI.id}&territory=${WESTLANDS.id}&rep=${KAMAU}&q=park&state=all&region_page=2&territory_page=3&page=4`,
      VIEW,
    );
    await screen.findByText("Parklands");

    expect(asked(api, "GET /api/v1/geography/regions")).toEqual({ limit: "25", offset: "25" });
    expect(asked(api, "GET /api/v1/geography/territories")).toEqual({
      region_id: NAIROBI.id,
      limit: "25",
      offset: "50",
    });
    // With a territory chosen its routes are asked for, not the whole region's.
    expect(asked(api, "GET /api/v1/geography/routes")).toEqual({
      territory_id: WESTLANDS.id,
      assigned_user_id: KAMAU,
      q: "park",
      limit: "25",
      offset: "75",
    });
  });

  it("reads a side list's page number from the address and starts at the first when it is not a number", async () => {
    const api = mockApi(listing);
    open("/geography?region_page=abc&territory_page=-3", VIEW);
    await screen.findByText("Kangemi");
    expect(asked(api, "GET /api/v1/geography/regions").offset).toBe("0");
    expect(asked(api, "GET /api/v1/geography/territories").offset).toBe("0");
  });

  it("holds a page number typed into the address under what the API accepts", async () => {
    const api = mockApi(listing);
    open("/geography?region_page=99999999&territory_page=99999999", VIEW);
    await screen.findByText("Kangemi");

    // 10,000,000 is the API's largest offset; past it the API answers 422.
    for (const list of ["regions", "territories"]) {
      expect(Number(asked(api, `GET /api/v1/geography/${list}`).offset)).toBeLessThanOrEqual(10_000_000);
    }
  });

  it("puts each route's territory and region under its name, for a phone", async () => {
    mockApi(listing);
    open("/geography", VIEW);
    const table = within(await screen.findByRole("table", { name: "Routes" }));
    await table.findAllByText("Kangemi");

    // Once as a column, once as the line under the name.
    expect(table.getAllByText("Westlands")).toHaveLength(6);
    expect(table.getAllByText("Nairobi")).toHaveLength(6);
  });

  it("puts each territory's region under its name, for a phone", async () => {
    mockApi(listing);
    open("/geography", VIEW);
    const table = within(await screen.findByRole("table", { name: "Territories" }));
    await table.findByText("Westlands");

    // Once as a column, once as the line under the name.
    expect(table.getAllByText("Nairobi")).toHaveLength(2);
  });

  it("keeps the route search and the rep inside the Routes panel", async () => {
    mockApi(listing);
    open("/geography", VIEW);
    const panel = (await screen.findByRole("heading", { name: "Routes" })).closest("section");
    expect(panel).not.toBeNull();
    const inside = within(panel as HTMLElement);
    expect(inside.getByRole("searchbox", { name: "Search routes" })).toBeInTheDocument();
    expect(inside.getByLabelText("Rep")).toBeInTheDocument();
    expect(screen.getByLabelText("Show")).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("table", { name: "Regions" }).closest("section") as HTMLElement,
      ).queryByLabelText("Rep"),
    ).toBeNull();
  });

  it("shows active records unless asked otherwise, and never sends what could not be an id", async () => {
    const api = mockApi(listing);
    open("/geography?region=half-a-link&rep=nobody-in-particular", VIEW);
    await screen.findByText("Kangemi");

    for (const route of ["regions", "territories", "routes"]) {
      expect(asked(api, `GET /api/v1/geography/${route}`)).toMatchObject({ is_active: "true" });
    }
    expect(asked(api, "GET /api/v1/geography/territories")).not.toHaveProperty("region_id");
    expect(asked(api, "GET /api/v1/geography/routes")).not.toHaveProperty("assigned_user_id");
    // Nothing was chosen, so the people and the single records were not asked for beyond the lists.
    expect(api.to("GET /api/v1/geography/regions/half-a-link")).toHaveLength(0);
  });

  it("lists a chosen region's routes together, and the routes nobody works", async () => {
    const api = mockApi({ ...listing, [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI });
    open(`/geography?region=${NAIROBI.id}&rep=none`, VIEW);
    expect(await screen.findByRole("heading", { name: "Routes in Nairobi" })).toBeInTheDocument();

    expect(asked(api, "GET /api/v1/geography/routes")).toMatchObject({
      region_id: NAIROBI.id,
      unassigned: "true",
    });
    expect(asked(api, "GET /api/v1/geography/routes")).not.toHaveProperty("territory_id");
    expect(asked(api, "GET /api/v1/geography/routes")).not.toHaveProperty("assigned_user_id");
  });

  it("names the rep of each route, and says so when there is none or the rep is switched off", async () => {
    mockApi(listing);
    open("/geography", VIEW);
    const table = within(await screen.findByRole("table", { name: "Routes" }));
    await table.findAllByText("Kangemi");

    // A phone shows the rep as a second line under the route, so each is in the page twice.
    expect(table.getAllByText("Mwende Mutua").length).toBeGreaterThan(0);
    expect(table.getAllByText("No rep").length).toBeGreaterThan(0);
    expect(table.getAllByText("(switched off)").length).toBeGreaterThan(0);
  });

  it("makes selecting a region a link that keeps the filters and drops the territory", async () => {
    mockApi(listing);
    open(`/geography?territory=${WESTLANDS.id}&rep=${KAMAU}&state=all&territory_page=2`, VIEW);
    const link = await screen.findByRole("link", { name: "Nairobi" });

    const to = new URL(link.getAttribute("href") ?? "", "http://x");
    expect(to.pathname).toBe("/geography");
    expect(Object.fromEntries(to.searchParams)).toEqual({ region: NAIROBI.id, rep: KAMAU, state: "all" });
  });

  it("drops the territories' page number when a territory is chosen, from the territories or from a route", async () => {
    mockApi(listing);
    open(`/geography?territory_page=2&region_page=3&page=2`, VIEW);
    const territories = within(await screen.findByRole("table", { name: "Territories" }));
    const routes = within(await screen.findByRole("table", { name: "Routes" }));

    for (const link of [
      await territories.findByRole("link", { name: "Westlands" }),
      ...(await routes.findAllByRole("link", { name: "Westlands" })),
    ]) {
      const to = new URL(link.getAttribute("href") ?? "", "http://x");
      expect(Object.fromEntries(to.searchParams)).toEqual({
        region: NAIROBI.id,
        territory: WESTLANDS.id,
        region_page: "3",
      });
    }
  });

  it("treats a state, a rep, a territory or a search that does not fit as not set", async () => {
    const api = mockApi(listing);
    open(`/geography?state=whenever&rep=zzz&territory=abc&q=${"x".repeat(101)}`, VIEW);
    await screen.findByText("Kangemi");

    for (const route of ["regions", "territories", "routes"]) {
      expect(asked(api, `GET /api/v1/geography/${route}`)).toMatchObject({ is_active: "true" });
    }
    expect(asked(api, "GET /api/v1/geography/routes")).not.toHaveProperty("q");
    expect(asked(api, "GET /api/v1/geography/routes")).not.toHaveProperty("assigned_user_id");
    // A territory that could not be one names nothing: no route is asked for by it, and nothing
    // reads it (the mock would fail the test by name if anything asked for territories/abc).
    expect(asked(api, "GET /api/v1/geography/routes")).not.toHaveProperty("territory_id");
    expect(screen.getByLabelText("Show")).toHaveValue("active");
    expect(screen.getByLabelText("Rep")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("marks the chosen region in words a screen reader gets, not by colour alone", async () => {
    mockApi({ ...listing, [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI });
    open(`/geography?region=${NAIROBI.id}`, VIEW);
    const link = await screen.findByRole("link", { name: "Nairobi" });
    expect(link).toHaveAttribute("aria-current", "true");
    // The shared link style, which draws the heavier underline from aria-current.
    expect(link).toHaveClass("aria-[current]:font-bold");
  });

  it("puts a chosen filter in the address and goes back to the first page", async () => {
    mockApi(listing);
    const { router } = open("/geography?page=3&region_page=2", VIEW);
    await screen.findByText("Kangemi");

    await userEvent.selectOptions(screen.getByLabelText("Show"), "Switched off");

    expect(router.state.location.search).toBe("?state=off");
  });

  it("offers the rep filter to everyone who may see routes, and filters by 'No rep'", async () => {
    mockApi(listing);
    const { router } = open("/geography", VIEW);
    await screen.findByText("Kangemi");

    await userEvent.selectOptions(screen.getByLabelText("Rep"), "No rep");
    expect(router.state.location.search).toBe("?rep=none");
    expect(await screen.findByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("shows no way to change anything to a role that may only look", async () => {
    mockApi(listing);
    open("/geography", VIEW);
    await screen.findByText("Kangemi");

    expect(screen.queryByRole("link", { name: /^Add / })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Switch o/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).not.toBeInTheDocument();
  });

  it("shows the ways to change to a role that may manage", async () => {
    mockApi(listing);
    open("/geography", MANAGE);
    await screen.findAllByText("Parklands");

    expect(screen.getByRole("link", { name: "Add region" })).toHaveAttribute(
      "href",
      "/geography/regions/new",
    );
    expect(screen.getByRole("link", { name: "Add territory" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add route" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Kangemi" })).toHaveAttribute(
      "href",
      `/geography/routes/${kangemi.id}/edit`,
    );
  });

  it("says what belongs in an empty list, in the words of the role", async () => {
    mockApi({
      ...listing,
      "GET /api/v1/geography/regions": () => page([]),
      "GET /api/v1/geography/territories": () => page([]),
      "GET /api/v1/geography/routes": () => page([]),
    });
    const first = open("/geography", MANAGE);
    expect(await screen.findByText("No regions yet")).toBeInTheDocument();
    expect(screen.getByText(/A region is a large area you sell in/)).toBeInTheDocument();
    expect(screen.getByText("No territories yet")).toBeInTheDocument();
    expect(screen.getByText("No routes yet")).toBeInTheDocument();
    first.unmount();

    open("/geography", VIEW);
    expect(await screen.findByText(/No regions have been set up yet/)).toBeInTheDocument();
    expect(screen.getByText("No routes have been set up here yet.")).toBeInTheDocument();
  });

  it("says nothing matches when a filter is set, and nothing is switched off under 'Switched off'", async () => {
    mockApi({ ...listing, "GET /api/v1/geography/routes": () => page([]) });
    const first = open("/geography?q=zzz", VIEW);
    expect(await screen.findByText("No routes match")).toBeInTheDocument();
    first.unmount();

    open("/geography?state=off", VIEW);
    expect((await screen.findAllByText("Nothing switched off")).length).toBeGreaterThan(0);
  });

  it("lets one panel fail without blanking the others", async () => {
    mockApi({
      ...listing,
      "GET /api/v1/geography/routes": () => refusal(500, "server_error", "The server could not do that."),
    });
    open("/geography", VIEW);
    expect(await screen.findByText("The server could not do that.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nairobi" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Westlands" })).toBeInTheDocument();
  });

  it("says a region is not found, in place of what depends on it", async () => {
    mockApi({
      ...listing,
      [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => refusal(404, "not_found", "Region not found."),
    });
    open(`/geography?region=${NAIROBI.id}`, VIEW);
    expect(await screen.findByText("Region not found.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show all regions" })).toHaveAttribute("href", "/geography");
    expect(screen.queryByRole("table", { name: "Routes" })).not.toBeInTheDocument();
  });

  it("shows only what the API said when the first load is refused", async () => {
    mockApi({
      "GET /api/v1/geography/regions": () =>
        refusal(403, "forbidden", "Your role does not allow this (geography.view)."),
      "GET /api/v1/geography/territories": () =>
        refusal(403, "forbidden", "Your role does not allow this (geography.view)."),
      "GET /api/v1/geography/routes": () =>
        refusal(403, "forbidden", "Your role does not allow this (geography.view)."),
      "GET /api/v1/people": people,
    });
    open("/geography", VIEW);
    expect(await screen.findByText("Your role does not allow this (geography.view).")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, when the role may not see geography", async () => {
    const api = mockApi({});
    open("/geography", []);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

// The messages after an action appear in the app's own corner, which a page's test does not draw:
// what was said is read from the call instead.
const said = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([first]) => first);

// jsdom drops the space `about` puts before the record's name, so these names are matched with or without it;
// the browser tests assert the spoken names exactly ("Switch off Kangemi").
describe("switching a record off and on", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends one change for one click, and says what the API said if it refuses", async () => {
    const problem = vi.spyOn(notify, "problem").mockImplementation(() => {});
    const done = vi.spyOn(notify, "done").mockImplementation(() => {});
    let refuse = true;
    const api = mockApi({
      ...listing,
      [`PATCH /api/v1/geography/routes/${kangemi.id}`]: () =>
        refuse ? refusal(403, "forbidden", "Your role does not allow this (geography.manage).") : kangemi,
    });
    open("/geography", MANAGE);

    await screen.findAllByText("Parklands");
    await userEvent.click(screen.getByRole("button", { name: "Switch off Kangemi" }));
    await waitFor(() => expect(problem).toHaveBeenCalledTimes(1));
    expect(said(problem)[0]).toMatchObject({ detail: "Your role does not allow this (geography.manage)." });
    expect(api.to(`PATCH /api/v1/geography/routes/${kangemi.id}`)[0]?.body).toEqual({ is_active: false });

    refuse = false;
    await userEvent.click(screen.getByRole("button", { name: "Switch off Kangemi" }));
    await waitFor(() => expect(said(done)).toEqual(["Kangemi switched off"]));
    // Nothing else is touched: switching a region off does not reach into its territories.
    expect(api.calls.filter((call) => call.method === "PATCH")).toHaveLength(2);
  });

  it("offers 'Switch on' for a switched-off region, and sends true", async () => {
    const api = mockApi({
      ...listing,
      "GET /api/v1/geography/regions": () => page([KIAMBU]),
      [`PATCH /api/v1/geography/regions/${KIAMBU.id}`]: () => ({ ...KIAMBU, is_active: true }),
    });
    open("/geography?state=all", MANAGE);

    await screen.findAllByText("Kiambu");
    await userEvent.click(screen.getByRole("button", { name: "Switch on Kiambu" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/geography/regions/${KIAMBU.id}`)[0]?.body).toEqual({ is_active: true }),
    );
  });

  it("shows what the API said when the record was not found, and leaves asking again to the app", async () => {
    const problem = vi.spyOn(notify, "problem").mockImplementation(() => {});
    const api = mockApi({
      ...listing,
      [`PATCH /api/v1/geography/routes/${kangemi.id}`]: () => refusal(404, "not_found", "Route not found."),
    });
    open("/geography", MANAGE);
    await screen.findAllByText("Parklands");
    await userEvent.click(screen.getByRole("button", { name: "Switch off Kangemi" }));

    await waitFor(() => expect(said(problem)[0]).toMatchObject({ detail: "Route not found." }));
    // The page does not fetch by hand; the app asks once again for what is on screen after a refusal.
    await waitFor(() => expect(api.to("GET /api/v1/geography/routes")).toHaveLength(2));
    expect(api.to("GET /api/v1/geography/routes")).toHaveLength(2);
  });
});

describe("adding a region", () => {
  it("sends the name as typed, and goes to the new region", async () => {
    const api = mockApi({
      "POST /api/v1/geography/regions": () => ({ ...NAIROBI, id: "55555555-5555-4555-8555-555555555555" }),
    });
    const { router } = open("/geography/regions/new", MANAGE);

    await userEvent.type(await screen.findByLabelText("Name"), "  Coast ");
    await userEvent.click(screen.getByRole("button", { name: "Add region" }));

    await waitFor(() =>
      expect(router.state.location.search).toBe("?region=55555555-5555-4555-8555-555555555555"),
    );
    expect(api.to("POST /api/v1/geography/regions")[0]?.body).toEqual({ name: "Coast" });
  });

  it("shows the API's sentence beside the name, and keeps what was typed", async () => {
    mockApi({
      "POST /api/v1/geography/regions": () =>
        refusal(409, "already_exists", "Another region already has this name.", [
          { field: "name", message: "Another region already has this name." },
        ]),
    });
    const { router } = open("/geography/regions/new", MANAGE);

    await userEvent.type(await screen.findByLabelText("Name"), "Nairobi");
    await userEvent.click(screen.getByRole("button", { name: "Add region" }));

    const name = screen.getByLabelText("Name");
    await waitFor(() => expect(name).toHaveAccessibleDescription(/Another region already has this name\./));
    expect(name).toHaveValue("Nairobi");
    expect(router.state.location.pathname).toBe("/geography/regions/new");
  });

  it("is a page a role without the permission cannot open, and asks the API for nothing", async () => {
    const api = mockApi({});
    open("/geography/regions/new", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("changing a region", () => {
  it("sends only what was changed, and nothing when nothing was", async () => {
    const api = mockApi({
      [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI,
      [`PATCH /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI,
    });
    const { router } = open(`/geography/regions/${NAIROBI.id}/edit`, MANAGE);

    await userEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(router.state.location.search).toBe(`?region=${NAIROBI.id}`));
    expect(api.calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("switches a region off from its form", async () => {
    const api = mockApi({
      [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI,
      [`PATCH /api/v1/geography/regions/${NAIROBI.id}`]: () => NAIROBI,
    });
    open(`/geography/regions/${NAIROBI.id}/edit`, MANAGE);

    expect(await screen.findByLabelText("Name")).toHaveValue("Nairobi");
    await userEvent.click(screen.getByLabelText("Active"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/geography/regions/${NAIROBI.id}`)[0]?.body).toEqual({ is_active: false }),
    );
  });

  it("follows the record when it is read again after a refusal, except where the person typed", async () => {
    let reads = 0;
    mockApi({
      [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () =>
        ++reads === 1 ? NAIROBI : { ...NAIROBI, is_active: false },
      [`PATCH /api/v1/geography/regions/${NAIROBI.id}`]: () =>
        refusal(409, "already_exists", "Another region already has this name.", [
          { field: "name", message: "Another region already has this name." },
        ]),
    });
    open(`/geography/regions/${NAIROBI.id}/edit`, MANAGE);

    const name = await screen.findByLabelText("Name");
    expect(screen.getByLabelText("Active")).toBeChecked();
    await userEvent.clear(name);
    await userEvent.type(name, "Kiambu");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getByLabelText("Active")).not.toBeChecked());
    expect(screen.getByLabelText("Name")).toHaveValue("Kiambu");
  });

  it("says the region was not found for an id the API does not know", async () => {
    mockApi({
      [`GET /api/v1/geography/regions/${NAIROBI.id}`]: () => refusal(404, "not_found", "Region not found."),
    });
    open(`/geography/regions/${NAIROBI.id}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "Region not found" })).toBeInTheDocument();
  });
});

describe("changing a territory", () => {
  const regions = { "GET /api/v1/geography/regions": () => page([NAIROBI]) };
  const territoryAt = `GET /api/v1/geography/territories/${WESTLANDS.id}`;
  const patchAt = `PATCH /api/v1/geography/territories/${WESTLANDS.id}`;

  it("sends only the name when only the name was changed, and goes back to the territory", async () => {
    const api = mockApi({ ...regions, [territoryAt]: () => WESTLANDS, [patchAt]: () => WESTLANDS });
    const { router } = open(`/geography/territories/${WESTLANDS.id}/edit`, MANAGE);

    const name = await screen.findByLabelText("Name");
    expect(name).toHaveValue("Westlands");
    await userEvent.clear(name);
    await userEvent.type(name, "Westlands North");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(api.to(patchAt)).toHaveLength(1));
    expect(api.to(patchAt)[0]?.body).toEqual({ name: "Westlands North" });
    await waitFor(() =>
      expect(router.state.location.search).toBe(`?region=${NAIROBI.id}&territory=${WESTLANDS.id}`),
    );
  });

  it("sends nothing when nothing was changed", async () => {
    const api = mockApi({ ...regions, [territoryAt]: () => WESTLANDS, [patchAt]: () => WESTLANDS });
    const { router } = open(`/geography/territories/${WESTLANDS.id}/edit`, MANAGE);

    await userEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(router.state.location.search).toBe(`?region=${NAIROBI.id}&territory=${WESTLANDS.id}`),
    );
    expect(api.calls.filter((call) => call.method !== "GET")).toHaveLength(0);
  });

  it("follows the record when it is read again after a refusal, except where the person typed", async () => {
    let reads = 0;
    mockApi({
      ...regions,
      [territoryAt]: () => (++reads === 1 ? WESTLANDS : { ...WESTLANDS, is_active: false }),
      [patchAt]: () =>
        refusal(409, "already_exists", "Another territory already has this name.", [
          { field: "name", message: "Another territory already has this name." },
        ]),
    });
    open(`/geography/territories/${WESTLANDS.id}/edit`, MANAGE);

    const name = await screen.findByLabelText("Name");
    expect(screen.getByLabelText("Active")).toBeChecked();
    await userEvent.clear(name);
    await userEvent.type(name, "Karen");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getByLabelText("Active")).not.toBeChecked());
    expect(screen.getByLabelText("Name")).toHaveValue("Karen");
  });

  it("says the territory was not found for an id the API does not know", async () => {
    mockApi({ ...regions, [territoryAt]: () => refusal(404, "not_found", "Territory not found.") });
    open(`/geography/territories/${WESTLANDS.id}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "Territory not found" })).toBeInTheDocument();
  });

  it("is a page a role that may only look cannot open, and asks the API for nothing", async () => {
    const api = mockApi({});
    open(`/geography/territories/${WESTLANDS.id}/edit`, VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("adding a territory", () => {
  const regions = { "GET /api/v1/geography/regions": () => page([NAIROBI]) };

  it("starts on the region that was chosen, and sends the region and the name", async () => {
    const api = mockApi({ ...regions, "POST /api/v1/geography/territories": () => WESTLANDS });
    const { router } = open(`/geography/territories/new?region=${NAIROBI.id}`, MANAGE);

    await userEvent.type(await screen.findByLabelText("Name"), "Westlands");
    expect(screen.getByLabelText(/^Region/)).toHaveValue(NAIROBI.id);
    await userEvent.click(screen.getByRole("button", { name: "Add territory" }));

    await waitFor(() =>
      expect(router.state.location.search).toBe(`?region=${NAIROBI.id}&territory=${WESTLANDS.id}`),
    );
    expect(api.to("POST /api/v1/geography/territories")[0]?.body).toEqual({
      region_id: NAIROBI.id,
      name: "Westlands",
    });
    // Only active regions are offered.
    expect(asked(api, "GET /api/v1/geography/regions")).toMatchObject({ is_active: "true" });
  });

  it("shows the API's sentence beside Region when the chosen one does not exist, and the app reads the regions again", async () => {
    const api = mockApi({
      ...regions,
      "POST /api/v1/geography/territories": () =>
        refusal(422, "unknown_reference", "That region does not exist.", [
          { field: "region_id", message: "That region does not exist." },
        ]),
    });
    open(`/geography/territories/new?region=${NAIROBI.id}`, MANAGE);

    await userEvent.type(await screen.findByLabelText("Name"), "Westlands");
    await userEvent.click(screen.getByRole("button", { name: "Add territory" }));

    await waitFor(() =>
      expect(screen.getByLabelText(/^Region/)).toHaveAccessibleDescription(/That region does not exist\./),
    );
    await waitFor(() => expect(api.to("GET /api/v1/geography/regions").length).toBeGreaterThan(1));
  });

  it("keeps the form working when the regions cannot be read, says which list it was, and asks again", async () => {
    let fail = true;
    const api = mockApi({
      "GET /api/v1/geography/regions": () =>
        fail ? refusal(500, "server_error", "The server had a problem.") : page([NAIROBI]),
    });
    open("/geography/territories/new", MANAGE);

    // What could not be loaded, then what the API said about it, under the field it is for.
    const said = await screen.findByRole("alert");
    expect(said).toHaveTextContent("The regions could not be loaded. The server had a problem.");
    // On a line under the field, not the block that fills an empty panel.
    expect(said).not.toHaveClass("py-10");
    expect(screen.getByLabelText("Name")).toBeEnabled();

    fail = false;
    await userEvent.click(within(said).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: "Nairobi" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.to("GET /api/v1/geography/regions")).toHaveLength(2);
  });

  it("offers no way to ask again for regions the API refused, which it would refuse again", async () => {
    mockApi({
      "GET /api/v1/geography/regions": () => refusal(403, "forbidden", "Your role does not allow this."),
    });
    open("/geography/territories/new", MANAGE);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The regions could not be loaded. Your role does not allow this.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("does not disable Add territory on a rule of its own when the regions cannot be read", async () => {
    mockApi({ "GET /api/v1/geography/regions": () => refusal(500, "server_error", "Broken.") });
    open("/geography/territories/new", MANAGE);
    await screen.findByText("The regions could not be loaded. Broken.");

    expect(screen.getByRole("button", { name: "Add territory" })).toBeEnabled();
  });

  it("offers a territory's own region even when it has since been switched off", async () => {
    mockApi({
      "GET /api/v1/geography/regions": () => page([NAIROBI]),
      [`GET /api/v1/geography/territories/${WESTLANDS.id}`]: () => ({
        ...WESTLANDS,
        region_id: KIAMBU.id,
        region: { id: KIAMBU.id, name: KIAMBU.name },
      }),
    });
    open(`/geography/territories/${WESTLANDS.id}/edit`, MANAGE);
    const region = await screen.findByLabelText(/^Region/);
    expect(region).toHaveValue(KIAMBU.id);
    expect(within(region).getByRole("option", { name: "Kiambu" })).toBeInTheDocument();
  });
});

describe("adding and changing a route", () => {
  it("starts on the territory that was chosen and sends the route without a rep", async () => {
    const api = mockApi({
      [`GET /api/v1/geography/territories/${WESTLANDS.id}`]: () => WESTLANDS,
      "POST /api/v1/geography/routes": () => kangemi,
    });
    const { router } = open(`/geography/routes/new?territory=${WESTLANDS.id}`, MANAGE);

    expect(await screen.findByLabelText(/^Territory/)).toHaveTextContent("Westlands, Nairobi");
    await userEvent.type(screen.getByLabelText("Name"), "Kangemi");
    await userEvent.click(screen.getByRole("button", { name: "Add route" }));

    await waitFor(() =>
      expect(router.state.location.search).toBe(`?region=${NAIROBI.id}&territory=${WESTLANDS.id}`),
    );
    expect(api.to("POST /api/v1/geography/routes")[0]?.body).toEqual({
      territory_id: WESTLANDS.id,
      name: "Kangemi",
    });
  });

  it("chooses a rep from the people who can sell, found by what was typed", async () => {
    const api = mockApi({
      [`GET /api/v1/geography/territories/${WESTLANDS.id}`]: () => WESTLANDS,
      "GET /api/v1/people": people,
      "POST /api/v1/geography/routes": () => kangemi,
    });
    open(`/geography/routes/new?territory=${WESTLANDS.id}`, MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), "Kangemi");

    await userEvent.click(screen.getByLabelText(/^Rep/));
    await userEvent.type(await screen.findByPlaceholderText("Type a name"), "mwe");
    await waitFor(() =>
      expect(api.to("GET /api/v1/people").some((call) => call.url.searchParams.get("q") === "mwe")).toBe(
        true,
      ),
    );
    await userEvent.click(await screen.findByText("Mwende Mutua"));
    await userEvent.click(screen.getByRole("button", { name: "Add route" }));

    await waitFor(() => expect(api.to("POST /api/v1/geography/routes")).toHaveLength(1));
    expect(api.to("POST /api/v1/geography/routes")[0]?.body).toEqual({
      territory_id: WESTLANDS.id,
      name: "Kangemi",
      assigned_user_id: MWENDE,
    });
    // The picker asked for people who can sell, and by what was typed.
    const typed = api.to("GET /api/v1/people").filter((call) => call.url.searchParams.get("q") === "mwe");
    expect(typed).toHaveLength(1);
    expect(typed[0]?.url.searchParams.get("can")).toBe("orders.create");
  });

  it("takes the rep off with 'Remove rep', sending null and nothing else", async () => {
    const api = mockApi({
      [`GET /api/v1/geography/routes/${kangemi.id}`]: () => kangemi,
      [`PATCH /api/v1/geography/routes/${kangemi.id}`]: () => ({ ...kangemi, assigned_user: null }),
    });
    const { router } = open(`/geography/routes/${kangemi.id}/edit`, MANAGE);

    expect(await screen.findByLabelText(/^Rep/)).toHaveTextContent("Mwende Mutua");
    await userEvent.click(screen.getByRole("button", { name: "Remove rep" }));
    expect(screen.queryByRole("button", { name: "Remove rep" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(api.to(`PATCH /api/v1/geography/routes/${kangemi.id}`)).toHaveLength(1));
    expect(api.to(`PATCH /api/v1/geography/routes/${kangemi.id}`)[0]?.body).toEqual({
      assigned_user_id: null,
    });
    await waitFor(() =>
      expect(router.state.location.search).toBe(`?region=${NAIROBI.id}&territory=${WESTLANDS.id}`),
    );
  });

  it("sends only the name when only the name was changed, so the rep is left alone", async () => {
    const api = mockApi({
      [`GET /api/v1/geography/routes/${kangemi.id}`]: () => kangemi,
      [`PATCH /api/v1/geography/routes/${kangemi.id}`]: () => kangemi,
    });
    open(`/geography/routes/${kangemi.id}/edit`, MANAGE);

    const name = await screen.findByLabelText("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Kangemi North");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(api.to(`PATCH /api/v1/geography/routes/${kangemi.id}`)).toHaveLength(1));
    expect(api.to(`PATCH /api/v1/geography/routes/${kangemi.id}`)[0]?.body).toEqual({
      name: "Kangemi North",
    });
  });

  it("follows the record when it is read again after a refusal, except where the person typed", async () => {
    let reads = 0;
    mockApi({
      [`GET /api/v1/geography/routes/${kangemi.id}`]: () =>
        ++reads === 1 ? kangemi : { ...kangemi, assigned_user: null, assigned_user_id: null },
      [`PATCH /api/v1/geography/routes/${kangemi.id}`]: () =>
        refusal(409, "already_exists", "Another route already has this name.", [
          { field: "name", message: "Another route already has this name." },
        ]),
    });
    open(`/geography/routes/${kangemi.id}/edit`, MANAGE);

    const name = await screen.findByLabelText("Name");
    expect(screen.getByLabelText(/^Rep/)).toHaveTextContent("Mwende Mutua");
    await userEvent.clear(name);
    await userEvent.type(name, "Karen");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(screen.getByLabelText(/^Rep/)).toHaveTextContent("No rep"));
    expect(screen.getByLabelText("Name")).toHaveValue("Karen");
  });

  it("shows the API's sentence beside the name when it is taken in that territory", async () => {
    mockApi({
      [`GET /api/v1/geography/territories/${WESTLANDS.id}`]: () => WESTLANDS,
      "POST /api/v1/geography/routes": () =>
        refusal(409, "already_exists", "Another route already has this name.", [
          { field: "name", message: "Another route already has this name." },
        ]),
    });
    open(`/geography/routes/new?territory=${WESTLANDS.id}`, MANAGE);
    await userEvent.type(await screen.findByLabelText("Name"), "Kangemi");
    await userEvent.click(screen.getByRole("button", { name: "Add route" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
        /Another route already has this name\./,
      ),
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Kangemi");
  });

  it("is a page a role that may only look cannot open", async () => {
    const api = mockApi({});
    open("/geography/routes/new", VIEW);
    expect(
      await screen.findByRole("heading", { name: "Your role cannot open this page" }),
    ).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});
