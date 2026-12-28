import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCreateCustomer, useListCustomers } from "@/api/generated/endpoints/customers/customers";
import type { CustomerCreate, PageCustomerRead } from "@/api/generated/model";
import { ApiError, http, onSessionLost, refreshAccessToken, setAccessToken } from "@/api/http";
import { mockApi, refusal } from "@/test/app";

const page = {
  items: [{ name: "Mama Njeri Shop", credit_limit: "5000.00" }],
  total: 1,
  limit: 10,
  offset: 0,
};
const token = (value: string) => ({ access_token: value, expires_in: 900, token_type: "bearer" });
const expired = () => refusal(401, "unauthorized", "Your sign-in has expired.");

afterEach(() => {
  setAccessToken(null);
  onSessionLost(null);
});

let seen: { page?: PageCustomerRead; created?: unknown; error?: unknown } = {};

function Probe({ body }: { body?: CustomerCreate }) {
  // route_id is null on purpose: a filter that is not set must not reach the address.
  const list = useListCustomers({ q: "shop", limit: 10, route_id: null });
  const create = useCreateCustomer();
  seen = { page: list.data, created: create.data, error: create.error ?? list.error };
  return (
    <div>
      <p>{list.data ? `${list.data.items[0]?.name} (${list.data.total})` : "loading"}</p>
      <p>{seen.error instanceof ApiError ? `failed ${seen.error.status}` : "ok"}</p>
      <button type="button" onClick={() => body && create.mutate({ data: body })}>
        Save
      </button>
    </div>
  );
}

function renderProbe(body?: CustomerCreate) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Probe body={body} />
    </QueryClientProvider>,
  );
}

describe("the generated hooks, through http", () => {
  it("asks the same origin, leaves unset filters out, sends the token, and resolves to the body itself", async () => {
    setAccessToken("abc.def.ghi");
    const api = mockApi({ "GET /api/v1/customers": () => page });
    renderProbe();

    expect(await screen.findByText("Mama Njeri Shop (1)")).toBeInTheDocument();
    expect(api.calls).toHaveLength(1);
    expect(`${api.calls[0]?.url.pathname}${api.calls[0]?.url.search}`).toBe(
      "/api/v1/customers?q=shop&limit=10",
    );
    const sent = new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers);
    expect(sent.get("Authorization")).toBe("Bearer abc.def.ghi");
    // Not wrapped in {data, status}; money stays text.
    expect(seen.page?.items[0]?.credit_limit).toBe("5000.00");
  });

  it("posts the JSON body and resolves to the created record", async () => {
    const body: CustomerCreate = { code: "C002", name: "Baraka Duka", credit_limit: "1500.00" };
    const api = mockApi({
      "GET /api/v1/customers": () => page,
      "POST /api/v1/customers": (call) =>
        new Response(JSON.stringify({ ...(call.body as object), id: "1" }), { status: 201 }),
    });
    renderProbe(body);
    await screen.findByText("Mama Njeri Shop (1)");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(seen.created).toMatchObject({ id: "1", name: "Baraka Duka" }));
    expect(api.to("POST /api/v1/customers")[0]?.body).toEqual(body);
  });

  it("turns a refusal into an ApiError that carries the API's code, sentence and fields", async () => {
    mockApi({
      "GET /api/v1/customers": () => page,
      "POST /api/v1/customers": () =>
        refusal(409, "already_exists", "Another customer already has this code.", [
          { field: "code", message: "Another customer already has this code." },
        ]),
    });
    renderProbe({ code: "C001", name: "Again" });
    await screen.findByText("Mama Njeri Shop (1)");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("failed 409")).toBeInTheDocument();
    expect(seen.error).toMatchObject({
      status: 409,
      code: "already_exists",
      detail: "Another customer already has this code.",
      fields: [{ field: "code", message: "Another customer already has this code.", type: "already_exists" }],
    });
  });
});

describe("an error from the API", () => {
  const answered = (status: number) => new ApiError(status, "any", "Any sentence.", [], null);

  it("is a refusal when the API understood the request and said no", () => {
    for (const status of [400, 401, 403, 404, 409, 422, 499])
      expect(answered(status).refused, `${status}`).toBe(true);
  });

  it("is not one when the server fell over, could not be reached, or said not now", () => {
    // 408 took too long, 425 came too early, 429 was one too many: asking again is the thing to do.
    for (const status of [0, 399, 408, 425, 429, 500, 502, 503]) {
      expect(answered(status).refused, `${status}`).toBe(false);
    }
  });
});

describe("http", () => {
  it("returns undefined for an answer with no content", async () => {
    mockApi({ "DELETE /api/v1/anything": () => undefined });
    await expect(http("/api/v1/anything", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("says the server cannot be reached when the answer is not the API's own, or there is none", async () => {
    mockApi({ "GET /api/v1/anything": () => new Response("Bad gateway", { status: 502 }) });
    await expect(http("/api/v1/anything")).rejects.toMatchObject({ status: 502, code: "error", fields: [] });
    await expect(http("/api/v1/anything")).rejects.toThrow(/could not be reached/);

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(http("/api/v1/anything")).rejects.toMatchObject({ status: 0, code: "offline" });
  });
});

describe("an expired sign-in", () => {
  it("is renewed once and the request sent again, with the new token", async () => {
    setAccessToken("old");
    let asked = 0;
    const api = mockApi({
      "GET /api/v1/customers": () => (asked++ === 0 ? expired() : page),
      "POST /api/v1/auth/refresh": () => token("new"),
    });
    const lost = vi.fn();
    onSessionLost(lost);

    await expect(http("/api/v1/customers")).resolves.toEqual(page);

    expect(api.calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      "GET /api/v1/customers",
      "POST /api/v1/auth/refresh",
      "GET /api/v1/customers",
    ]);
    const again = new Headers(vi.mocked(fetch).mock.calls[2]?.[1]?.headers);
    expect(again.get("Authorization")).toBe("Bearer new");
    expect(lost).not.toHaveBeenCalled();
  });

  it("is renewed for the routes under /auth that need a sign-in too", async () => {
    // /auth/me and /auth/navigation are ordinary signed-in routes. Only login, refresh and logout
    // answer 401 for reasons of their own.
    let asked = 0;
    const api = mockApi({
      "GET /api/v1/auth/me": () => (asked++ === 0 ? expired() : { user: {} }),
      "POST /api/v1/auth/refresh": () => token("new"),
    });
    await expect(http("/api/v1/auth/me")).resolves.toEqual({ user: {} });
    expect(api.to("POST /api/v1/auth/refresh")).toHaveLength(1);
  });

  it("makes one renewal however many requests find the sign-in expired at once", async () => {
    const renewed = new Set<string>();
    const api = mockApi({
      "GET /api/v1/customers": () => (renewed.size ? page : expired()),
      "GET /api/v1/orders": () => (renewed.size ? page : expired()),
      "POST /api/v1/auth/refresh": async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        renewed.add("yes");
        return token("new");
      },
    });
    await Promise.all([http("/api/v1/customers"), http("/api/v1/orders")]);
    expect(api.to("POST /api/v1/auth/refresh")).toHaveLength(1);
  });

  it("ends the session when it cannot be renewed", async () => {
    mockApi({
      "GET /api/v1/customers": expired,
      "POST /api/v1/auth/refresh": () => refusal(401, "session_expired", "Please sign in again."),
    });
    const lost = vi.fn();
    onSessionLost(lost);

    await expect(http("/api/v1/customers")).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledTimes(1);
    await expect(refreshAccessToken()).resolves.toBe("over");
  });

  it("does not end the session because the server is in trouble", async () => {
    mockApi({
      "GET /api/v1/customers": expired,
      "POST /api/v1/auth/refresh": () => new Response("Bad gateway", { status: 502 }),
    });
    const lost = vi.fn();
    onSessionLost(lost);

    await expect(http("/api/v1/customers")).rejects.toMatchObject({ status: 0, code: "offline" });
    expect(lost).not.toHaveBeenCalled();
    await expect(refreshAccessToken()).resolves.toBe("unreachable");
  });

  it("is not renewed for a wrong password", async () => {
    const api = mockApi({
      "POST /api/v1/auth/login": () => refusal(401, "bad_credentials", "Wrong company, email or password."),
    });
    const lost = vi.fn();
    onSessionLost(lost);

    await expect(http("/api/v1/auth/login", { method: "POST", body: "{}" })).rejects.toMatchObject({
      code: "bad_credentials",
      detail: "Wrong company, email or password.",
    });
    expect(api.calls).toHaveLength(1);
    expect(lost).not.toHaveBeenCalled();
  });
});
