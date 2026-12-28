import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { isDay, isId, oneOf } from "@/lib/forms";
import { useListParams } from "@/lib/useListParams";
import { renderPage } from "@/test/app";

function List() {
  const [filters, setFilter, paging] = useListParams({ q: "", status: "confirmed" });
  return (
    <div>
      <p data-testid="state">
        {JSON.stringify({ ...filters, page: paging.page, limit: paging.limit, offset: paging.offset })}
      </p>
      <button type="button" onClick={() => setFilter("q", "shop")}>
        search
      </button>
      <button type="button" onClick={() => setFilter("status", "")}>
        all statuses
      </button>
      <button type="button" onClick={() => setFilter({ q: "", status: "confirmed" })}>
        clear
      </button>
      <button type="button" onClick={() => paging.setPage(3)}>
        page 3
      </button>
      <button type="button" onClick={() => paging.setPage(1)}>
        page 1
      </button>
    </div>
  );
}

const state = () => JSON.parse(screen.getByTestId("state").textContent ?? "{}");

describe("a list's filters and page live in the address", () => {
  it("reads them from the address, with the defaults for what is not there", () => {
    renderPage(<List />, { path: "/orders?q=duka&page=2" });
    expect(state()).toEqual({ q: "duka", status: "confirmed", page: 2, limit: 25, offset: 25 });
  });

  it("writes a changed filter to the address and goes back to the first page", async () => {
    const { router } = renderPage(<List />, { path: "/orders?page=4" });
    await userEvent.click(screen.getByRole("button", { name: "search" }));
    expect(router.state.location.search).toBe("?q=shop");
    expect(state()).toMatchObject({ q: "shop", page: 1, offset: 0 });
  });

  it("keeps an emptied filter in the address when empty is not its default", async () => {
    // "All statuses" is a choice here, different from the default of confirmed only.
    const { router } = renderPage(<List />, { path: "/orders" });
    await userEvent.click(screen.getByRole("button", { name: "all statuses" }));
    expect(router.state.location.search).toBe("?status=");
    expect(state()).toMatchObject({ status: "" });
  });

  it("changes several filters in one step, leaving out those at their default", async () => {
    const { router } = renderPage(<List />, { path: "/orders?q=duka&status=draft&page=2" });
    await userEvent.click(screen.getByRole("button", { name: "clear" }));
    expect(router.state.location.search).toBe("");
  });

  it("adds a step to the history for a page, and replaces it for a filter", async () => {
    const { router } = renderPage(<List />, { path: "/orders" });
    await userEvent.click(screen.getByRole("button", { name: "page 3" }));
    expect(router.state.location.search).toBe("?page=3");
    await userEvent.click(screen.getByRole("button", { name: "search" }));
    expect(router.state.location.search).toBe("?q=shop");
    // Back undoes the page step; the filter step replaced "?page=3", so it lands on the bare list.
    await act(() => router.navigate(-1));
    expect(router.state.location.search).toBe("");
  });

  it("holds a page number from the address to something the API will take", () => {
    renderPage(<List />, { path: "/orders?page=-5" });
    expect(state()).toMatchObject({ page: 1, offset: 0 });
  });

  it("treats a page that is not a number, or is far too large, as within bounds", () => {
    renderPage(<List />, { path: "/orders?page=abc" });
    expect(state()).toMatchObject({ page: 1 });
  });
});

describe("a page number beyond what the API allows", () => {
  it("is brought down to the last one the API's offset limit permits", () => {
    renderPage(<List />, { path: "/orders?page=999999999" });
    expect(state().offset).toBeLessThanOrEqual(10_000_000);
  });
});

const CUSTOMER = "0199a6e1-7d2b-7c11-8f37-0a1b2c3d4e5f";

/** A list that says what each of its filters must look like. */
function Checked() {
  const [filters, setFilter, paging] = useListParams(
    { q: "", status: "confirmed", customer: "", from: "" },
    { pageSize: 10, shapes: { status: oneOf(["", "draft", "confirmed"]), customer: isId, from: isDay } },
  );
  return (
    <div>
      <p data-testid="state">{JSON.stringify({ ...filters, limit: paging.limit, offset: paging.offset })}</p>
      <button type="button" onClick={() => setFilter("status", "draft")}>
        drafts
      </button>
    </div>
  );
}

/** A list on which "All statuses" is a choice, and whose shape forgot to say so. */
function Forgetful() {
  const [filters, setFilter] = useListParams(
    { status: "confirmed" },
    // The default is left out of the shape on purpose: it may always be set, whatever the shape says.
    { shapes: { status: oneOf(["draft"]) } },
  );
  const [said, setSaid] = useState("");
  return (
    <div>
      <p data-testid="state">{JSON.stringify({ ...filters, said })}</p>
      <button
        type="button"
        onClick={() => {
          try {
            setFilter("status", "");
          } catch (error) {
            setSaid((error as Error).message);
          }
        }}
      >
        all statuses
      </button>
      <button type="button" onClick={() => setFilter("status", "confirmed")}>
        confirmed only
      </button>
    </div>
  );
}

describe("what a list reads from the address is checked for shape", () => {
  it("takes every value that fits", () => {
    renderPage(<Checked />, {
      path: `/orders?q=duka&status=draft&customer=${CUSTOMER}&from=2026-12-01&page=3`,
    });
    expect(state()).toEqual({
      q: "duka",
      status: "draft",
      customer: CUSTOMER,
      from: "2026-12-01",
      limit: 10,
      offset: 20,
    });
  });

  it("treats a value that does not fit as not set, so the filter has its default", () => {
    renderPage(<Checked />, { path: "/orders?status=zzz&customer=abc&from=2026-12-1" });
    expect(state()).toMatchObject({ status: "confirmed", customer: "", from: "" });
  });

  it("takes an empty value where empty is one of the filter's own", () => {
    renderPage(<Checked />, { path: "/orders?status=" });
    expect(state()).toMatchObject({ status: "" });
  });

  it("holds the search text to the length the API takes, without being told to", () => {
    renderPage(<List />, { path: `/orders?q=${"x".repeat(100)}` });
    expect(state().q).toHaveLength(100);
  });

  it("treats a search longer than that as no search", () => {
    renderPage(<List />, { path: `/orders?q=${"x".repeat(101)}` });
    expect(state()).toMatchObject({ q: "" });
  });

  it("refuses to set a value its own shape would not take, which would come back as the default", async () => {
    const { router } = renderPage(<Forgetful />, { path: "/orders?status=draft" });
    await userEvent.click(screen.getByRole("button", { name: "all statuses" }));
    expect(state().said).toMatch(/not a value the shape of the "status" filter takes/);
    expect(router.state.location.search).toBe("?status=draft");
    // The default is always a value the page may set, whatever the shape says of it.
    await userEvent.click(screen.getByRole("button", { name: "confirmed only" }));
    expect(router.state.location.search).toBe("");
  });

  it("clears what did not fit out of the address at the next change, and keeps what did", async () => {
    const { router } = renderPage(<Checked />, {
      path: `/orders?q=${"x".repeat(101)}&customer=abc&from=2026-12-01&other=kept`,
    });
    await userEvent.click(screen.getByRole("button", { name: "drafts" }));
    expect(router.state.location.search).toBe("?from=2026-12-01&other=kept&status=draft");
  });
});
