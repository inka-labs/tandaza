// Confirmed orders that are not fully paid, oldest first, so they can be chased. Every figure,
// including what is outstanding on each, is the API's.

import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { useListOpenInvoices } from "@/api/generated/endpoints/balances/balances";
import { listCustomers, useReadCustomer } from "@/api/generated/endpoints/customers/customers";
import { useListRoutes } from "@/api/generated/endpoints/geography/geography";
import type { OpenInvoiceRead } from "@/api/generated/model";
import { isId, oneOf, useCan, useCompany, useListParams } from "@/lib";
import {
  Button,
  Checkbox,
  type Column,
  DataTable,
  Empty,
  Field,
  FilterBar,
  Money,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  Picker,
  type PickerOption,
  SearchBox,
  Select,
  Serial,
  SerialLink,
  TextLink,
  Totals,
  When,
} from "@/ui";

const FILTERS = { q: "", route: "", customer: "", overdue: "" };

// What each filter must look like to be taken from the address; one that does not fit is not set.
const SHAPES = { route: isId, customer: isId, overdue: oneOf(["1"]) };

export function InvoicesPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const allowed = can("balances.view");
  const customerId = filters.customer || undefined;
  const mayFindCustomers = can("customers.view");

  const invoices = useListOpenInvoices(
    {
      q: filters.q || undefined,
      route_id: filters.route || undefined,
      customer_id: customerId,
      overdue_only: filters.overdue === "1" ? true : undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  // The picker shows the chosen customer by name. Only a role that may see customers can read it.
  const chosen = useReadCustomer(customerId ?? "", {
    query: { enabled: allowed && mayFindCustomers && !!customerId },
  });
  // The customer the address names, shown by name; one just chosen is already known, so the picker
  // does not fall back to its placeholder while the name is read.
  const [picked, setPicked] = useState<PickerOption | null>(null);
  const shown: PickerOption | null =
    picked && picked.id === customerId
      ? picked
      : chosen.data && chosen.data.id === customerId
        ? { id: chosen.data.id, label: chosen.data.name, hint: chosen.data.code }
        : null;
  const routes = useListRoutes({ limit: 200 }, { query: { enabled: allowed && can("geography.view") } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  const columns: Column<OpenInvoiceRead>[] = [
    {
      id: "number",
      header: "Invoice",
      essential: true,
      cell: (invoice) =>
        // Without the right to see every order, the order's page answers 404 for another rep's.
        can("orders.view_all") ? (
          <SerialLink to={`/orders/${invoice.order_id}`}>{invoice.number}</SerialLink>
        ) : (
          <Serial>{invoice.number}</Serial>
        ),
    },
    {
      id: "customer",
      header: "Customer",
      under: "number",
      fill: true,
      cell: (invoice) => (
        <TextLink to={`/balances/customers/${invoice.customer_id}`}>{invoice.customer_name}</TextLink>
      ),
    },
    { id: "date", header: "Date", cell: (invoice) => <When value={invoice.ordered_at} show="date" /> },
    {
      id: "total",
      header: `Total (${currencyLabel})`,
      align: "end",
      cell: (invoice) => <Money value={invoice.total} />,
    },
    {
      id: "paid",
      header: `Paid (${currencyLabel})`,
      align: "end",
      cell: (invoice) => <Money value={invoice.paid} />,
    },
    {
      id: "outstanding",
      header: `Outstanding (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (invoice) => <Money value={invoice.outstanding} />,
    },
    {
      id: "late",
      header: "Overdue",
      under: "outstanding",
      // In words, not a stamp: a stamp is only for an order's or a payment's status.
      cell: (invoice) =>
        invoice.overdue ? (
          <span className="font-semibold text-ink-red">Over {invoices.data?.overdue_after_days} days</span>
        ) : null,
    },
  ];

  const totals = invoices.data?.totals;

  return (
    <Page title="Unpaid invoices" meta={`Amounts in ${currencyLabel}`}>
      <FilterBar
        active={
          Object.entries(filters).filter(
            ([name, value]) => name !== "q" && value !== FILTERS[name as keyof typeof FILTERS],
          ).length
        }
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search invoices"
            placeholder="Number, name or code"
          />
        }
      >
        {mayFindCustomers ? (
          <Field label="Customer">
            <Picker
              value={shown}
              onChange={(option) => {
                setPicked(option);
                setFilter("customer", option?.id ?? "");
              }}
              placeholder="Choose a customer"
              searchPlaceholder="Type a name or code"
              search={async (query) => {
                const found = await listCustomers({ q: query || undefined, limit: 20 });
                return found.items.map((customer) => ({
                  id: customer.id,
                  label: customer.name,
                  hint: customer.code,
                }));
              }}
            />
          </Field>
        ) : null}
        {routes.data ? (
          <Field label="Route">
            <Select value={filters.route} onChange={(event) => setFilter("route", event.target.value)}>
              <option value="">All routes</option>
              {routes.data.items.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Checkbox
          className="h-10 items-center"
          label="Overdue only"
          checked={filters.overdue === "1"}
          onChange={(event) => setFilter("overdue", event.target.checked ? "1" : "")}
        />
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter(FILTERS)}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        {totals ? (
          <Totals
            items={[
              { label: `Outstanding (${currencyLabel})`, value: <Money value={totals.outstanding} /> },
              { label: "Invoices", value: <span className="num">{totals.invoices}</span> },
            ]}
          />
        ) : null}
        <DataTable
          caption="Unpaid invoices"
          columns={columns}
          rows={invoices.data?.items}
          rowKey={(invoice) => invoice.order_id}
          loading={invoices.isFetching && (invoices.isPending || invoices.isPlaceholderData)}
          error={invoices.error}
          onRetry={() => void invoices.refetch()}
          empty={
            customerId && !filters.q && !filters.route && !filters.overdue ? (
              <Empty
                title="Nothing unpaid for this customer"
                action={
                  <Button size="sm" onClick={() => setFilter("customer", "")}>
                    Show all customers
                  </Button>
                }
              >
                Every confirmed order for them is paid.
              </Empty>
            ) : filtered ? (
              <Empty
                title="No invoices match"
                action={
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                }
              >
                Try a different number or name, or clear the filters.
              </Empty>
            ) : (
              <Empty title="No unpaid invoices">
                Confirmed orders that are not fully paid appear here, oldest first.
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={invoices.data?.total}
          onPage={paging.setPage}
          noun="invoices"
        />
      </Panel>
    </Page>
  );
}
