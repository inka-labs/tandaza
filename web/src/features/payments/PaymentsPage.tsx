// The list of payments: find one, and work through what is waiting for accounts. Filters and page
// number are in the address; confirming and rejecting happen on the payment's own page.

import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useReadCustomer } from "@/api/generated/endpoints/customers/customers";
import { useListPayments } from "@/api/generated/endpoints/payments/payments";
import { useListPeople } from "@/api/generated/endpoints/users/users";
import type { PaymentMethod, PaymentRead, PaymentStatus } from "@/api/generated/model";
import { formatDay, isId, useCan, useCompany, useListParams } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  DateInput,
  Empty,
  Field,
  FilterBar,
  LinkButton,
  Money,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  Picker,
  type PickerOption,
  paymentStamp,
  SearchBox,
  Select,
  Serial,
  Stamp,
  When,
} from "@/ui";
import { countOf, findCustomers, METHODS, methodName, STATUSES } from "./words";

// Every filter the list has, with what it holds when nothing is chosen.
const FILTERS = { q: "", status: "", method: "", from: "", to: "", customer: "", by: "" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function PaymentsPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const location = useLocation();
  const [filters, setFilter, paging] = useListParams(FILTERS);
  const allowed = can("payments.view");
  // Without view-all every row is the person's own: no waiting count, no one to filter by.
  const everyone = allowed && can("payments.view_all");
  const canFindCustomers = allowed && can("customers.view");

  const customerId = isId(filters.customer) ? filters.customer : undefined;
  const [picked, setPicked] = useState<PickerOption | null>(null);
  const chosen = useReadCustomer(customerId ?? "", {
    query: { enabled: canFindCustomers && customerId !== undefined },
  });

  const payments = useListPayments(
    {
      q: filters.q || undefined,
      // A value the address should not hold is not sent; the list then shows everything.
      status: STATUSES.some((one) => one.value === filters.status)
        ? (filters.status as PaymentStatus)
        : undefined,
      method: METHODS.some((one) => one.value === filters.method)
        ? (filters.method as PaymentMethod)
        : undefined,
      date_from: DAY.test(filters.from) ? filters.from : undefined,
      date_to: DAY.test(filters.to) ? filters.to : undefined,
      customer_id: customerId,
      received_by_id: everyone && isId(filters.by) ? filters.by : undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  // How many are waiting, whatever else is filtered: a link to them, for the people who decide.
  const waiting = useListPayments({ status: "pending", limit: 1 }, { query: { enabled: everyone } });
  const people = useListPeople(
    { can: "payments.create", include_inactive: true, limit: 200 },
    { query: { enabled: everyone } },
  );

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );
  const customer: PickerOption | null =
    picked && picked.id === customerId
      ? picked
      : chosen.data && customerId
        ? { id: chosen.data.id, label: chosen.data.name, hint: chosen.data.code }
        : null;
  const waitingCount = waiting.data?.total ?? 0;
  const totals = payments.data?.totals;

  const columns: Column<PaymentRead>[] = [
    {
      id: "number",
      header: "No.",
      essential: true,
      cell: (payment) => (
        <Link
          to={`/payments/${payment.id}`}
          // So the payment's page can lead back to this list as it was left, filters and page kept.
          state={{ from: `${location.pathname}${location.search}` }}
          className="rounded-sm underline decoration-serial/35 underline-offset-4 hover:decoration-serial"
        >
          <Serial>{payment.number}</Serial>
        </Link>
      ),
    },
    {
      id: "received",
      header: "Received",
      cell: (payment) => <When value={payment.received_at} show="both" />,
    },
    {
      id: "customer",
      header: "Customer",
      under: "number",
      fill: true,
      cell: (payment) => (
        <>
          {can("customers.view") ? (
            <Link
              to={`/customers/${payment.customer_id}`}
              title={payment.customer.name}
              className="font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
            >
              {payment.customer.name}
            </Link>
          ) : (
            <span className="font-semibold" title={payment.customer.name}>
              {payment.customer.name}
            </span>
          )}
          <span className="num block truncate text-sm text-ink-2">{payment.customer.code}</span>
        </>
      ),
    },
    {
      id: "method",
      header: "Method",
      cell: (payment) => (
        <>
          {methodName(payment.method)}
          {payment.method === "cheque" && payment.maturity_date ? (
            <span className="block text-sm text-ink-2">
              Can be banked from {formatDay(payment.maturity_date, "date")}
            </span>
          ) : null}
        </>
      ),
    },
    {
      id: "reference",
      header: "Reference",
      cell: (payment) =>
        payment.reference ? (
          <span className="num block max-w-40 truncate" title={payment.reference}>
            {payment.reference}
          </span>
        ) : (
          <span className="text-ink-2">{"\u2013"}</span>
        ),
    },
    {
      id: "amount",
      header: `Amount (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (payment) => <Money value={payment.amount} />,
    },
    ...(everyone
      ? [
          {
            id: "by",
            header: "Collected by",
            cell: (payment: PaymentRead) => payment.received_by.full_name,
          },
        ]
      : []),
    {
      id: "status",
      header: "Status",
      under: "amount",
      cell: (payment) => {
        const stamp = paymentStamp(payment.status);
        return <Stamp tone={stamp.tone}>{stamp.label}</Stamp>;
      },
    },
  ];

  // The customer is carried over, so a payment recorded from a filtered list starts with that customer.
  const recordTo = customerId ? `/payments/new?customer=${customerId}` : "/payments/new";

  return (
    <Page
      title="Payments"
      meta={
        <>
          Amounts in {currencyLabel}
          {waitingCount > 0 ? (
            <>
              {" \u00b7 "}
              <Link
                to="/payments?status=pending"
                className="font-semibold text-carbon underline underline-offset-4 hover:decoration-2"
              >
                {waitingCount} waiting for accounts
              </Link>
            </>
          ) : null}
        </>
      }
      actions={
        can("payments.create") ? (
          <LinkButton to={recordTo} variant="primary">
            Record payment
          </LinkButton>
        ) : null
      }
    >
      <FilterBar
        active={
          Object.entries(filters).filter(
            ([name, value]) => name !== "q" && value !== FILTERS[name as keyof typeof FILTERS],
          ).length
        }
        search={
          <SearchBox
            className="sm:w-80"
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search payments"
            placeholder="Number, M-Pesa code or customer"
          />
        }
      >
        <Field label="Status">
          <Select value={filters.status} onChange={(event) => setFilter("status", event.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((status) => (
              <option key={status.value} value={status.value}>
                {status.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Method">
          <Select value={filters.method} onChange={(event) => setFilter("method", event.target.value)}>
            <option value="">All methods</option>
            {METHODS.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From">
          <DateInput value={filters.from} onChange={(event) => setFilter("from", event.target.value)} />
        </Field>
        <Field label="To">
          <DateInput value={filters.to} onChange={(event) => setFilter("to", event.target.value)} />
        </Field>
        {canFindCustomers ? (
          <Field label="Customer">
            <Picker
              value={customer}
              onChange={(option) => {
                setPicked(option);
                setFilter("customer", option?.id ?? "");
              }}
              search={findCustomers}
              placeholder="Type a name or code"
              searchPlaceholder="Type a name or code"
            />
          </Field>
        ) : null}
        {everyone && people.data ? (
          <Field label="Collected by">
            <Select value={filters.by} onChange={(event) => setFilter("by", event.target.value)}>
              <option value="">All people</option>
              {people.data.items.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.full_name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter(FILTERS)}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      {totals && payments.data && payments.data.total > 0 ? (
        <p className="mb-3 text-ink-2">
          <Money value={totals.amount} className="font-semibold text-ink" /> {currencyLabel} in{" "}
          {countOf(totals.payments, "payment", "payments")}, not counting rejected ones
          {totals.waiting > 0 ? (
            <>
              ; <Money value={totals.waiting_amount} /> of it still waiting
            </>
          ) : null}
          .
        </p>
      ) : null}

      <Panel flush>
        <DataTable
          caption="Payments"
          columns={columns}
          rows={payments.data?.items}
          rowKey={(payment) => payment.id}
          loading={payments.isFetching && (payments.isPending || payments.isPlaceholderData)}
          error={payments.error}
          onRetry={() => void payments.refetch()}
          empty={
            filtered ? (
              <Empty
                title="No payments match"
                action={
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                }
              >
                Try a different filter or clear them.
              </Empty>
            ) : (
              <Empty title="No payments yet">
                {can("payments.create")
                  ? "Money collected from customers appears here. Record the first one with Record payment."
                  : "Money collected from customers appears here."}
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={payments.data?.total}
          onPage={paging.setPage}
          noun="payments"
        />
      </Panel>
    </Page>
  );
}
