// The signed-in person's own account: what they may change about themselves, and what they are told.

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PermissionInfo } from "@/api/generated/model";
import { mockApi, refusal, renderPage } from "@/test/app";
import { notify } from "@/ui";
import AccountRoutes from "./routes";

const PERMISSIONS: PermissionInfo[] = [
  {
    code: "users.view",
    group: "People",
    label: "See users and roles",
    description: "Open the list.",
    requires: [],
  },
  {
    code: "users.manage",
    group: "People",
    label: "Add and change users",
    description: "Add users.",
    requires: ["users.view"],
  },
  { code: "orders.view", group: "Sales", label: "See own orders", description: "Own.", requires: [] },
  {
    code: "orders.create",
    group: "Sales",
    label: "Make sales",
    description: "Create.",
    requires: ["orders.view"],
  },
] as PermissionInfo[];

function open(permissions: string[]) {
  return renderPage(<AccountRoutes />, { path: "/account", route: "/account/*", permissions });
}

describe("the account", () => {
  const base = { "GET /api/v1/roles/permissions": () => PERMISSIONS };

  it("changes only the name or phone that was changed", async () => {
    const api = mockApi({ ...base, "PATCH /api/v1/auth/me": () => ({}) });
    const done = vi.spyOn(notify, "done");
    const { session } = open([]);
    const phone = await screen.findByLabelText(/^Phone/);
    expect(screen.getByLabelText("Name")).toHaveValue("Achieng Otieno");
    await userEvent.type(phone, "0700 000 000");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(done).toHaveBeenCalledWith("Details saved"));
    expect(api.to("PATCH /api/v1/auth/me")[0]?.body).toEqual({ phone: "0700 000 000" });
    // The bar shows the person's name, so the session is asked for them again.
    expect(session.reload).toHaveBeenCalledTimes(1);
  });

  it("says what the role allows", async () => {
    mockApi(base);
    open(["orders.view", "orders.create"]);
    expect(await screen.findByText("See own orders, Make sales")).toBeInTheDocument();
  });

  it("keeps the person here and empties the current password when it is wrong", async () => {
    mockApi({
      ...base,
      "POST /api/v1/auth/change-password": () =>
        refusal(422, "wrong_password", "That is not your current password.", [
          { field: "current_password", message: "That is not your current password." },
        ]),
    });
    const { router } = open([]);
    await userEvent.type(await screen.findByLabelText("Current password"), "wrong-one");
    await userEvent.type(screen.getByLabelText("New password"), "a-new-long-one");
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));

    const current = screen.getByLabelText("Current password");
    await waitFor(() => expect(current).toHaveAccessibleDescription(/not your current password/));
    expect(current).toHaveValue("");
    expect(current).toHaveFocus();
    expect(screen.getByLabelText("New password")).toHaveValue("a-new-long-one");
    expect(router.state.location.pathname).toBe("/account");
  });

  it("sends both passwords as typed, then signs out saying why, so the sign-in page can tell the person", async () => {
    const api = mockApi({ ...base, "POST /api/v1/auth/change-password": () => undefined });
    const { session } = open([]);
    await userEvent.type(await screen.findByLabelText("Current password"), "the-old-one");
    await userEvent.type(screen.getByLabelText("New password"), "a-new-long-one");
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(session.signOut).toHaveBeenCalledWith("password-changed"));
    expect(api.to("POST /api/v1/auth/change-password")[0]?.body).toEqual({
      current_password: "the-old-one",
      new_password: "a-new-long-one",
    });
  });
});
