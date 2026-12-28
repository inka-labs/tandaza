import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/api/http";
import { Field, Form, FormActions, Select, TextInput } from "@/ui";

function refused(fields: { field: string; message: string }[], detail = "Some values are not valid.") {
  return new ApiError(
    422,
    "invalid_request",
    detail,
    fields.map((one) => ({ ...one, type: "invalid" })),
    null,
  );
}

function CustomerForm({ error, onSubmit = () => {} }: { error?: unknown; onSubmit?: () => void }) {
  return (
    <Form error={error} onSubmit={onSubmit}>
      <Field label="Code" name="code" required>
        <TextInput name="code" defaultValue="C001" />
      </Field>
      <Field label="Name" name="name" hint="As it appears on the shop front" required>
        <TextInput name="name" defaultValue="Mama Njeri Shop" />
      </Field>
      <Field label="Phone" name="phone">
        <TextInput name="phone" />
      </Field>
      <FormActions>
        <button type="submit">Save</button>
      </FormActions>
    </Form>
  );
}

describe("a form shows what the API said, where it belongs", () => {
  it("puts each message beside the field of that name and takes the keyboard to the first one", () => {
    const error = refused([
      { field: "name", message: "This cannot be empty." },
      { field: "phone", message: "This is not in the expected format." },
    ]);
    render(<CustomerForm error={error} />);

    const name = screen.getByLabelText("Name");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("As it appears on the shop front This cannot be empty.");
    expect(screen.getByLabelText(/^Phone/)).toHaveAccessibleDescription(
      "This is not in the expected format.",
    );
    expect(screen.getByLabelText("Code")).not.toHaveAttribute("aria-invalid");
    expect(name).toHaveFocus();
    // Every message has a field to sit beside, so nothing is repeated at the top.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says at the top what is not about any field on the screen, so no message is lost", () => {
    const error = refused([
      { field: "name", message: "This cannot be empty." },
      { field: "lines.0.quantity", message: "Must be more than 0." },
      { field: "occurred_at", message: "Enter a valid date or time." },
    ]);
    render(<CustomerForm error={error} />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Line 1 quantity: Must be more than 0.");
    expect(alert).toHaveTextContent("Occurred at: Enter a valid date or time.");
    expect(alert).not.toHaveTextContent("This cannot be empty.");
  });

  it("shows a refusal that names no field in the API's own words", () => {
    render(
      <CustomerForm
        error={new ApiError(409, "conflict", "This conflicts with an existing record.", [], null)}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This conflicts with an existing record.");
  });

  it("shows a plain sentence for a failure that did not come from the API", () => {
    render(<CustomerForm error={new Error("boom")} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/Something went wrong/);
  });

  it("takes a message away once its field is edited, and leaves the others", async () => {
    const error = refused([
      { field: "name", message: "This cannot be empty." },
      { field: "phone", message: "This is not in the expected format." },
    ]);
    render(<CustomerForm error={error} />);

    await userEvent.type(screen.getByLabelText("Name"), "x");

    expect(screen.queryByText("This cannot be empty.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByText("This is not in the expected format.")).toBeInTheDocument();
  });

  it("shows the messages of a new refusal even for a field edited after the last one", async () => {
    const first = refused([{ field: "name", message: "This cannot be empty." }]);
    const { rerender } = render(<CustomerForm error={first} />);
    await userEvent.type(screen.getByLabelText("Name"), "x");
    expect(screen.queryByText("This cannot be empty.")).not.toBeInTheDocument();

    rerender(<CustomerForm error={refused([{ field: "name", message: "Use at most 120 characters." }])} />);
    expect(screen.getByText("Use at most 120 characters.")).toBeInTheDocument();
  });

  it("never lets a submit reload the page, and hands the event to the page", () => {
    const onSubmit = vi.fn();
    render(<CustomerForm onSubmit={onSubmit} />);
    const form = screen.getByRole("button", { name: "Save" }).closest("form");
    if (!form) throw new Error("no form");
    const event = new Event("submit", { bubbles: true, cancelable: true });
    fireEvent(form, event);
    expect(event.defaultPrevented).toBe(true);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("a field", () => {
  it("marks the fields that may be left empty, inside a form only", () => {
    render(<CustomerForm />);
    expect(screen.getByText("Phone").closest("label")).toHaveTextContent("Phone optional");
    expect(screen.getByText("Name").closest("label")).toHaveTextContent(/^Name$/);
    expect(screen.getByLabelText("Name")).toBeRequired();
  });

  it("is only a label over a control when it is a filter", () => {
    render(
      <Field label="Status">
        <Select defaultValue="">
          <option value="">All statuses</option>
        </Select>
      </Field>,
    );
    expect(screen.getByLabelText("Status")).toBeInTheDocument();
    expect(screen.queryByText("optional")).not.toBeInTheDocument();
  });

  it("can stand for several of the API's values", () => {
    const error = refused([{ field: "longitude", message: "Give both latitude and longitude, or neither." }]);
    render(
      <Form error={error} onSubmit={() => {}}>
        <Field label="Position" name={["latitude", "longitude"]}>
          <TextInput />
        </Field>
      </Form>,
    );
    expect(screen.getByLabelText(/Position/)).toHaveAccessibleDescription(
      "Give both latitude and longitude, or neither.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
