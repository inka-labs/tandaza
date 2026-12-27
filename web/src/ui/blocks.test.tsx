// The smaller building blocks: links, refusals and notices, the figures that close a document, the
// picker, and what a button repeated on every row is called.

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createMemoryRouter, useLocation } from "react-router";
import { RouterProvider } from "react-router/dom";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/http";
import {
  Button,
  Dialog,
  Field,
  Form,
  LinkButton,
  Money,
  Notice,
  Page,
  Picker,
  type PickerOption,
  Problem,
  Refusal,
  SearchBox,
  SerialLink,
  Sums,
  TextInput,
  TextLink,
} from "@/ui";

/** Any page but the first: it says how it was reached. */
function Reached() {
  const location = useLocation();
  return <p>{`Opened ${location.pathname}${location.search} with ${JSON.stringify(location.state)}`}</p>;
}

/** Render something that holds links at "/", with every other address answering how it was reached. */
function at(element: React.ReactNode, initial = "/") {
  const router = createMemoryRouter(
    [
      { path: "/", element },
      { path: "*", element: <Reached /> },
    ],
    { initialEntries: [initial] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

function refused(fields: { field: string; message: string }[], detail = "Some values are not valid.") {
  return new ApiError(
    422,
    "invalid_request",
    detail,
    fields.map((one) => ({ ...one, type: "invalid" })),
    null,
  );
}

describe("links", () => {
  it("a text link is a link to where it says, and can mark what is in view", async () => {
    at(
      <>
        <TextLink to="/customers/7">Baraka Mini Mart</TextLink>
        <TextLink to="/geography?region=3" aria-current="true">
          Nairobi West
        </TextLink>
      </>,
    );
    expect(screen.getByRole("link", { name: "Nairobi West" })).toHaveAttribute("aria-current", "true");
    const link = screen.getByRole("link", { name: "Baraka Mini Mart" });
    expect(link).not.toHaveAttribute("aria-current");
    await userEvent.click(link);
    expect(await screen.findByText("Opened /customers/7 with null")).toBeInTheDocument();
  });

  it("a document number's link can say where it was opened from, without putting it in the address", async () => {
    at(
      <SerialLink to="/payments/9" state={{ from: "/payments?status=pending&page=2" }}>
        RC-000088
      </SerialLink>,
    );
    await userEvent.click(screen.getByRole("link", { name: "RC-000088" }));
    expect(
      await screen.findByText('Opened /payments/9 with {"from":"/payments?status=pending&page=2"}'),
    ).toBeInTheDocument();
  });
});

describe("a button repeated on every row", () => {
  it("is named for its row: the words on it, a space, then what it is about", () => {
    at(
      <>
        <Button about="Kiosk">Switch off</Button>
        <Button>Switch off</Button>
        <LinkButton to="/geography/routes/4/edit" about="Kangemi">
          Edit
        </LinkButton>
      </>,
    );
    // Exactly these names: "Switch offKiosk" would be found by neither a person nor this test.
    expect(screen.getByRole("button", { name: "Switch off Kiosk" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch off" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Kangemi" })).toBeInTheDocument();
  });
});

describe("a button whose action is under way", () => {
  it("keeps the keyboard, says it is busy, and refuses another press", async () => {
    const pressed = vi.fn();
    const { rerender } = render(<Button onClick={pressed}>Save changes</Button>);
    const button = screen.getByRole("button", { name: "Save changes" });
    button.focus();
    rerender(
      <Button onClick={pressed} loading>
        Save changes
      </Button>,
    );
    // Not disabled: a focused button that turns disabled drops the keyboard on nothing.
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("aria-busy", "true");
    await userEvent.click(button);
    expect(pressed).not.toHaveBeenCalled();
  });

  it("keeps the keyboard when it turns unavailable under it, and is disabled once the keyboard moves on", async () => {
    const pressed = vi.fn();
    const { rerender } = render(
      <>
        <Button onClick={pressed}>Save changes</Button>
        <Button>Cancel</Button>
      </>,
    );
    const save = screen.getByRole("button", { name: "Save changes" });
    save.focus();
    // Saved: nothing left to save, so the page disables it.
    rerender(
      <>
        <Button onClick={pressed} disabled>
          Save changes
        </Button>
        <Button>Cancel</Button>
      </>,
    );
    expect(save).toHaveFocus();
    expect(save).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Enter}");
    expect(pressed).not.toHaveBeenCalled();

    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(save).toBeDisabled();
  });

  it("is not pressed again by Enter in a field of its form", async () => {
    const sent = vi.fn();
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          sent();
        }}
      >
        <label>
          Name <input />
        </label>
        <Button type="submit" loading>
          Save changes
        </Button>
      </form>,
    );
    await userEvent.type(screen.getByLabelText("Name"), "Kiosk{Enter}");
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("a refusal with no field to go to", () => {
  it("takes the keyboard to what it says, at the top of the form", () => {
    const { rerender } = render(
      <Form error={null} onSubmit={() => {}}>
        <Button type="submit">Record payment</Button>
      </Form>,
    );
    screen.getByRole("button", { name: "Record payment" }).focus();
    rerender(
      <Form
        error={new ApiError(422, "over", "The amounts add up to more than the payment.", [], null)}
        onSubmit={() => {}}
      >
        <Button type="submit">Record payment</Button>
      </Form>,
    );
    expect(screen.getByRole("alert")).toHaveFocus();
  });

  it("leaves it to the field when there is one to go to", () => {
    render(
      <Form error={refused([{ field: "name", message: "This cannot be empty." }])} onSubmit={() => {}}>
        <Field label="Name" name="name" required>
          <TextInput name="name" />
        </Field>
      </Form>,
    );
    expect(screen.getByLabelText(/^Name/)).toHaveFocus();
  });
});

describe("a refusal that is not about a field", () => {
  it("says the API's sentence as an alert, and nothing at all when there is nothing to say", () => {
    const { rerender } = render(<Refusal error={undefined} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    rerender(
      <Refusal error={new ApiError(409, "wrong_status", "This order is already confirmed.", [], null)} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This order is already confirmed.");

    rerender(<Refusal>Add at least one product.</Refusal>);
    expect(screen.getByRole("alert")).toHaveTextContent("Add at least one product.");
  });

  it("shows a form's message for a name that has no field, so the form does not repeat it at the top", () => {
    const error = refused([
      { field: "permissions", message: "You cannot give a permission you do not hold yourself." },
      { field: "name", message: "This cannot be empty." },
    ]);
    render(
      <Form error={error} onSubmit={() => {}}>
        <Field label="Name" name="name" required>
          <TextInput name="name" />
        </Field>
        <section aria-label="Permissions">
          <Refusal field="permissions" />
        </section>
      </Form>,
    );
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("You cannot give a permission you do not hold yourself.");
    expect(within(screen.getByRole("region", { name: "Permissions" })).getByRole("alert")).toBe(alerts[0]);
  });

  it("puts a class on what holds a field's message, which is there before the message is", () => {
    const error = refused([{ field: "permissions", message: "Choose at least one." }]);
    const { container, rerender } = render(
      <Form error={null} onSubmit={() => {}}>
        <Refusal field="permissions" className="mt-4" />
      </Form>,
    );
    const holder = container.querySelector('[data-field="permissions"]');
    expect(holder).toHaveClass("mt-4");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    rerender(
      <Form error={error} onSubmit={() => {}}>
        <Refusal field="permissions" className="mt-4" />
      </Form>,
    );
    expect(container.querySelector('[data-field="permissions"]')).toHaveClass("mt-4");
    // On the holder only: on the sentence too it would be spaced twice.
    expect(screen.getByRole("alert")).not.toHaveClass("mt-4");
    expect(container.querySelector('[data-field="permissions"]')).toContainElement(screen.getByRole("alert"));
  });

  it("puts the class on the sentence itself when it is not about a field", () => {
    render(<Refusal className="mt-4">Add at least one product.</Refusal>);
    expect(screen.getByRole("alert")).toHaveClass("mt-4");
  });

  it("says a message with nowhere to sit at the top of the form, as before", () => {
    const error = refused([{ field: "permissions", message: "Choose at least one." }]);
    render(
      <Form error={error} onSubmit={() => {}}>
        <Refusal field="lines.0" />
      </Form>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Permissions: Choose at least one.");
  });
});

describe("a notice", () => {
  it("is a note, not an alert: it is true of the page, not a failure", () => {
    render(<Notice>No price list is the default.</Notice>);
    expect(screen.getByRole("note")).toHaveTextContent("No price list is the default.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the figures that close a document", () => {
  it("gives each figure its label, in the order given", () => {
    render(
      <Sums
        items={[
          { label: "Subtotal (KSh)", value: <Money value="4800.00" /> },
          { label: "Tax (KSh)", value: <Money value="768.00" /> },
          { label: "Total (KSh)", value: <Money value="5568.00" />, total: true },
        ]}
      />,
    );
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Subtotal (KSh)",
      "Tax (KSh)",
      "Total (KSh)",
    ]);
    expect(screen.getAllByRole("definition").map((figure) => figure.textContent)).toEqual([
      "4,800.00",
      "768.00",
      "5,568.00",
    ]);
  });

  it("shows a dash for a figure there is not yet, and rules off a total only once it is one", () => {
    const { rerender } = render(
      <Sums
        items={[
          { label: "Subtotal (KSh)", value: undefined },
          { label: "Total (KSh)", value: undefined, total: true },
        ]}
      />,
    );
    const waiting = screen.getAllByRole("definition");
    expect(waiting.map((figure) => figure.textContent)).toEqual([
      "\u2014Not yet known",
      "\u2014Not yet known",
    ]);
    expect(waiting[1]).not.toHaveClass("border-double");
    // Still the heavier line, so the panel does not jump when the figure arrives.
    expect(waiting[1]).toHaveClass("font-bold");

    rerender(
      <Sums
        items={[
          { label: "Subtotal (KSh)", value: <Money value="4800.00" /> },
          { label: "Total (KSh)", value: <Money value="5568.00" />, total: true },
        ]}
      />,
    );
    const known = screen.getAllByRole("definition");
    expect(known[1]).toHaveTextContent("5,568.00");
    expect(known[1]).toHaveClass("border-double");
    expect(known[0]).not.toHaveClass("border-double");
  });
});

describe("something that could not be loaded", () => {
  const again = { name: "Try again" };

  it("offers to try again when the server fell over or could not be reached", async () => {
    const retry = vi.fn();
    const { rerender } = render(
      <Problem
        error={new ApiError(500, "server_error", "Something went wrong on the server.", [], null)}
        onRetry={retry}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on the server.");
    await userEvent.click(screen.getByRole("button", again));
    expect(retry).toHaveBeenCalledTimes(1);

    rerender(
      <Problem
        error={new ApiError(0, "unreachable", "The server could not be reached.", [], null)}
        onRetry={retry}
      />,
    );
    expect(screen.getByRole("button", again)).toBeInTheDocument();
    rerender(<Problem error={new Error("anything else")} onRetry={retry} />);
    expect(screen.getByRole("button", again)).toBeInTheDocument();
  });

  it.each([403, 404, 409, 422])(
    "offers nothing after a refusal (%i): asking again gets the same answer",
    (status) => {
      render(
        <Problem
          error={new ApiError(status, "refused", "Your role does not allow this.", [], null)}
          onRetry={() => {}}
        />,
      );
      expect(screen.getByRole("alert")).toHaveTextContent("Your role does not allow this.");
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    },
  );

  it("fits on a line under a field when it is small, saying what could not be loaded", () => {
    render(
      <Problem
        small
        what="The categories could not be loaded."
        error={new ApiError(500, "server_error", "The server had a problem.", [], null)}
        onRetry={() => {}}
      />,
    );
    const said = screen.getByRole("alert");
    expect(said).toHaveTextContent("The categories could not be loaded. The server had a problem.");
    // Not the block that fills an empty panel: no room above and below, no narrow centred column.
    expect(said).not.toHaveClass("py-10");
    expect(said).not.toHaveClass("max-w-md");
    expect(said).not.toHaveClass("text-center");
    expect(said.querySelector("p")).toHaveClass("text-sm");
  });

  it("offers nothing when there is no way to ask again", () => {
    render(<Problem error={new Error("anything")} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

type Afterwards = "confirmed" | "confirmed a moment later" | "refused" | "kept";

/**
 * A document with a decision to make, which is made (or found already made) when Confirm is pressed.
 * The dialog's own button takes the focus as it appears, as the payment decision's does.
 */
function Deciding({
  afterwards,
  mounted = "always",
}: {
  afterwards: Afterwards;
  mounted?: "always" | "while open";
}) {
  const [status, setStatus] = useState<"draft" | "confirmed">("draft");
  const [asking, setAsking] = useState(false);
  const [refusal, setRefusal] = useState<ApiError | null>(null);
  const draft = status === "draft";
  const dialog = (
    <Dialog
      open={asking}
      onOpenChange={setAsking}
      title="Confirm SO-000127?"
      description="This takes the goods off the van."
      possible={draft}
      footer={
        <>
          <Button
            variant="primary"
            autoFocus
            onClick={() => {
              if (afterwards === "kept") return setAsking(false);
              // Someone else confirmed it first: the API refuses, and the order is read again.
              if (afterwards === "refused") {
                setRefusal(new ApiError(409, "wrong_status", "This order is already confirmed.", [], null));
                return setStatus("confirmed");
              }
              setAsking(false);
              // The dialog closes on the API's answer; the order on the page is read again after it.
              if (afterwards === "confirmed") setStatus("confirmed");
              else window.setTimeout(() => setStatus("confirmed"), 30);
            }}
          >
            Confirm
          </Button>
          <Button variant="quiet" onClick={() => setAsking(false)}>
            Keep as draft
          </Button>
        </>
      }
    >
      <Refusal error={refusal} />
    </Dialog>
  );
  return (
    <Page
      title="Order SO-000127"
      actions={draft ? <Button onClick={() => setAsking(true)}>Confirm order</Button> : null}
    >
      <p>{draft ? "Draft" : "Confirmed"}</p>
      {mounted === "always" || asking ? dialog : null}
    </Page>
  );
}

describe("a dialog", () => {
  const open = async (afterwards: Afterwards, mounted: "always" | "while open" = "always") => {
    at(<Deciding afterwards={afterwards} mounted={mounted} />);
    await userEvent.click(screen.getByRole("button", { name: "Confirm order" }));
    return within(await screen.findByRole("dialog", { name: "Confirm SO-000127?" }));
  };
  const heading = () => screen.getByRole("heading", { level: 1, name: "Order SO-000127" });

  it("offers its action, a way to keep things as they are, and a way out, and says what will happen", async () => {
    const dialog = await open("kept");
    expect(dialog.getAllByRole("button").map((button) => button.textContent || button.ariaLabel)).toEqual([
      "Close",
      "Confirm",
      "Keep as draft",
    ]);
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("This takes the goods off the van.");
  });

  it("withdraws an action that can no longer be taken, and keeps what the API said about it", async () => {
    const dialog = await open("refused");
    await userEvent.click(dialog.getByRole("button", { name: "Confirm" }));

    // Still open, with the refusal to read; the action that would only be refused again is gone,
    // and so is the sentence that said what it would do.
    expect(dialog.getByRole("alert")).toHaveTextContent("This order is already confirmed.");
    expect(dialog.getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
    expect(dialog.queryByText("This takes the goods off the van.")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
    // The button that was pressed has gone from under the keyboard, which stays inside the dialog:
    // the page behind does not take it to its heading while a dialog is open.
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);

    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The button that opened it went when the order was read again: the heading has the keyboard.
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it.each(["always", "while open"] as const)(
    "gives the keyboard back to the button that opened it, not to its own button that took it (%s mounted)",
    async (mounted) => {
      const dialog = await open("kept", mounted);
      expect(dialog.getByRole("button", { name: "Confirm" })).toHaveFocus();
      await userEvent.click(dialog.getByRole("button", { name: "Keep as draft" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Confirm order" })).toHaveFocus());
    },
  );

  it("gives the keyboard to the page's heading when that button is gone", async () => {
    const dialog = await open("confirmed");
    await userEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("gives it to the heading too when that button goes a moment after the dialog has closed", async () => {
    const dialog = await open("confirmed a moment later");
    await userEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    // First back to the button, which is still there; then the order is read again and it goes.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Confirm order" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(heading()).toHaveFocus());
  });
});

/** A list whose rows can be removed, each by its own button. */
function Removing() {
  const [rows, setRows] = useState(["Kiosk", "Mini Mart"]);
  return (
    <Page title="Categories">
      {rows.map((row) => (
        <p key={row}>
          {row}{" "}
          <Button about={row} onClick={() => setRows((now) => now.filter((one) => one !== row))}>
            Remove
          </Button>
        </p>
      ))}
      <Button>Add category</Button>
    </Page>
  );
}

describe("the keyboard on a page", () => {
  const heading = () => screen.getByRole("heading", { level: 1, name: "Categories" });

  it("goes to the heading when the control that had it leaves the page", async () => {
    at(<Removing />);
    await userEvent.click(screen.getByRole("button", { name: "Remove Kiosk" }));
    expect(screen.queryByRole("button", { name: "Remove Kiosk" })).not.toBeInTheDocument();
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("stays where it is when something else leaves the page", async () => {
    at(<Removing />);
    await userEvent.click(screen.getByRole("button", { name: "Remove Kiosk" }));
    await waitFor(() => expect(heading()).toHaveFocus());
    // Now on Add category, while the other row goes by some other hand: nothing moves the keyboard.
    screen.getByRole("button", { name: "Add category" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Remove Mini Mart" }));
    expect(screen.queryByRole("button", { name: "Remove Mini Mart" })).not.toBeInTheDocument();
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    expect(screen.getByRole("button", { name: "Add category" })).toHaveFocus();
  });

  it("is not taken from someone who put it nowhere themselves", async () => {
    at(<Removing />);
    // A click on the bare page leaves the keyboard on nothing, by the person's own doing. A row
    // going after that is no reason to move it: the control that last had it is still there.
    const add = screen.getByRole("button", { name: "Add category" });
    add.focus();
    add.blur();
    expect(document.body).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Remove Kiosk" }));
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    expect(document.body).toHaveFocus();
  });
});

describe("a search box", () => {
  it("stops at the longest search the API takes, unless told another length", () => {
    const { rerender } = render(<SearchBox value="" onChange={() => {}} label="Search orders" />);
    expect(screen.getByRole("searchbox", { name: "Search orders" })).toHaveAttribute("maxlength", "100");
    rerender(<SearchBox value="" onChange={() => {}} label="Search orders" maxLength={20} />);
    expect(screen.getByRole("searchbox", { name: "Search orders" })).toHaveAttribute("maxlength", "20");
  });

  it("takes the keyboard as its page opens when asked to, though the page's heading asks first", () => {
    at(
      <Page title="Search">
        <SearchBox value="" onChange={() => {}} label="Search everything" focusOnOpen />
      </Page>,
    );
    expect(screen.getByRole("searchbox", { name: "Search everything" })).toHaveFocus();
  });

  it("leaves the keyboard on the heading on every other page", () => {
    at(
      <Page title="Orders">
        <SearchBox value="" onChange={() => {}} label="Search orders" />
      </Page>,
    );
    expect(screen.getByRole("heading", { name: "Orders" })).toHaveFocus();
  });
});

const shops: PickerOption[] = [
  { id: "1", label: "Baraka Mini Mart", hint: "C0007" },
  { id: "2", label: "Bahati Wholesalers", hint: "C0012" },
];

function ShopPicker({
  search,
  onChange = () => {},
}: {
  search: (query: string) => Promise<PickerOption[]>;
  onChange?: (value: PickerOption | null) => void;
}) {
  return (
    <Field label="Customer" name="customer_id">
      <Picker value={null} onChange={onChange} search={search} placeholder="Choose a customer" />
    </Field>
  );
}

describe("a picker", () => {
  it("starts searching with what is typed on it while it is closed", async () => {
    const search = vi.fn(async (query: string) =>
      shops.filter((shop) => shop.label.toLowerCase().includes(query)),
    );
    const chosen = vi.fn();
    render(<ShopPicker search={search} onChange={chosen} />);

    screen.getByRole("button", { name: /Customer/ }).focus();
    await userEvent.keyboard("bar");

    // All three letters: the first opened the picker and is not replaced by the second.
    expect(await screen.findByRole("combobox")).toHaveValue("bar");
    await waitFor(() => expect(search).toHaveBeenLastCalledWith("bar"));
    expect(await screen.findByText("Baraka Mini Mart")).toBeInTheDocument();
    expect(screen.queryByText("Bahati Wholesalers")).not.toBeInTheDocument();

    await userEvent.keyboard("{Enter}");
    expect(chosen).toHaveBeenCalledWith(shops[0]);
  });

  it("still opens with Space, without taking the key as text", async () => {
    const search = vi.fn(async () => shops);
    render(<ShopPicker search={search} />);
    screen.getByRole("button", { name: /Customer/ }).focus();
    await userEvent.keyboard(" ");
    const field = await screen.findByRole("combobox");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(""));
  });

  it("leaves a shortcut alone", async () => {
    const search = vi.fn(async () => shops);
    render(<ShopPicker search={search} />);
    screen.getByRole("button", { name: /Customer/ }).focus();
    await userEvent.keyboard("{Control>}r{/Control}");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(search).not.toHaveBeenCalled();
  });
});
