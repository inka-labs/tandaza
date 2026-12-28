import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Permission, PermissionInfo, RoleRead, UserRead } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import { notify } from "@/ui";
import SettingsRoutes from "./routes";

const VIEW = ["users.view"];
const MANAGE = ["users.view", "users.manage", "roles.manage"];

const ME = "00000000-0000-4000-8000-0000000000a1";
const REP_ROLE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const ADMIN_ROLE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const OWN_ROLE = "00000000-0000-4000-8000-0000000000r1";
const WAMBUI = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";

const page = <Row,>(items: Row[], total = items.length) => ({ items, total, limit: 25, offset: 0 });

const wambui: UserRead = {
  id: WAMBUI,
  email: "wambui@demo.example.com",
  full_name: "Wambui Kamau",
  phone: "0712 345 678",
  role_id: REP_ROLE,
  role: { id: REP_ROLE, name: "Sales Rep" },
  is_active: true,
  editable: true,
  locked: null,
};
const BOSS_LOCKED = "Boss Owner is above you; ask an administrator to change them.";
const boss: UserRead = {
  ...wambui,
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
  full_name: "Boss Owner",
  email: "boss@demo.example.com",
  role_id: ADMIN_ROLE,
  role: { id: ADMIN_ROLE, name: "Administrator" },
  editable: false,
  locked: BOSS_LOCKED,
};
const me: UserRead = {
  ...wambui,
  id: ME,
  full_name: "Achieng Otieno",
  email: "achieng@demo.example.com",
  role_id: OWN_ROLE,
  role: { id: OWN_ROLE, name: "Supervisor" },
};

const role = (
  id: string,
  name: string,
  permissions: Permission[],
  extra: Partial<RoleRead> = {},
): RoleRead => ({
  id,
  name,
  permissions,
  assignable: true,
  locked: null,
  // Whether a role can be removed is this field, whoever holds the role.
  cannot_remove: "Someone holds this role.",
  users: 1,
  ...extra,
});
const rep = role(REP_ROLE, "Sales Rep", ["orders.view", "orders.create"]);
const admin = role(ADMIN_ROLE, "Administrator", [], {
  assignable: false,
  locked: "The Administrator role always has every permission and cannot be edited.",
});

// The signed-in role in these tests holds the people permissions and not the sales ones, and the
// permissions' own `locked` says which can be given: `users.view` is locked here although the role holds it, and
// the sales ones are free although it does not.
const VIEW_LOCKED = "Only the owner can give this permission.";
const PERMISSIONS: PermissionInfo[] = [
  {
    code: "users.view",
    group: "People",
    label: "See users and roles",
    description: "Open the list.",
    requires: [],
    locked: VIEW_LOCKED,
  },
  {
    code: "users.manage",
    group: "People",
    label: "Add and change users",
    description: "Add users.",
    requires: ["users.view"],
    locked: null,
  },
  {
    code: "orders.view",
    group: "Sales",
    label: "See own orders",
    description: "Own.",
    requires: [],
    locked: null,
  },
  {
    code: "orders.create",
    group: "Sales",
    label: "Make sales",
    description: "Create.",
    requires: ["orders.view"],
    locked: null,
  },
];
const lookups = {
  "GET /api/v1/roles": () => [rep, admin],
  "GET /api/v1/roles/permissions": () => PERMISSIONS,
};

function open(path: string, permissions: string[]) {
  return renderPage(<SettingsRoutes />, { path, route: "/settings/*", permissions });
}
const noAccess = () => screen.findByRole("heading", { name: "Your role cannot open this page" });

describe("the list of users", () => {
  it("asks the API for what the address says", async () => {
    const api = mockApi({ ...lookups, "GET /api/v1/users": () => page([wambui], 60) });
    open(`/settings/users?q=wam&role=${REP_ROLE}&state=off&page=2`, VIEW);
    await screen.findByText("Wambui Kamau");
    expect(Object.fromEntries(api.to("GET /api/v1/users")[0]?.url.searchParams ?? [])).toEqual({
      q: "wam",
      role_id: REP_ROLE,
      is_active: "false",
      limit: "25",
      offset: "25",
    });
  });

  it("shows active users unless asked otherwise, and never sends what could not be an id", async () => {
    const api = mockApi({ ...lookups, "GET /api/v1/users": () => page([wambui]) });
    open("/settings/users?role=half-a-link", VIEW);
    await screen.findByText("Wambui Kamau");
    expect(Object.fromEntries(api.to("GET /api/v1/users")[0]?.url.searchParams ?? [])).toEqual({
      is_active: "true",
      limit: "25",
      offset: "0",
    });
  });

  it("treats a role, a state or a search that does not fit as not set", async () => {
    const api = mockApi({ ...lookups, "GET /api/v1/users": () => page([wambui]) });
    open(`/settings/users?role=zzz&state=whenever&q=${"x".repeat(101)}`, VIEW);
    await screen.findByText("Wambui Kamau");
    expect(Object.fromEntries(api.to("GET /api/v1/users")[0]?.url.searchParams ?? [])).toEqual({
      is_active: "true",
      limit: "25",
      offset: "0",
    });
    expect(screen.getByLabelText("State")).toHaveValue("active");
    expect(screen.getByLabelText("Role")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("links a name to its edit page only for someone who manages users and a user the API says may be changed", async () => {
    mockApi({ ...lookups, "GET /api/v1/users": () => page([wambui, boss, me]) });
    open("/settings/users", MANAGE);
    expect(await screen.findByRole("link", { name: "Wambui Kamau" })).toHaveAttribute(
      "href",
      `/settings/users/${WAMBUI}/edit`,
    );
    expect(screen.getByRole("link", { name: "Wambui Kamau" })).toHaveClass("aria-[current]:font-bold");
    expect(screen.queryByRole("link", { name: "Boss Owner" })).not.toBeInTheDocument();
    expect(screen.getByText("Boss Owner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Achieng Otieno/ })).toHaveTextContent("(you)");
    expect(screen.getByRole("link", { name: "Add user" })).toBeInTheDocument();
  });

  it("never cuts a name or email short, so no title repeats it", async () => {
    mockApi({ ...lookups, "GET /api/v1/users": () => page([wambui, boss]) });
    open("/settings/users", MANAGE);
    await screen.findByRole("link", { name: "Wambui Kamau" });
    expect(document.querySelectorAll("[title]")).toHaveLength(0);
  });

  it("lets a role that may only look look, with no way to change", async () => {
    mockApi({ ...lookups, "GET /api/v1/users": () => page([wambui]) });
    open("/settings/users", VIEW);
    expect(await screen.findByText("Wambui Kamau")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Wambui Kamau" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add user" })).not.toBeInTheDocument();
  });

  it("says when nothing matches, and when the API failed", async () => {
    mockApi({ ...lookups, "GET /api/v1/users": () => page([]) });
    const first = open("/settings/users?q=zzz", VIEW);
    expect(await screen.findByText("No users found")).toBeInTheDocument();
    first.unmount();

    mockApi({ ...lookups, "GET /api/v1/users": () => refusal(500, "server_error", "Something broke.") });
    open("/settings/users", VIEW);
    expect(await screen.findByText("Something broke.")).toBeInTheDocument();
  });

  it("is not shown, and asks the API for nothing, to a role that may not see users", async () => {
    const api = mockApi({});
    open("/settings/users", []);
    expect(await noAccess()).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("adding a user", () => {
  it("offers only the roles the API says may be given, and sends what was typed", async () => {
    const api = mockApi({
      ...lookups,
      "POST /api/v1/users": () => wambui,
      "GET /api/v1/users": () => page([]),
    });
    const { router } = open("/settings/users/new", MANAGE);

    await userEvent.type(await screen.findByLabelText("Full name"), "  Wambui Kamau ");
    await userEvent.type(screen.getByLabelText("Email"), "wambui@demo.example.com");
    await userEvent.type(screen.getByLabelText(/^Password/), "a-long-password");
    const choices = within(screen.getByLabelText("Role"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(choices).toEqual(["Choose a role", "Sales Rep"]);
    await userEvent.selectOptions(screen.getByLabelText("Role"), "Sales Rep");
    await userEvent.click(screen.getByRole("button", { name: "Add user" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/users"));
    // The phone was left empty, so it is not sent at all.
    expect(api.to("POST /api/v1/users")[0]?.body).toEqual({
      full_name: "Wambui Kamau",
      email: "wambui@demo.example.com",
      password: "a-long-password",
      role_id: REP_ROLE,
    });
  });

  it("shows what the API says beside the field, and keeps what was typed", async () => {
    mockApi({
      ...lookups,
      "POST /api/v1/users": () =>
        refusal(409, "already_exists", "Another user already has this email.", [
          { field: "email", message: "Another user already has this email." },
        ]),
    });
    open("/settings/users/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Full name"), "Wambui Kamau");
    await userEvent.type(screen.getByLabelText("Email"), "wambui@demo.example.com");
    await userEvent.type(screen.getByLabelText(/^Password/), "a-long-password");
    await userEvent.selectOptions(screen.getByLabelText("Role"), "Sales Rep");
    await userEvent.click(screen.getByRole("button", { name: "Add user" }));

    const email = screen.getByLabelText("Email");
    await waitFor(() => expect(email).toHaveAccessibleDescription(/Another user already has this email\./));
    expect(email).toHaveFocus();
    expect(screen.getByLabelText("Full name")).toHaveValue("Wambui Kamau");
    expect(screen.getByLabelText(/^Password/)).toHaveValue("a-long-password");
  });

  it("is a page a role without the permission cannot open", async () => {
    const api = mockApi({});
    open("/settings/users/new", VIEW);
    expect(await noAccess()).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});

describe("changing a user", () => {
  const routes = { ...lookups, [`GET /api/v1/users/${WAMBUI}`]: () => wambui };

  it("sends only what changed, clears a phone with null and leaves a blank password out", async () => {
    const api = mockApi({ ...routes, [`PATCH /api/v1/users/${WAMBUI}`]: () => wambui });
    const { router } = open(`/settings/users/${WAMBUI}/edit`, MANAGE);

    const phone = await screen.findByLabelText(/^Phone/);
    expect(screen.getByLabelText("Full name")).toHaveValue("Wambui Kamau");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await userEvent.clear(phone);
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/users"));
    expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)[0]?.body).toEqual({ phone: null });
  });

  it("leaves the password out when it was typed and emptied again while something else changed", async () => {
    const api = mockApi({ ...routes, [`PATCH /api/v1/users/${WAMBUI}`]: () => wambui });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    const password = await screen.findByLabelText(/^New password/);
    await userEvent.type(password, "oops");
    await userEvent.clear(password);
    const name = screen.getByLabelText("Full name");
    await userEvent.clear(name);
    await userEvent.type(name, "Wambui K");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)).toHaveLength(1));
    expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)[0]?.body).toEqual({ full_name: "Wambui K" });
  });

  it("sends a new password when one is typed", async () => {
    const api = mockApi({ ...routes, [`PATCH /api/v1/users/${WAMBUI}`]: () => wambui });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    await userEvent.type(await screen.findByLabelText(/^New password/), "another-long-one");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)[0]?.body).toEqual({ password: "another-long-one" }),
    );
  });

  it("switches a user off after a second look, and keeps the dialog open with the API's sentence if it refuses", async () => {
    const problem = vi.spyOn(notify, "problem").mockImplementation(() => {});
    const sentence = "The company must keep one active user who can change users.";
    let refuse = true;
    const api = mockApi({
      ...routes,
      [`PATCH /api/v1/users/${WAMBUI}`]: () => (refuse ? refusal(409, "last_manager", sentence) : wambui),
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);

    await userEvent.click(await screen.findByRole("button", { name: "Switch off user" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch off Wambui Kamau?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch off user" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(sentence);
    expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)[0]?.body).toEqual({ is_active: false });
    expect(problem).not.toHaveBeenCalled();

    refuse = false;
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch off user" }));
    await waitFor(() => expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("gives way to Close when someone else switched the user off first", async () => {
    const sentence = "That user is already switched off.";
    let off = false;
    mockApi({
      ...lookups,
      [`GET /api/v1/users/${WAMBUI}`]: () => ({ ...wambui, is_active: !off }),
      [`PATCH /api/v1/users/${WAMBUI}`]: () => {
        off = true;
        return refusal(409, "already_off", sentence);
      },
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Switch off user" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch off user" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(sentence);
    await waitFor(() =>
      expect(
        within(dialog)
          .getAllByRole("button")
          .map((one) => one.textContent),
      ).toEqual(["Close"]),
    );
  });

  it("keeps the dialog, with what the API said, when the user becomes one this person may not change", async () => {
    // An administrator gave Wambui a role above this person's own while the dialog was open.
    const sentence = "You cannot change a user whose role allows more than your own.";
    let raised = false;
    mockApi({
      ...lookups,
      [`GET /api/v1/users/${WAMBUI}`]: () =>
        raised ? { ...wambui, editable: false, locked: sentence } : wambui,
      [`PATCH /api/v1/users/${WAMBUI}`]: () => {
        raised = true;
        return refusal(403, "user_above_own", sentence);
      },
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Switch off user" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Switch off user" }),
    );

    // The page behind has turned read-only: the form is gone and the note says why. (Behind an open
    // dialog the page is hidden from a screen reader, so it is asked for as hidden.)
    expect(await screen.findByRole("note", { hidden: true })).toHaveTextContent(sentence);
    expect(screen.queryByRole("button", { name: "Save changes", hidden: true })).not.toBeInTheDocument();
    // The dialog is still there, saying what the API answered, with only the way out.
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(sentence);
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Close"]);

    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("does not carry a switch-off refusal over to the next time the dialog is opened, nor beside the next answer", async () => {
    let answers = 0;
    mockApi({
      ...lookups,
      [`GET /api/v1/users/${WAMBUI}`]: () => wambui,
      [`PATCH /api/v1/users/${WAMBUI}`]: () => {
        answers += 1;
        return refusal(409, "busy", answers === 1 ? "First answer." : "Second answer.");
      },
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Switch off user" }));
    let dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch off user" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("First answer.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Switch off user" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Second answer."));
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);

    await userEvent.click(within(dialog).getByRole("button", { name: "Keep them on" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Switch off user" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers to switch a switched-off user on, with no second look", async () => {
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/users/${WAMBUI}`]: () => ({ ...wambui, is_active: false }),
      [`PATCH /api/v1/users/${WAMBUI}`]: () => wambui,
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Switch on user" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/users/${WAMBUI}`)[0]?.body).toEqual({ is_active: true }),
    );
    expect(screen.queryByRole("button", { name: "Switch off user" })).not.toBeInTheDocument();
  });

  it("shows the API's sentence when switching a user on is refused", async () => {
    const problem = vi.spyOn(notify, "problem").mockImplementation(() => {});
    mockApi({
      ...lookups,
      [`GET /api/v1/users/${WAMBUI}`]: () => ({ ...wambui, is_active: false }),
      [`PATCH /api/v1/users/${WAMBUI}`]: () =>
        refusal(422, "seat_limit", "The company has no seat left for another active user."),
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Switch on user" }));
    await waitFor(() => expect(problem).toHaveBeenCalledTimes(1));
    expect(problem.mock.calls[0]?.[0]).toMatchObject({
      detail: "The company has no seat left for another active user.",
    });
  });

  it("gives a person's own record no role, no switch-off and no password", async () => {
    mockApi({ ...lookups, [`GET /api/v1/users/${ME}`]: () => me });
    open(`/settings/users/${ME}/edit`, MANAGE);
    await screen.findByLabelText("Full name");
    expect(screen.queryByLabelText("Role")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Switch off user" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    const account = screen.getByRole("link", { name: "Account" });
    expect(account).toHaveAttribute("href", "/account");
    expect(account).toHaveClass("aria-[current]:font-bold");
  });

  it("shows a user the API says may not be changed read-only, with no form", async () => {
    mockApi({ ...lookups, [`GET /api/v1/users/${boss.id}`]: () => boss });
    open(`/settings/users/${boss.id}/edit`, MANAGE);
    expect(await screen.findByRole("note")).toHaveTextContent(BOSS_LOCKED);
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("puts the note about a user who may not be changed above their details, not inside them", async () => {
    mockApi({ ...lookups, [`GET /api/v1/users/${boss.id}`]: () => boss });
    open(`/settings/users/${boss.id}/edit`, MANAGE);
    const note = await screen.findByRole("note");
    const details = screen.getByRole("heading", { name: "Details" }).closest("section") as HTMLElement;
    expect(details).not.toContainElement(note);
  });

  it("says nothing of its own about a user who may not be changed when the API gave no sentence", async () => {
    mockApi({ ...lookups, [`GET /api/v1/users/${boss.id}`]: () => ({ ...boss, locked: null }) });
    open(`/settings/users/${boss.id}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "Boss Owner" })).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("says the user was not found for an id the API does not know", async () => {
    mockApi({
      ...lookups,
      [`GET /api/v1/users/${WAMBUI}`]: () => refusal(404, "not_found", "User not found."),
    });
    open(`/settings/users/${WAMBUI}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "User not found" })).toBeInTheDocument();
  });
});

describe("the list of roles", () => {
  it("says what each role allows, in groups, and how many people hold it", async () => {
    mockApi({
      "GET /api/v1/roles": () => [
        rep,
        role(
          ADMIN_ROLE,
          "Administrator",
          PERMISSIONS.map((one) => one.code),
        ),
        role("cccccccc-cccc-4ccc-8ccc-ccccccccccc1", "Empty", [], { users: 0 }),
      ],
      "GET /api/v1/roles/permissions": () => PERMISSIONS,
    });
    open("/settings/roles", VIEW);
    const link = await screen.findByRole("link", { name: "Sales Rep" });
    expect(link).toHaveAttribute("href", `/settings/roles/${REP_ROLE}/edit`);
    expect(link).toHaveClass("aria-[current]:font-bold");
    const row = link.closest("tr");
    if (!row) throw new Error("no row");
    expect(within(row).getAllByText("Sales").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Everything").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Nothing").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Add role" })).not.toBeInTheDocument();
  });

  it("offers Add role to a role that may change roles", async () => {
    mockApi(lookups);
    open("/settings/roles", MANAGE);
    expect(await screen.findByRole("link", { name: "Add role" })).toHaveAttribute(
      "href",
      "/settings/roles/new",
    );
  });
});

describe("a role's form", () => {
  it("ticks what a permission needs, unticks what needs it, and sends the ticks", async () => {
    const api = mockApi({ ...lookups, "POST /api/v1/roles": () => rep });
    const { router } = open("/settings/roles/new", [...MANAGE, "orders.view", "orders.create"]);

    await userEvent.type(await screen.findByLabelText("Role name"), "Depot clerk");
    await userEvent.click(screen.getByLabelText("Make sales"));
    expect(screen.getByLabelText("See own orders")).toBeChecked();

    await userEvent.click(screen.getByLabelText("See own orders"));
    expect(screen.getByLabelText("Make sales")).not.toBeChecked();

    await userEvent.click(screen.getByLabelText("Make sales"));
    await userEvent.click(screen.getByRole("button", { name: "Add role" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/roles"));
    const body = api.to("POST /api/v1/roles")[0]?.body as { name: string; permissions: string[] };
    expect(body.name).toBe("Depot clerk");
    expect([...body.permissions].sort()).toEqual(["orders.create", "orders.view"]);
  });

  it("greys a permission by its own locked sentence, whether or not the signed-in role holds it", async () => {
    mockApi(lookups);
    open("/settings/roles/new", MANAGE);
    // Held by the signed-in role, and locked: the API's sentence is the reason, in its own hint.
    const locked = await screen.findByLabelText("See users and roles");
    expect(locked).toBeDisabled();
    expect(locked).toHaveAccessibleDescription(new RegExp(VIEW_LOCKED));
    // Not held by the signed-in role, and not locked: the page does not grey it for the person.
    const free = screen.getByLabelText("Make sales");
    expect(free).toBeEnabled();
    expect(free).not.toHaveAccessibleDescription(/your role/i);
  });

  it("shows the API's refusal over the permissions and keeps the ticks", async () => {
    mockApi({
      ...lookups,
      "POST /api/v1/roles": () =>
        refusal(403, "permission_above_own", "You cannot give a permission you do not hold yourself (x).", [
          { field: "permissions", message: "You cannot give a permission you do not hold yourself (x)." },
        ]),
    });
    open("/settings/roles/new", MANAGE);
    await userEvent.type(await screen.findByLabelText("Role name"), "Clerk");
    await userEvent.click(screen.getByLabelText("See own orders"));
    await userEvent.click(screen.getByRole("button", { name: "Add role" }));
    const refused = await screen.findByText(/You cannot give a permission you do not hold yourself/);
    expect(refused).toHaveAttribute("role", "alert");
    expect(refused.closest("[data-field]")).toHaveAttribute("data-field", "permissions");
    expect(screen.getByLabelText("See own orders")).toBeChecked();
  });

  it("sends only what changed on a change", async () => {
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () => rep,
      [`PATCH /api/v1/roles/${REP_ROLE}`]: () => rep,
    });
    open(`/settings/roles/${REP_ROLE}/edit`, [...MANAGE, "orders.view", "orders.create"]);
    await userEvent.type(await screen.findByLabelText("Role name"), "s");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.to(`PATCH /api/v1/roles/${REP_ROLE}`)[0]?.body).toEqual({ name: "Sales Reps" }),
    );
  });

  it("sends only the permissions when only they changed, and leaves the name out", async () => {
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () => rep,
      [`PATCH /api/v1/roles/${REP_ROLE}`]: () => rep,
    });
    open(`/settings/roles/${REP_ROLE}/edit`, [...MANAGE, "orders.view", "orders.create"]);
    await userEvent.click(await screen.findByLabelText("Make sales"));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.to(`PATCH /api/v1/roles/${REP_ROLE}`)).toHaveLength(1));
    expect(api.to(`PATCH /api/v1/roles/${REP_ROLE}`)[0]?.body).toEqual({ permissions: ["orders.view"] });
  });

  it("says under a permission why it was ticked or unticked along with another", async () => {
    mockApi(lookups);
    open("/settings/roles/new", [...MANAGE, "orders.view", "orders.create"]);
    await userEvent.click(await screen.findByLabelText("Make sales"));
    expect(screen.getByText("Ticked too: Make sales needs it.")).toBeInTheDocument();
    expect(screen.getByLabelText("See own orders")).toHaveAccessibleDescription(
      /Ticked too: Make sales needs it\./,
    );

    await userEvent.click(screen.getByLabelText("See own orders"));
    expect(screen.getByLabelText("Make sales")).not.toBeChecked();
    expect(screen.getByLabelText("Make sales")).toHaveAccessibleDescription(
      /Unticked too: it needs See own orders\./,
    );
    expect(screen.queryByText(/Ticked too/)).not.toBeInTheDocument();
  });

  it("shows the API's sentence for a locked role in a note, and opens it read-only", async () => {
    // A role with an ordinary name: only role.locked, not the name, makes it read-only.
    const sentence = "Ask the owner to change this role; it holds more than yours does.";
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () =>
        role(REP_ROLE, "Sales Rep", ["orders.view"], { locked: sentence }),
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    expect(await screen.findByRole("note")).toHaveTextContent(sentence);
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Role name")).not.toBeInTheDocument();
  });

  it("opens a role named Administrator as a form when the API does not lock it", async () => {
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${ADMIN_ROLE}`]: () => role(ADMIN_ROLE, "Administrator", ["users.view"]),
    });
    open(`/settings/roles/${ADMIN_ROLE}/edit`, MANAGE);
    expect(await screen.findByLabelText("Role name")).toHaveValue("Administrator");
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("opens an unlocked role read-only, without a note, for someone without roles.manage", async () => {
    mockApi({ ...lookups, [`GET /api/v1/roles/${REP_ROLE}`]: () => rep });
    open(`/settings/roles/${REP_ROLE}/edit`, VIEW);
    expect(await screen.findByText("Make sales")).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Role name")).not.toBeInTheDocument();
  });

  it("says a role was not found for an id the API does not know", async () => {
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () => refusal(404, "not_found", "Role not found."),
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    expect(await screen.findByRole("heading", { name: "Role not found" })).toBeInTheDocument();
  });

  it("opens a role read-only for someone who may only look", async () => {
    mockApi({ ...lookups, [`GET /api/v1/roles/${REP_ROLE}`]: () => rep });
    open(`/settings/roles/${REP_ROLE}/edit`, VIEW);
    expect(await screen.findByText("Make sales")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("offers Remove role when the API says it can be removed, however many hold it, and removes it after a second look", async () => {
    const removable = role(REP_ROLE, "Sales Rep", [], { users: 7, cannot_remove: null });
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () => removable,
      [`DELETE /api/v1/roles/${REP_ROLE}`]: () => undefined,
    });
    const { router } = open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Remove role" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove role" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/roles"));
    expect(api.to(`DELETE /api/v1/roles/${REP_ROLE}`)).toHaveLength(1);
  });

  it("shows the API's sentence in place of Remove role, even for a role nobody holds", async () => {
    const sentence = "This is the role new people start with, so it stays.";
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () =>
        role(REP_ROLE, "Sales Rep", [], { users: 0, cannot_remove: sentence }),
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove role" })).not.toBeInTheDocument();
  });

  it("keeps the remove dialog open with the API's sentence when it is refused, and offers only Close once the role cannot be removed", async () => {
    const problem = vi.spyOn(notify, "problem").mockImplementation(() => {});
    const sentence = "Someone was given this role a moment ago, so it cannot be removed.";
    let refused = false;
    const api = mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () =>
        role(REP_ROLE, "Sales Rep", [], { users: refused ? 1 : 0, cannot_remove: refused ? sentence : null }),
      [`DELETE /api/v1/roles/${REP_ROLE}`]: () => {
        refused = true;
        return refusal(409, "role_in_use", sentence);
      },
    });
    const { router } = open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Remove role" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove role" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(sentence);
    // The role was read again: it can no longer be removed, so the dialog offers only Close.
    await waitFor(() => expect(within(dialog).queryByRole("button", { name: "Remove role" })).toBeNull());
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Close"]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(problem).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe(`/settings/roles/${REP_ROLE}/edit`);
    expect(api.to(`DELETE /api/v1/roles/${REP_ROLE}`)).toHaveLength(1);
  });

  it("keeps the remove dialog, with what the API said, when the role becomes one this person may not change", async () => {
    // Someone gave the role a permission this person does not hold while the dialog was open.
    const sentence = "You cannot change a role that allows more than your own.";
    const removal = "You cannot remove a role that allows more than your own.";
    let raised = false;
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () =>
        role(
          REP_ROLE,
          "Sales Rep",
          [],
          raised ? { locked: sentence, cannot_remove: removal } : { users: 0, cannot_remove: null },
        ),
      [`DELETE /api/v1/roles/${REP_ROLE}`]: () => {
        raised = true;
        return refusal(403, "role_above_own", removal);
      },
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Remove role" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove role" }),
    );

    // The page behind has turned read-only, with the API's sentence about the role in a note.
    expect(await screen.findByRole("note", { hidden: true })).toHaveTextContent(sentence);
    expect(screen.queryByRole("button", { name: "Save changes", hidden: true })).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(removal);
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((one) => one.textContent),
    ).toEqual(["Close"]);
  });

  it("keeps the remove dialog open on a refusal while the role can still be removed", async () => {
    const sentence = "Try again in a moment.";
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () => role(REP_ROLE, "Sales Rep", [], { cannot_remove: null }),
      [`DELETE /api/v1/roles/${REP_ROLE}`]: () => refusal(409, "busy", sentence),
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Remove role" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove role" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(sentence);
    expect(within(dialog).getByRole("button", { name: "Remove role" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "Keep it" })).toBeInTheDocument();
  });

  it("does not carry a refusal over to the next time the dialog is opened, nor beside the next answer", async () => {
    let answers = 0;
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () => role(REP_ROLE, "Sales Rep", [], { cannot_remove: null }),
      [`DELETE /api/v1/roles/${REP_ROLE}`]: () => {
        answers += 1;
        return refusal(409, "busy", answers === 1 ? "First answer." : "Second answer.");
      },
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Remove role" }));
    let dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove role" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("First answer.");

    // Asked again: only the new answer is said.
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove role" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Second answer."));
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);

    // Closed and opened again: nothing is said until it is asked.
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Remove role" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("withdraws Remove once the role turns read-only under the dialog, though the API still says it could go", async () => {
    let locked = false;
    mockApi({
      ...lookups,
      [`GET /api/v1/roles/${REP_ROLE}`]: () =>
        role(REP_ROLE, "Sales Rep", [], {
          cannot_remove: null,
          locked: locked ? "You cannot change a role that allows more than your own." : null,
        }),
      [`DELETE /api/v1/roles/${REP_ROLE}`]: () => {
        locked = true;
        return refusal(409, "busy", "Something changed.");
      },
    });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await userEvent.click(await screen.findByRole("button", { name: "Remove role" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove role" }));
    await waitFor(() =>
      expect(
        within(screen.getByRole("dialog"))
          .getAllByRole("button")
          .map((one) => one.textContent),
      ).toEqual(["Close"]),
    );
  });

  it("offers no removal for a role the API says cannot be removed", async () => {
    mockApi({ ...lookups, [`GET /api/v1/roles/${REP_ROLE}`]: () => rep });
    open(`/settings/roles/${REP_ROLE}/edit`, MANAGE);
    await screen.findByLabelText("Role name");
    expect(screen.queryByRole("button", { name: "Remove role" })).not.toBeInTheDocument();
    expect(screen.getByText("Someone holds this role.")).toBeInTheDocument();
  });

  it("is a page a role without roles.manage cannot open to add", async () => {
    const api = mockApi({});
    open("/settings/roles/new", VIEW);
    expect(await noAccess()).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });
});
