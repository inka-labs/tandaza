// Recording a payment: money collected from a customer, set against the invoices it pays. The page
// may copy an invoice's outstanding amount into a field, but it never adds, subtracts or compares
// amounts: what does not add up is the server's to say, and it says it beside the field.

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useSearchParams } from "react-router";
import { useListBalances, useListOpenInvoices } from "@/api/generated/endpoints/balances/balances";
import { useReadCustomer } from "@/api/generated/endpoints/customers/customers";
import { useCreatePayment } from "@/api/generated/endpoints/payments/payments";
import type { OpenInvoiceRead, PaymentMethod } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { isId, momentFromInput, orNull, standingName, useCan, useCompany } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  DateInput,
  DateTimeInput,
  DecimalInput,
  Empty,
  Field,
  Form,
  FormActions,
  FormSection,
  LinkButton,
  Money,
  NoAccessPage,
  Notice,
  notify,
  Page,
  Panel,
  Picker,
  type PickerOption,
  Select,
  Serial,
  SerialLink,
  Skeleton,
  Textarea,
  TextInput,
  When,
} from "@/ui";
import { findCustomers, METHODS, referenceHint, referenceLabel } from "./words";

// What the form holds. Every value is text, as it is in the fields; money is never a number here.
interface Values {
  amount: string;
  method: PaymentMethod;
  reference: string;
  maturity_date: string;
  received_at: string;
  note: string;
}

const EMPTY: Values = {
  amount: "",
  method: "cash",
  reference: "",
  maturity_date: "",
  received_at: "",
  note: "",
};

// The most unpaid invoices the page asks for; the sentence under the table says when there are more.
const INVOICE_LIMIT = 100;

export function PaymentFormPage() {
  const can = useCan();
  const { currencyLabel, timezone } = useCompany();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const allowed = can("payments.create");
  const sees = allowed && can("balances.view");

  const customerParam = isId(search.get("customer")) ? search.get("customer") : null;
  const orderParam = isId(search.get("order")) ? search.get("order") : null;

  // Made once when the form opens and sent with every try, so a save sent twice is stored once.
  const [paymentId, setPaymentId] = useState(() => crypto.randomUUID());

  // An order from the address, with no customer: the order's invoice says whose it is.
  const fromOrder = useListOpenInvoices(
    { order_id: orderParam ?? "", limit: 1 },
    { query: { enabled: sees && customerParam === null && orderParam !== null } },
  );
  const startId = customerParam ?? fromOrder.data?.items[0]?.customer_id ?? null;

  // Until the person chooses (or clears) the customer, it is the one the address names.
  const [picked, setPicked] = useState<{ choice: PickerOption | null } | null>(null);
  const customerId = picked ? (picked.choice?.id ?? null) : startId;

  const named = useReadCustomer(startId ?? "", {
    query: { enabled: allowed && can("customers.view") && startId !== null },
  });
  const balance = useListBalances(
    { customer_id: customerId ?? "", owing_only: false, limit: 1 },
    { query: { enabled: sees && customerId !== null } },
  );
  const invoices = useListOpenInvoices(
    { customer_id: customerId ?? "", limit: INVOICE_LIMIT, offset: 0 },
    { query: { enabled: sees && customerId !== null } },
  );

  // What the person typed on each invoice's row, by the invoice's order. A row they have not touched
  // holds the amount the address asked for, if it asked for this invoice.
  const [typed, setTyped] = useState<Record<string, string>>({});
  // The orders sent the last time Record payment was pressed, in the order sent: the API names a
  // refused row by its place in that list, so this is what puts its message beside the right row.
  const [sent, setSent] = useState<string[]>([]);

  const create = useCreatePayment();
  const form = useForm<Values>({ defaultValues: EMPTY });
  const method = form.watch("method");

  const presetOrder = picked ? null : orderParam;
  const preset = presetOrder ? invoices.data?.items.find((one) => one.order_id === presetOrder) : undefined;
  const filled = useRef(false);
  useEffect(() => {
    // The amount starts as the invoice's outstanding, once, unless the person has already typed one.
    if (preset && !filled.current) {
      filled.current = true;
      if (!form.formState.dirtyFields.amount) form.setValue("amount", preset.outstanding);
    }
  }, [preset, form]);

  if (!allowed) return <NoAccessPage />;

  const start: PickerOption | null =
    startId === null
      ? null
      : {
          id: startId,
          label: named.data?.name ?? balance.data?.items[0]?.name ?? "",
          ...(named.data ? { hint: named.data.code } : {}),
        };
  const customer = picked ? picked.choice : start?.label ? start : null;
  const customerName = customer?.label ?? "";
  const gettingReady =
    startId === null
      ? fromOrder.isPending && sees && orderParam !== null && customerParam === null
      : named.isPending && can("customers.view");

  if (gettingReady) {
    return (
      <Page title="Record payment" back={{ to: "/payments", label: "Payments" }} width="form">
        <Panel>
          <div className="flex flex-col gap-5" role="status" aria-label="Loading the form">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-10 w-full" />
          </div>
        </Panel>
      </Page>
    );
  }

  const openRows = invoices.data?.items ?? [];

  function amountOn(row: OpenInvoiceRead): string {
    return typed[row.order_id] ?? (row.order_id === presetOrder ? row.outstanding : "");
  }

  function save(values: Values) {
    // The rows with something typed, in the order shown: each is one allocation.
    const rows = (invoices.data?.items ?? [])
      .map((row) => ({ order_id: row.order_id, amount: amountOn(row).trim() }))
      .filter((row) => row.amount !== "");
    const reference = orNull(values.reference);
    const maturity = orNull(values.maturity_date);
    const note = orNull(values.note);
    const collected = momentFromInput(values.received_at, timezone);
    setSent(rows.map((row) => row.order_id));
    create.mutate(
      {
        data: {
          id: paymentId,
          customer_id: customerId ?? "",
          amount: values.amount.trim(),
          method: values.method,
          ...(values.method !== "cash" ? { reference } : {}),
          ...(maturity ? { maturity_date: maturity } : {}),
          allocations: rows,
          ...(note ? { note } : {}),
          ...(collected ? { received_at: collected } : {}),
        },
      },
      {
        onSuccess: (created) => {
          notify.done(`Payment ${created.number} recorded`);
          void navigate(`/payments/${created.id}`);
        },
        onError: (error) => {
          // The id belongs to another payment: take a new one, so pressing the button again can work.
          if (error instanceof ApiError && error.code === "conflict") setPaymentId(crypto.randomUUID());
        },
      },
    );
  }

  const columns: Column<OpenInvoiceRead>[] = [
    {
      id: "number",
      header: "Invoice",
      essential: true,
      cell: (row) =>
        can("orders.view_all") ? (
          <SerialLink to={`/orders/${row.order_id}`}>{row.number}</SerialLink>
        ) : (
          <Serial>{row.number}</Serial>
        ),
    },
    { id: "ordered", header: "Ordered", cell: (row) => <When value={row.ordered_at} show="date" /> },
    { id: "total", header: "Total", align: "end", cell: (row) => <Money value={row.total} /> },
    { id: "paid", header: "Paid so far", align: "end", cell: (row) => <Money value={row.paid} /> },
    {
      id: "outstanding",
      header: "Outstanding",
      align: "end",
      essential: true,
      cell: (row) => <Money value={row.outstanding} />,
    },
    {
      id: "against",
      header: "Set against",
      align: "end",
      essential: true,
      cell: (row) => {
        const place = sent.indexOf(row.order_id);
        const names =
          place < 0 ? undefined : [`allocations.${place}.amount`, `allocations.${place}.order_id`];
        return (
          <div className="ml-auto flex w-32 flex-col items-end gap-1">
            <Field
              label={`Amount to set against ${row.number}`}
              labelHidden
              {...(names ? { name: names } : {})}
            >
              <DecimalInput
                value={amountOn(row)}
                onChange={(event) => setTyped((now) => ({ ...now, [row.order_id]: event.target.value }))}
              />
            </Field>
            <Button
              size="sm"
              variant="quiet"
              aria-label={`Use outstanding for ${row.number}`}
              onClick={() => setTyped((now) => ({ ...now, [row.order_id]: row.outstanding }))}
            >
              Use outstanding
            </Button>
          </div>
        );
      },
    },
  ];

  const owed = balance.data?.items[0];

  return (
    <Page title="Record payment" back={{ to: "/payments", label: "Payments" }} width="form">
      <Form error={create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <FormSection title="Payment" columns={2}>
            <Field
              label="Customer"
              name="customer_id"
              required
              className="sm:col-span-2"
              hint={
                owed ? (
                  <>
                    {standingName(owed.standing)}. Balance in {currencyLabel}: <Money value={owed.balance} />.
                  </>
                ) : undefined
              }
            >
              <Picker
                value={customer}
                onChange={(choice) => {
                  setPicked({ choice });
                  // The rows belonged to the other customer.
                  setTyped({});
                  setSent([]);
                }}
                search={findCustomers}
                placeholder="Choose a customer"
                searchPlaceholder="Type a name or code"
              />
            </Field>
            <Field label="Amount" name="amount" required hint={`In ${currencyLabel}`}>
              <DecimalInput {...form.register("amount")} />
            </Field>
            <Field label="Method" name="method" required>
              <Select
                {...form.register("method", {
                  onChange: (event) => {
                    // A reference and a banking date belong to one way of paying.
                    form.setValue("reference", "");
                    if (event.target.value !== "cheque") form.setValue("maturity_date", "");
                  },
                })}
              >
                {METHODS.map((one) => (
                  <option key={one.value} value={one.value}>
                    {one.label}
                  </option>
                ))}
              </Select>
            </Field>
            {method !== "cash" ? (
              <Field label={referenceLabel(method)} name="reference" required hint={referenceHint(method)}>
                <TextInput {...form.register("reference")} autoComplete="off" />
              </Field>
            ) : null}
            {method === "cheque" ? (
              <Field label="Date it can be banked" name="maturity_date" hint="Only for a post-dated cheque">
                <DateInput {...form.register("maturity_date")} />
              </Field>
            ) : null}
            <Field label="When it was collected" name="received_at" hint="Left empty, it is recorded as now">
              <DateTimeInput {...form.register("received_at")} />
            </Field>
          </FormSection>
        </Panel>

        {sees && customerId !== null ? (
          <Panel title="Set against unpaid invoices" flush>
            <DataTable
              caption={`Unpaid invoices for ${customerName || "this customer"}`}
              columns={columns}
              rows={invoices.data?.items}
              rowKey={(row) => row.order_id}
              loading={invoices.isPending}
              error={invoices.error}
              onRetry={() => void invoices.refetch()}
              empty={
                <Empty title="No unpaid invoices">
                  This customer owes nothing on any invoice. The whole payment will stay on their account as
                  paid ahead.
                </Empty>
              }
            />
            {openRows.length > 0 && openRows.every((row) => amountOn(row).trim() === "") ? (
              // Said before the person presses Record payment, not found out afterwards: a payment with
              // nothing set against an invoice pays none of them, however much the customer owes.
              <Notice className="mx-4 mt-3 mb-0">
                Nothing is set against an invoice yet. As it stands the whole payment will stay on the
                customer's account as paid ahead, and every invoice above stays unpaid. Type an amount beside
                the invoices it pays.
              </Notice>
            ) : null}
            {invoices.data ? (
              <p className="border-t border-rule px-4 py-3 text-sm text-ink-2">
                Whatever you do not set against an invoice stays on the customer's account as paid ahead.
                {invoices.data.total > invoices.data.items.length
                  ? ` Showing the oldest ${invoices.data.items.length} of ${invoices.data.total} unpaid invoices.`
                  : ""}
              </p>
            ) : null}
          </Panel>
        ) : null}

        <Panel>
          <Field label="Note" name="note" hint="Shown with the payment">
            <Textarea {...form.register("note")} />
          </Field>
        </Panel>

        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Record payment
          </Button>
          {customerParam ? (
            <Button variant="quiet" onClick={() => void navigate(-1)}>
              Cancel
            </Button>
          ) : (
            <LinkButton to="/payments" variant="quiet">
              Cancel
            </LinkButton>
          )}
        </FormActions>
      </Form>
    </Page>
  );
}
