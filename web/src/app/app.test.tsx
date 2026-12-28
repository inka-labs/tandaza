// The app as a whole, with the network stubbed: who gets in, what they see, and what happens when
// the sign-in ends.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import { afterEach, describe, expect, it } from "vitest";
import { onSessionLost, setAccessToken } from "@/api/http";
import { routes } from "@/app/routes";
import { SessionProvider } from "@/app/SessionProvider";
import { makeSession, mockApi, refusal } from "@/test/app";
import { Notifications } from "@/ui/overlays";

const who = makeSession([
  "orders.view",
  "orders.create",
  "customers.view",
  "payments.view",
  "inventory.view",
]);
const me = { user: who.user, role: who.role, tenant: who.tenant };
const token = { access_token: "aaa.bbb.ccc", expires_in: 900, token_type: "bearer" };
const nothingToday = {
  "GET /api/v1/overview": () => ({
    day: null,
    vans: null,
    attention: {
      rejected_payments: [],
      payments_waiting: { count: 0, amount: "0.00" },
      overdue: null,
      low_stock: null,
    },
  }),
  "GET /api/v1/overview/book": () => ({ items: [], total: 0, limit: 10, offset: 0 }),
};

function open(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <RouterProvider router={router} />
        <Notifications />
      </SessionProvider>
    </QueryClientProvider>,
  );
  return router;
}

afterEach(() => {
  setAccessToken(null);
  onSessionLost(null);
});

describe("someone who is not signed in", () => {
  it("gets the sign-in page at whatever address they open, without the API being asked", async () => {
    const api = mockApi({});
    open("/customers/123");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
  });

  it("signs in and lands on the page they were going to, with the menu the API gives their role", async () => {
    const api = mockApi({
      "POST /api/v1/auth/login": () => token,
      "GET /api/v1/auth/me": () => me,
      "GET /api/v1/auth/navigation": () => who.navigation,
      ...nothingToday,
    });
    const router = open("/");

    await userEvent.type(await screen.findByLabelText("Company"), " Demo ");
    await userEvent.type(screen.getByLabelText("Email"), "achieng@demo.example.com");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    // The company's short name is tidied before it is sent, and the browser is asked to keep the
    // sign-in in a cookie, never in something a script can read.
    expect(api.to("POST /api/v1/auth/login")[0]?.body).toEqual({
      tenant: "demo",
      email: "achieng@demo.example.com",
      password: "correct horse battery",
      keep: "cookie",
    });
    expect(await screen.findByRole("heading", { name: "Today's book" })).toBeInTheDocument();
    const sections = within(screen.getByRole("navigation", { name: "Sections" }));
    expect(sections.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Today",
      "Sales",
      "Collections",
    ]);
    expect(sections.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "New sale" })).toHaveAttribute("href", "/orders/new");
    expect(router.state.location.pathname).toBe("/");
    expect(window.localStorage.getItem("tandaza.company")).toBe("demo");
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("aaa.bbb.ccc");
  });

  it("is told what the API said when the password is wrong, and stays on the form", async () => {
    mockApi({
      "POST /api/v1/auth/login": () => refusal(401, "bad_credentials", "Wrong company, email or password."),
    });
    open("/");

    await userEvent.type(await screen.findByLabelText("Company"), "demo");
    await userEvent.type(screen.getByLabelText("Email"), "achieng@demo.example.com");
    await userEvent.type(screen.getByLabelText("Password"), "not it");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong company, email or password.");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });
});

describe("someone with a sign-in saved in this browser", () => {
  function saved() {
    window.localStorage.setItem("tandaza.signed-in", "1");
  }

  it("is let straight in, and sees only what their role allows", async () => {
    saved();
    const clerk = makeSession(["customers.view"]);
    mockApi({
      "POST /api/v1/auth/refresh": () => token,
      "GET /api/v1/auth/me": () => ({ user: clerk.user, role: clerk.role, tenant: clerk.tenant }),
      "GET /api/v1/auth/navigation": () => clerk.navigation,
      ...nothingToday,
    });
    open("/");

    expect(await screen.findByRole("heading", { name: "Today's book" })).toBeInTheDocument();
    // No permission to make sales: the button is not there to be refused.
    expect(screen.queryByRole("link", { name: "New sale" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("searchbox", { name: "Search orders, customers and products" }),
    ).toBeInTheDocument();
  });

  it("shows in the bar's search box only what the results page is searching for", async () => {
    saved();
    const api = mockApi({
      "POST /api/v1/auth/refresh": () => token,
      "GET /api/v1/auth/me": () => me,
      "GET /api/v1/auth/navigation": () => who.navigation,
    });
    const bar = () => screen.getByRole("searchbox", { name: "Search orders, customers and products" });

    // A text in the address that is longer than the API takes is no search: the page says so by
    // asking for nothing, and the bar's box does not hold what nobody is searching for.
    const first = open(`/search?q=${"z".repeat(150)}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Search" })).toBeInTheDocument();
    expect(bar()).toHaveValue("");

    // Nor spaces alone.
    await first.navigate("/search?q=%20%20");
    await waitFor(() => expect(first.state.location.search).toBe("?q=%20%20"));
    expect(bar()).toHaveValue("");
    expect(api.calls.filter((call) => call.url.searchParams.has("q"))).toHaveLength(0);

    // A text with spaces round it is shown as it is searched for, without them.
    await first.navigate("/search?q=%20%20tea%20%20");
    await waitFor(() => expect(bar()).toHaveValue("tea"));
  });

  it("gets the sign-in page when the saved sign-in has run out", async () => {
    saved();
    mockApi({ "POST /api/v1/auth/refresh": () => refusal(401, "session_expired", "Please sign in again.") });
    open("/orders");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(window.localStorage.getItem("tandaza.signed-in")).toBeNull();
  });

  it("is told the server cannot be reached, which is not the same as being signed out", async () => {
    saved();
    let down = true;
    mockApi({
      "POST /api/v1/auth/refresh": () => (down ? new Response("Bad gateway", { status: 502 }) : token),
      "GET /api/v1/auth/me": () => me,
      "GET /api/v1/auth/navigation": () => who.navigation,
      ...nothingToday,
    });
    open("/");

    expect(await screen.findByRole("heading", { name: "Tandaza cannot be reached" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sign in" })).not.toBeInTheDocument();
    // The note that a sign-in exists is kept, so trying again can still find it.
    expect(window.localStorage.getItem("tandaza.signed-in")).toBe("1");

    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Today's book" })).toBeInTheDocument();
  });

  it("is shown the sign-in page, with the reason, when the sign-in ends under them", async () => {
    saved();
    let ended = false;
    mockApi({
      "POST /api/v1/auth/refresh": () =>
        ended ? refusal(401, "session_expired", "Please sign in again.") : token,
      "GET /api/v1/auth/me": () => me,
      "GET /api/v1/auth/navigation": () => who.navigation,
      "GET /api/v1/overview": () =>
        ended
          ? refusal(401, "unauthorized", "Your sign-in has expired.")
          : nothingToday["GET /api/v1/overview"](),
      "GET /api/v1/overview/book": nothingToday["GET /api/v1/overview/book"],
    });
    open("/");
    await screen.findByRole("heading", { name: "Today's book" });

    ended = true;
    await userEvent.click(screen.getByRole("button", { name: "The day before" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText(/Your sign-in ran out/)).toBeInTheDocument();
  });

  it("signs out through the server, and is told when that could not be done", async () => {
    saved();
    let reachable = false;
    const api = mockApi({
      "POST /api/v1/auth/refresh": () => token,
      "GET /api/v1/auth/me": () => me,
      "GET /api/v1/auth/navigation": () => who.navigation,
      "POST /api/v1/auth/logout": () =>
        reachable ? undefined : new Response("Bad gateway", { status: 502 }),
      ...nothingToday,
    });
    open("/");
    await screen.findByRole("heading", { name: "Today's book" });

    // The server cannot be reached: the cookie is still there, so saying "signed out" would be untrue.
    await userEvent.click(screen.getByRole("button", { name: /Achieng Otieno/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByText(/could not be reached/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Today's book" })).toBeInTheDocument();

    reachable = true;
    await userEvent.click(screen.getByRole("button", { name: /Achieng Otieno/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    await waitFor(() => expect(api.to("POST /api/v1/auth/logout")).toHaveLength(2));
    expect(window.localStorage.getItem("tandaza.signed-in")).toBeNull();
  });
});

describe("an address with nothing behind it", () => {
  it("says so inside the app, with a way back", async () => {
    window.localStorage.setItem("tandaza.signed-in", "1");
    mockApi({
      "POST /api/v1/auth/refresh": () => token,
      "GET /api/v1/auth/me": () => me,
      "GET /api/v1/auth/navigation": () => who.navigation,
    });
    open("/no/such/page");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Today" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("navigation", { name: "Sections" })).toBeInTheDocument();
  });
});
