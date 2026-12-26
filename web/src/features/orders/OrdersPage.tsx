// The list of orders. Filters and page number live in the address; the server pages and orders the
// rows (newest first), and the totals under the filters come from the server too.

import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { listCustomers, useReadCustomer } from "@/api/generated/endpoints/customers/customers";
import { useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import { useListOrders } from "@/api/generated/endpoints/orders/orders";
import { useListPeople } from "@/api/generated/endpoints/users/users";
import type { OrderStatus, OrderSummary } from "@/api/generated/model";
import { isDay, isId, oneOf, useCan, useCompany, useListParams } from "@/lib";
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
  orderStamp,
  Page,
  Pager,
  Panel,
  Picker,
  type PickerOption,
  SearchBox,
  Select,
  SerialLink,
  Stamp,
  TextLink,
  Totals,
  When,
} from "@/ui";
import { STATUSES } from "./words";

// Every filter the list has, with what it holds when nothing is chosen. A filter at this value is
// left out of the address.
const FILTERS = { q: "", status: "", from: "", to: "", customer: "", warehouse: "", rep: "" };

// What each filter must look like to be taken from the address. One that does not is not set: it is
// not sent, not shown in its field and not counted as a filter.
const SHAPES = {
  status: oneOf(STATUSES.map((one) => one.value)),
  from: isDay,
  to: isDay,
  customer: isId,
  warehouse: isId,
  rep: isId,
};

async function findCustomers(query: string): Promise<PickerOption[]> {
  // Switched-off customers are included: an old order may belong to one.
  const found = await listCustomers({ q: query || undefined, limit: 20 });
  return found.items.map((customer) => ({ id: customer.id, label: customer.name, hint: customer.code }));
}

export function OrdersPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const allowed = can("orders.view");
  const sees = {
    customers: can("customers.view"),
    places: can("inventory.view"),
    reps: can("orders.view_all"),
  };

  const customerId = filters.customer || undefined;

  const orders = useListOrders(
    {
      q: filters.q || undefined,
      status: (filters.status || undefined) as OrderStatus | undefined,
      date_from: filters.from || undefined,
      date_to: filters.to || undefined,
      customer_id: sees.customers ? customerId : undefined,
      warehouse_id: sees.places ? filters.warehouse || undefined : undefined,
      // The API ignores this for someone who sees only their own orders, so it is not asked.
      rep_id: sees.reps ? filters.rep || undefined : undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const places = useListWarehouses({ limit: 200 }, { query: { enabled: allowed && sees.places } });
  const people = useListPeople(
    // A rep who has left still has orders on the list, so they can be chosen too.
    { can: "orders.create", include_inactive: true, limit: 200 },
    { query: { enabled: allowed && sees.reps } },
  );

  // The picker shows the customer the address names, which is fetched once; a customer just chosen
  // is already known, so the picker does not flicker back to "Choose a customer" meanwhile.
  const [picked, setPicked] = useState<PickerOption | null>(null);
  const named = useReadCustomer(customerId ?? "", {
    query: { enabled: allowed && sees.customers && !!customerId },
  });
  const shown: PickerOption | null =
    picked && picked.id === customerId
      ? picked
      : named.data && named.data.id === customerId
        ? { id: named.data.id, label: named.data.name, hint: named.data.code }
        : null;

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );
  const clear = () => {
    setPicked(null);
    setFilter(FILTERS);
  };

  const columns: Column<OrderSummary>[] = [
    {
      id: "number",
      header: "No.",
      essential: true,
      cell: (order) => <SerialLink to={`/orders/${order.id}`}>{order.number}</SerialLink>,
    },
    {
      id: "customer",
      header: "Customer",
      fill: true,
      under: "number",
      cell: (order) => (
        <span className="flex gap-2">
          {sees.customers ? (
            <TextLink to={`/customers/${order.customer.id}`}>{order.customer.name}</TextLink>
          ) : (
            <span>{order.customer.name}</span>
          )}
          <span className="num shrink-0 text-sm text-ink-2 max-md:hidden">{order.customer.code}</span>
        </span>
      ),
    },
    { id: "when", header: "When", cell: (order) => <When value={order.ordered_at} /> },
    { id: "from", header: "Sold from", cell: (order) => order.warehouse.name },
    { id: "by", header: "Sold by", cell: (order) => order.rep.full_name },
    {
      id: "total",
      header: `Total (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (order) => <Money value={order.total} />,
    },
    {
      id: "status",
      header: "Status",
      under: "total",
      cell: (order) => {
        const stamp = orderStamp(order.status);
        return <Stamp tone={stamp.tone}>{stamp.label}</Stamp>;
      },
    },
  ];

  const totals = orders.data?.totals;

  return (
    <Page
      title="Orders"
      meta={`Amounts in ${currencyLabel}`}
      actions={
        can("orders.create") ? (
          <LinkButton
            to={customerId ? `/orders/new?customer=${customerId}` : "/orders/new"}
            variant="primary"
          >
            New sale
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
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search orders"
            placeholder="Number or customer"
          />
        }
      >
        <Field label="Status">
          <Select value={filters.status} onChange={(event) => setFilter("status", event.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((one) => (
              <option key={one.value} value={one.value}>
                {one.label}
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
        {sees.customers ? (
          <Field label="Customer">
            <Picker
              value={shown}
              onChange={(option) => {
                setPicked(option);
                setFilter("customer", option?.id ?? "");
              }}
              search={findCustomers}
              placeholder="All customers"
              searchPlaceholder="Type a name or code"
            />
          </Field>
        ) : null}
        {sees.places && places.data ? (
          <Field label="Sold from">
            <Select
              value={filters.warehouse}
              onChange={(event) => setFilter("warehouse", event.target.value)}
            >
              <option value="">All vans and warehouses</option>
              {places.data.items.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {sees.reps && people.data ? (
          <Field label="Sold by">
            <Select value={filters.rep} onChange={(event) => setFilter("rep", event.target.value)}>
              <option value="">All reps</option>
              {people.data.items.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.is_active ? person.full_name : `${person.full_name} (switched off)`}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {filtered ? (
          <Button variant="quiet" onClick={clear}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        {totals ? (
          <Totals
            items={[
              {
                label: totals.orders === 1 ? "Confirmed order" : "Confirmed orders",
                value: <span className="num">{totals.orders}</span>,
              },
              { label: `Total (${currencyLabel})`, value: <Money value={totals.total} /> },
              { label: `Paid (${currencyLabel})`, value: <Money value={totals.paid} /> },
              { label: `Still to pay (${currencyLabel})`, value: <Money value={totals.outstanding} /> },
            ]}
          />
        ) : null}
        <DataTable
          caption="Orders"
          columns={columns}
          rows={orders.data?.items}
          rowKey={(order) => order.id}
          loading={orders.isFetching && (orders.isPending || orders.isPlaceholderData)}
          error={orders.error}
          onRetry={() => void orders.refetch()}
          empty={
            filtered ? (
              <Empty
                title="No orders match"
                action={
                  <Button size="sm" onClick={clear}>
                    Clear filters
                  </Button>
                }
              >
                Change or clear the filters to see more.
              </Empty>
            ) : (
              <Empty title="No orders yet">
                {can("orders.create")
                  ? "Sales made from a van appear here. Make the first one with New sale."
                  : "Sales made from a van appear here."}
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={orders.data?.total}
          onPage={paging.setPage}
          noun="orders"
        />
      </Panel>
    </Page>
  );
}
