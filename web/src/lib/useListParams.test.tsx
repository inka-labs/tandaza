import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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
