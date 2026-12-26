// What a page's unit test needs: someone signed in with the permissions the test chooses, an API
// that answers what the test says it should, and the page rendered at an address.
//
//   const api = mockApi({ "GET /api/v1/customers": () => ({ items: [], total: 0, limit: 25, offset: 0 }) });
//   renderPage(<CustomersPage />, { path: "/customers?q=shop", permissions: ["customers.view"] });
//   expect(await screen.findByText("No customers yet")).toBeInTheDocument();
//   expect(api.calls[0]?.url.searchParams.get("q")).toBe("shop");

import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { createMemoryRouter, parsePath } from "react-router";
import { RouterProvider } from "react-router/dom";
import { vi } from "vitest";
import type { NavSection, Permission } from "@/api/generated/model";
import { setAccessToken } from "@/api/http";
import { createQueryClient } from "@/app/queryClient";
import { type Session, SessionContext, type SessionContextValue } from "@/lib/session";

export interface ApiCall {
  method: string;
  url: URL;
  /** The JSON body that was sent, parsed; undefined when there was none. */
  body: unknown;
}

type Answer = unknown | Response;
type Handler = (call: ApiCall) => Answer | Promise<Answer>;

/** An API error as the server sends it, for a handler to return. */
export function refusal(
  status: number,
  code: string,
  detail: string,
  fields: { field: string; message: string }[] = [],
): Response {
  const body = { code, detail, fields: fields.map((one) => ({ type: code, ...one })) };
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * Replace the network with the answers given, keyed by "METHOD /path" (no query string). A handler
 * returns what the API's JSON would be, or a Response (use `refusal`) for anything else. A request
 * the test did not expect fails the test with its method and path, instead of hanging.
 */
export function mockApi(handlers: Record<string, Handler>) {
  const calls: ApiCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const call: ApiCall = { method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const handler = handlers[`${method} ${url.pathname}`];
    if (!handler)
      throw new Error(`The test made a request it did not expect: ${method} ${url.pathname}${url.search}`);
    const answer = await handler(call);
    if (answer instanceof Response) return answer;
    if (answer === undefined) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(answer), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    /** The calls made to one route, e.g. `api.to("POST /api/v1/customers")`. */
    to: (route: string) => calls.filter((call) => `${call.method} ${call.url.pathname}` === route),
  };
}

const MENU: NavSection[] = [
  { key: "today", label: "Today", items: [{ key: "today", label: "Today", path: "/" }] },
  {
    key: "sales",
    label: "Sales",
    items: [
      { key: "orders", label: "Orders", path: "/orders" },
      { key: "customers", label: "Customers", path: "/customers" },
    ],
  },
  {
    key: "collections",
    label: "Collections",
    items: [
      { key: "payments", label: "Payments", path: "/payments" },
      { key: "balances", label: "Customer balances", path: "/balances" },
      { key: "open_invoices", label: "Unpaid invoices", path: "/balances/invoices" },
    ],
  },
];

/** Someone signed in to a company in Nairobi that keeps its books in shillings. */
export function makeSession(permissions: readonly string[] = [], navigation: NavSection[] = MENU): Session {
  const role = { id: "00000000-0000-4000-8000-0000000000r1", name: "Supervisor" };
  return {
    user: {
      id: "00000000-0000-4000-8000-0000000000a1",
      email: "achieng@demo.example.com",
      full_name: "Achieng Otieno",
      phone: null,
      is_active: true,
      role_id: role.id,
      role,
    } as Session["user"],
    role: { ...role, permissions: [...permissions] as Permission[] } as Session["role"],
    tenant: {
      id: "00000000-0000-4000-8000-0000000000c1",
      slug: "demo",
      name: "Demo Distributors Ltd",
      timezone: "Africa/Nairobi",
      currency: "KES",
    },
    navigation,
  };
}

export function sessionValue(session: Session | null): SessionContextValue {
  return {
    status: session ? "signed-in" : "signed-out",
    session,
    ended: null,
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
  };
}

interface RenderPageOptions {
  /** The address the page is opened at, query string included. Default "/". */
  path?: string;
  /** The route pattern the page is mounted on, when it reads params: "/customers/:id". Default: everything. */
  route?: string;
  /** What the signed-in role holds, e.g. ["customers.view", "customers.manage"]. Default: nothing. */
  permissions?: readonly string[];
  /**
   * What the address is opened with besides itself, as a link gives it and the address bar does not:
   * `state: { from: "/payments?status=pending" }` for a page that leads back to where it was opened from.
   */
  state?: unknown;
  /** The currency the company keeps its books in, as its ISO code. Default "KES". */
  currency?: string;
}

/**
 * Render a page as the app would: signed in, inside the router and the query client. Returns the
 * router, so a test can read where the page went (`router.state.location`), and the session, so it
 * can see that a page signed out or reloaded it (`expect(session.signOut).toHaveBeenCalled()`).
 */
export function renderPage(
  page: ReactElement,
  { path = "/", route = "*", permissions = [], state, currency }: RenderPageOptions = {},
) {
  setAccessToken("test-token");
  // The app's own client, so a saved change marks what was fetched out of date here as it does there;
  // without the retries, which would only slow a test that expects a failure.
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
  // Other addresses render their own path, so a test can assert where a link or a save went.
  const router = createMemoryRouter(
    [
      { path: route, element: page },
      { path: "*", element: <p>Some other page</p> },
    ],
    { initialEntries: [state === undefined ? path : { ...parsePath(path), state }] },
  );
  const signedIn = makeSession(permissions);
  const session = sessionValue(
    currency ? { ...signedIn, tenant: { ...signedIn.tenant, currency } } : signedIn,
  );
  const view = render(
    <QueryClientProvider client={queryClient}>
      <SessionContext value={session}>
        <RouterProvider router={router} />
      </SessionContext>
    </QueryClientProvider>,
  );
  // `session` holds the stand-ins for signOut and reload, for a test to see that a page called them.
  return { ...view, router, queryClient, session };
}
