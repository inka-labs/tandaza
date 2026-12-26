import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/http";
import { type Column, DataTable, Empty, Pager, SearchBox } from "@/ui";

interface Row {
  id: string;
  number: string;
  customer: string;
  amount: string;
  kind: "order" | "payment";
}

const rows: Row[] = [
  { id: "1", number: "SO-000127", customer: "Baraka Mini Mart", amount: "8,972.60", kind: "order" },
  { id: "2", number: "RC-000096", customer: "Baraka Mini Mart", amount: "8,972.60", kind: "payment" },
];

const columns: Column<Row>[] = [
  { id: "number", header: "No.", essential: true, cell: (row) => row.number },
  { id: "customer", header: "Customer", under: "number", fill: true, cell: (row) => row.customer },
  { id: "amount", header: "Amount (KSh)", align: "end", essential: true, cell: (row) => row.amount },
];

function table(props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  return (
    <DataTable
      caption="Documents"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      empty={<Empty title="No documents yet">They appear here as they are made.</Empty>}
      {...props}
    />
  );
}

describe("a list is a table that says what state it is in", () => {
  it("is a named table with a heading for every column", () => {
    render(table());
    const grid = screen.getByRole("table", { name: "Documents" });
    expect(
      within(grid)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual(["No.", "Customer", "Amount (KSh)"]);
    expect(within(grid).getAllByRole("row")).toHaveLength(3);
  });

  it("stands in with the shape of the table while the first rows load, not with the empty message", () => {
    render(table({ rows: undefined, loading: true }));
    expect(screen.queryByText("No documents yet")).not.toBeInTheDocument();
    expect(screen.getAllByRole("row").length).toBeGreaterThan(3);
    expect(screen.getByRole("table").parentElement).toHaveAttribute("aria-busy", "true");
  });

  it("says what belongs here when there is nothing", () => {
    render(table({ rows: [] }));
    expect(screen.getByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByText("They appear here as they are made.")).toBeInTheDocument();
  });

  it("shows what the API said when loading failed, with a way to try again", async () => {
    const onRetry = vi.fn();
    render(
      table({
        rows: undefined,
        error: new ApiError(500, "server_error", "Something went wrong on the server.", [], null),
        onRetry,
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on the server.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("shows a refusal without a way to try again, which would only be refused again", () => {
    render(
      table({
        rows: undefined,
        error: new ApiError(403, "forbidden", "Your role does not allow this.", [], null),
        onRetry: () => {},
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Your role does not allow this.");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("keeps the rows it has when a refresh fails", () => {
    render(table({ error: new ApiError(0, "offline", "The server could not be reached.", [], null) }));
    expect(screen.getByText("SO-000127")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("tints a row by whose desk it belongs to", () => {
    render(table({ tint: (row) => (row.kind === "payment" ? "accounts" : undefined) }));
    expect(screen.getByText("RC-000096").closest("tr")?.className).toContain("bg-copy-pink");
    expect(screen.getByText("SO-000127").closest("tr")?.className).not.toContain("bg-copy-pink");
  });

  it("repeats a folded column under its essential column, for narrow screens only", () => {
    render(table());
    const cell = screen.getByText("SO-000127").closest("td");
    if (!cell) throw new Error("no cell");
    const folded = within(cell).getByText("Baraka Mini Mart");
    expect(folded.className).toContain("md:hidden");
    // The column itself is the one that is hidden on a narrow screen.
    expect(screen.getByRole("columnheader", { name: "Customer" }).className).toContain("max-md:hidden");
  });
});

describe("the pager", () => {
  it("says which span of the list is in view", () => {
    render(<Pager page={2} pageSize={25} total={104} onPage={() => {}} noun="orders" />);
    expect(screen.getByText(/Showing/)).toHaveTextContent("Showing 26 to 50 of 104 orders");
  });

  it("counts the last page short", () => {
    render(<Pager page={5} pageSize={25} total={104} onPage={() => {}} />);
    expect(screen.getByText(/Showing/)).toHaveTextContent("Showing 101 to 104 of 104");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("steps one page at a time and stops at the ends", async () => {
    const onPage = vi.fn();
    render(<Pager page={1} pageSize={25} total={104} onPage={onPage} />);
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onPage).toHaveBeenCalledWith(2);
  });

  it("shows no buttons for a list that fits on one page, and nothing at all for an empty one", () => {
    const { rerender } = render(<Pager page={1} pageSize={25} total={3} onPage={() => {}} />);
    expect(screen.getByText(/Showing/)).toHaveTextContent("Showing 1 to 3 of 3");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<Pager page={1} pageSize={25} total={0} onPage={() => {}} />);
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
  });

  it("goes to the last page when the address asks for one past the end", () => {
    const onPage = vi.fn();
    render(<Pager page={9} pageSize={25} total={104} onPage={onPage} />);
    expect(onPage).toHaveBeenCalledWith(5);
  });
});

describe("the search box", () => {
  it("waits for a pause in typing before it asks, and trims what was typed", async () => {
    const onChange = vi.fn();
    render(<SearchBox value="" onChange={onChange} label="Search orders" />);

    await userEvent.type(screen.getByRole("searchbox", { name: "Search orders" }), "baraka ");
    // Seven keys were pressed and nothing has been asked yet.
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("baraka"));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("follows the applied search when it changes from outside", () => {
    const { rerender } = render(<SearchBox value="duka" onChange={() => {}} label="Search orders" />);
    expect(screen.getByRole("searchbox")).toHaveValue("duka");
    rerender(<SearchBox value="" onChange={() => {}} label="Search orders" />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
  });
});
