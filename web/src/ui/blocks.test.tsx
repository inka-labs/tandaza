// The smaller building blocks: links, refusals and notices, the figures that close a document, the
// picker, and what a button repeated on every row is called.

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, useLocation } from "react-router";
import { RouterProvider } from "react-router/dom";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/http";
import {
  Button,
  Field,
  Form,
  LinkButton,
  Money,
  Notice,
  Page,
  Picker,
  type PickerOption,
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
