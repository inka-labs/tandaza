// Confirmed orders that are not fully paid, oldest first, so they can be chased. Every figure,
// including what is outstanding on each, is the API's.

import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { useListOpenInvoices } from "@/api/generated/endpoints/balances/balances";
import { listCustomers, useReadCustomer } from "@/api/generated/endpoints/customers/customers";
import { useListRoutes } from "@/api/generated/endpoints/geography/geography";
import type { OpenInvoiceRead } from "@/api/generated/model";
import { isId, useCan, useCompany, useListParams } from "@/lib";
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
  SearchBox,
  Select,
  Serial,
  When,
} from "@/ui";
import { Totals } from "./Totals";
import { NAME_LINK, SERIAL_LINK } from "./words";

const FILTERS = { q: "", route: "", customer: "", overdue: "" };

export function InvoicesPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [filters, setFilter, paging] = useListParams(FILTERS);
  const allowed = can("balances.view");
  const customerId = isId(filters.customer) ? filters.customer : undefined;
  const mayFindCustomers = can("customers.view");

  const invoices = useListOpenInvoices(
    {
      q: filters.q || undefined,
      route_id: isId(filters.route) ? filters.route : undefined,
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
          <Link to={`/orders/${invoice.order_id}`} className={SERIAL_LINK}>
            <Serial>{invoice.number}</Serial>
          </Link>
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
        <Link
          to={`/balances/customers/${invoice.customer_id}`}
          title={invoice.customer_name}
          className={NAME_LINK}
        >
          {invoice.customer_name}
        </Link>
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
      header: "Late",
      under: "outstanding",
      // In words, not a stamp: a stamp is only for an order's or a payment's status.
      cell: (invoice) =>
        invoice.overdue ? <span className="font-semibold text-ink-red">Over 30 days</span> : null,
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
              value={customerId ? { id: customerId, label: chosen.data?.name ?? "One customer" } : null}
              onChange={(option) => setFilter("customer", option?.id ?? "")}
              placeholder="Type a name or code"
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
