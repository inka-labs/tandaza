// What each customer owes, largest debt first. One kind of thing, so the rows stay white.

import { keepPreviousData } from "@tanstack/react-query";
import { useListBalances } from "@/api/generated/endpoints/balances/balances";
import { useListRoutes } from "@/api/generated/endpoints/geography/geography";
import type { CustomerBalanceRead } from "@/api/generated/model";
import { isId, oneOf, standingName, useCan, useCompany, useListParams } from "@/lib";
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
  SearchBox,
  Select,
  TextLink,
  Totals,
  When,
} from "@/ui";

// `all` and `overdue` are "1" when ticked. The front page links to /balances?overdue=1.
const FILTERS = { q: "", route: "", all: "", overdue: "" };

// What each filter must look like to be taken from the address; one that does not fit is not set.
const SHAPES = { route: isId, all: oneOf(["1"]), overdue: oneOf(["1"]) };

export function BalancesPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const allowed = can("balances.view");

  const showAll = filters.all === "1";
  const overdueOnly = filters.overdue === "1";

  const balances = useListBalances(
    {
      q: filters.q || undefined,
      route_id: filters.route || undefined,
      // The API leaves out customers who owe nothing unless asked. A list of overdue customers must
      // agree with the front page's count, so it asks for everyone and lets overdue_only narrow it.
      owing_only: showAll || overdueOnly ? false : undefined,
      overdue_only: overdueOnly ? true : undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  // Routes belong to another area. Someone who may not see them does not get the filter.
  const routes = useListRoutes({ limit: 200 }, { query: { enabled: allowed && can("geography.view") } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  const columns: Column<CustomerBalanceRead>[] = [
    {
      id: "name",
      header: "Customer",
      essential: true,
      fill: true,
      cell: (row) => <TextLink to={`/balances/customers/${row.customer_id}`}>{row.name}</TextLink>,
    },
    { id: "code", header: "Code", under: "name", cell: (row) => <span className="num">{row.code}</span> },
    {
      id: "route",
      header: "Route",
      cell: (row) => row.route?.name ?? <span className="text-ink-2">None</span>,
    },
    {
      id: "oldest",
      header: "Oldest unpaid",
      cell: (row) =>
        row.oldest_unpaid_at ? (
          <When value={row.oldest_unpaid_at} show="date" />
        ) : (
          <span className="text-ink-2">None</span>
        ),
    },
    {
      id: "overdue",
      header: `Overdue (${currencyLabel})`,
      align: "end",
      cell: (row) => <Money value={row.overdue} />,
    },
    {
      id: "balance",
      header: `Balance (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (row) => <Money value={row.balance} />,
    },
    // In words, so a customer who has paid ahead is not told from one who owes by a minus sign alone.
    { id: "standing", header: "Standing", under: "balance", cell: (row) => standingName(row.standing) },
  ];

  const totals = balances.data?.totals;

  return (
    <Page title="Customer balances" meta={`Amounts in ${currencyLabel}`}>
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
            placeholder="Name or code"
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
        <Checkbox
          className="h-10 items-center"
          label="Overdue only"
          checked={overdueOnly}
          onChange={(event) => setFilter("overdue", event.target.checked ? "1" : "")}
        />
        <Checkbox
          className="h-10 items-center"
          label="Include customers who owe nothing or have paid ahead"
          checked={showAll}
          onChange={(event) => setFilter("all", event.target.checked ? "1" : "")}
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
              { label: `Balance (${currencyLabel})`, value: <Money value={totals.balance} /> },
              { label: `Overdue (${currencyLabel})`, value: <Money value={totals.overdue} /> },
              { label: "Customers", value: <span className="num">{totals.customers}</span> },
            ]}
          />
        ) : null}
        <DataTable
          caption="Customer balances"
          columns={columns}
          rows={balances.data?.items}
          rowKey={(row) => row.customer_id}
          loading={balances.isFetching && (balances.isPending || balances.isPlaceholderData)}
          error={balances.error}
          onRetry={() => void balances.refetch()}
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
                Try a different name or code, or clear the filters.
              </Empty>
            ) : (
              <Empty title="Nobody owes anything">Customers who owe money appear here, largest first.</Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={balances.data?.total}
          onPage={paging.setPage}
          noun="customers"
        />
      </Panel>
    </Page>
  );
}
