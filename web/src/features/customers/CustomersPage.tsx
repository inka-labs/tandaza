// The list of customers. The shape every list in the app follows: filters and page number in the
// address, rows paged by the server, and every state (loading, nothing, nothing that matches, failed)
// given something to say.

import { keepPreviousData } from "@tanstack/react-query";
import { useListCustomerCategories, useListCustomers } from "@/api/generated/endpoints/customers/customers";
import { useListRoutes } from "@/api/generated/endpoints/geography/geography";
import type { Channel, CustomerRead } from "@/api/generated/model";
import { isId, oneOf, useCan, useCompany, useListParams } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Empty,
  Field,
  FilterBar,
  InUse,
  LinkButton,
  Money,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  SearchBox,
  Select,
  TextLink,
} from "@/ui";
import { CHANNELS, channelName } from "./words";

// Every filter the list has, with what it holds when nothing is chosen. A filter at this value is
// left out of the address. The names are the ones other pages link with: /customers?q=baraka.
const FILTERS = { q: "", route: "", category: "", channel: "", state: "active" };

/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

// What each filter must look like to be taken from the address. A link that was mistyped or cut off
// then filters by nothing, and the filter shows as not set, instead of the API refusing a value
// nobody typed.
const SHAPES = {
  route: isId,
  category: isId,
  channel: oneOf(CHANNELS.map((one) => one.value)),
  state: oneOf(Object.keys(IS_ACTIVE)),
};

export function CustomersPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const allowed = can("customers.view");

  const customers = useListCustomers(
    {
      q: filters.q || undefined,
      route_id: filters.route || undefined,
      category_id: filters.category || undefined,
      channel: (filters.channel || undefined) as Channel | undefined,
      is_active: IS_ACTIVE[filters.state],
      limit: paging.limit,
      offset: paging.offset,
    },
    // The rows already on screen stay, dimmed, while the next page or filter loads.
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const categories = useListCustomerCategories({ limit: 200 }, { query: { enabled: allowed } });
  // Routes belong to another area. Someone who may not see them does not get the filter.
  const routes = useListRoutes({ limit: 200 }, { query: { enabled: allowed && can("geography.view") } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  const columns: Column<CustomerRead>[] = [
    {
      id: "name",
      header: "Name",
      essential: true,
      fill: true,
      cell: (customer) => <TextLink to={`/customers/${customer.id}`}>{customer.name}</TextLink>,
    },
    {
      id: "code",
      header: "Code",
      under: "name",
      cell: (customer) => <span className="num">{customer.code}</span>,
    },
    { id: "channel", header: "Channel", cell: (customer) => channelName(customer.channel) },
    { id: "category", header: "Category", cell: (customer) => customer.category?.name ?? <None /> },
    { id: "route", header: "Route", essential: true, cell: (customer) => customer.route?.name ?? <None /> },
    {
      id: "credit",
      header: `Credit limit (${currencyLabel})`,
      align: "end",
      cell: (customer) => <Money value={customer.credit_limit} />,
    },
    { id: "state", header: "State", cell: (customer) => <InUse active={customer.is_active} /> },
  ];

  return (
    <Page
      title="Customers"
      actions={
        <>
          <LinkButton to="/customers/categories" variant="quiet">
            Categories
          </LinkButton>
          {can("customers.manage") ? (
            <LinkButton to="/customers/new" variant="primary">
              Add customer
            </LinkButton>
          ) : null}
        </>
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
            label="Search customers"
            placeholder="Name, code or phone"
          />
        }
      >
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
        <Field label="Category">
          <Select value={filters.category} onChange={(event) => setFilter("category", event.target.value)}>
            <option value="">All categories</option>
            {categories.data?.items.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Channel">
          <Select value={filters.channel} onChange={(event) => setFilter("channel", event.target.value)}>
            <option value="">All channels</option>
            {CHANNELS.map((channel) => (
              <option key={channel.value} value={channel.value}>
                {channel.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="State">
          <Select value={filters.state} onChange={(event) => setFilter("state", event.target.value)}>
            <option value="active">Active</option>
            <option value="off">Switched off</option>
            <option value="all">All</option>
          </Select>
        </Field>
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter(FILTERS)}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Customers"
          columns={columns}
          rows={customers.data?.items}
          rowKey={(customer) => customer.id}
          loading={customers.isFetching && (customers.isPending || customers.isPlaceholderData)}
          error={customers.error}
          onRetry={() => void customers.refetch()}
          empty={
            filtered ? (
              <Empty
                title="No customers match"
                action={
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                }
              >
                Try a different search or filter.
              </Empty>
            ) : (
              <Empty
                title="No customers yet"
                action={
                  can("customers.manage") ? (
                    <LinkButton to="/customers/new" variant="primary">
                      Add customer
                    </LinkButton>
                  ) : undefined
                }
              >
                The shops, kiosks and wholesalers you sell to are listed here.
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={customers.data?.total}
          onPage={paging.setPage}
          noun="customers"
        />
      </Panel>
    </Page>
  );
}

/** What a cell shows when the record has no value there. */
function None() {
  return <span className="text-ink-2">None</span>;
}
