// What is asked for again, and when: after a change that was saved, and after one the API refused.

import { QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/http";
import { createQueryClient } from "@/app/queryClient";

/** A screen showing one fetched thing, with a button that tries to change it. */
function Screen({ read, change }: { read: () => Promise<string>; change: () => Promise<void> }) {
  const order = useQuery({ queryKey: ["order"], queryFn: read });
  const confirm = useMutation({ mutationFn: change });
  return (
    <>
      <p>Order is {order.data ?? "loading"}</p>
      <button type="button" onClick={() => confirm.mutate()}>
        Confirm
      </button>
      {confirm.error ? <p role="alert">{confirm.error.message}</p> : null}
    </>
  );
}

/** Render the screen; `reads` counts how often it has asked for the order. */
function open(change: () => Promise<void>) {
  const count = { reads: 0 };
  const read = async () => {
    count.reads += 1;
    return count.reads === 1 ? "a draft" : "confirmed by someone else";
  };
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Screen read={read} change={change} />
    </QueryClientProvider>,
  );
  return count;
}

const refusedWith = (status: number, code: string, detail: string) => async () => {
  throw new ApiError(status, code, detail, [], null);
};

describe("after a change", () => {
  it("asks again for what is on screen once it is saved", async () => {
    const count = open(async () => {});
    expect(await screen.findByText("Order is a draft")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Order is confirmed by someone else")).toBeInTheDocument();
    expect(count.reads).toBe(2);
  });

  it.each([
    [409, "wrong_status", "This order is already confirmed."],
    [404, "not_found", "Order not found."],
    [422, "unknown_reference", "That region does not exist."],
    [403, "forbidden", "Your role does not allow this."],
  ])(
    "asks again when the API refuses it with %i, so the refusal is read beside what is true now",
    async (status, code, detail) => {
      const count = open(refusedWith(status, code, detail));
      expect(await screen.findByText("Order is a draft")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(detail);
      expect(await screen.findByText("Order is confirmed by someone else")).toBeInTheDocument();
      expect(count.reads).toBe(2);
    },
  );

  it.each([
    [0, "unreachable", "The server could not be reached."],
    [500, "server_error", "Something went wrong on the server."],
    [401, "session_expired", "Please sign in again."],
  ])("does not ask again after %i: nothing is known to have changed", async (status, code, detail) => {
    const count = open(refusedWith(status, code, detail));
    expect(await screen.findByText("Order is a draft")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(detail);
    // Give a wrongly started read every chance to finish before saying there was none.
    await waitFor(() => expect(screen.getByText("Order is a draft")).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count.reads).toBe(1);
  });
});
