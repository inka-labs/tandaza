// The movement report: what a warehouse started a period with, what came in, what went out, and
// what it ended with. All four figures are the API's; this page adds nothing up.

import { keepPreviousData } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { useListStockMovement, useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import type { StockMovementRead } from "@/api/generated/model";
import { isDay, isId, todayIn, useCan, useCompany, useListParams } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  DateInput,
  Empty,
  Field,
  FilterBar,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  Quantity,
  SearchBox,
  Select,
} from "@/ui";

export function MovementPage() {
  const can = useCan();
  const { timezone } = useCompany();
  const today = todayIn(timezone);
  // The period starts with the month and ends today, until the person chooses another.
  const defaults = { q: "", warehouse: "", product: "", from: `${today.slice(0, 8)}01`, to: today };
  // What each filter must look like to be taken from the address. A From or To that is not a day is
  // the default, the month so far. An empty one is a date the person has cleared: it stays cleared,
  // and the report waits until both are there.
  const shapes = { warehouse: isId, product: isId, from: dayOrNone, to: dayOrNone };
  const [filters, setFilter, paging] = useListParams(defaults, { pageSize: 50, shapes });
  const [searchParams, setSearchParams] = useSearchParams();
  const allowed = can("inventory.view");

  // Put the period in the address, so it can be linked to and a reload keeps it. A date the person
  // has cleared is in the address as empty text, and is left as it is.
  useEffect(() => {
    if (!allowed) return;
    if (!searchParams.has("from") || !searchParams.has("to")) {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (!next.has("from")) next.set("from", defaults.from);
          if (!next.has("to")) next.set("to", defaults.to);
          return next;
        },
        { replace: true },
      );
    }
  }, [allowed, searchParams, setSearchParams, defaults.from, defaults.to]);

  const product = filters.product || undefined;
  const bothDates = filters.from !== "" && filters.to !== "";
  const movement = useListStockMovement(
    {
      date_from: filters.from,
      date_to: filters.to,
      warehouse_id: filters.warehouse || undefined,
      product_id: product,
      q: filters.q || undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed && bothDates, placeholderData: keepPreviousData } },
  );
  const warehouses = useListWarehouses({ limit: 200 }, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const filtered = filters.warehouse !== "" || filters.q !== "" || filters.product !== "";
  // The address carries only the product's id; its name is on the first row the API sends back.
  const chosenProduct = product ? (movement.data?.items[0]?.product_name ?? "selected product") : null;

  const columns: Column<StockMovementRead>[] = [
    {
      id: "warehouse",
      header: "Warehouse",
      under: "product",
      cell: (row) => row.warehouse_name,
    },
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (row) => (
        <span className="flex flex-col leading-tight">
          <span className="font-medium">{row.product_name}</span>
          <span className="num text-sm text-ink-2">{row.sku}</span>
        </span>
      ),
    },
    {
      id: "opening",
      header: "Opening",
      align: "end",
      cell: (row) => <Quantity value={row.opening} unit={row.base_unit} />,
    },
    {
      id: "received",
      header: "Received",
      align: "end",
      cell: (row) => <Quantity value={row.received} unit={row.base_unit} />,
    },
    {
      id: "issued",
      header: "Issued",
      align: "end",
      cell: (row) => <Quantity value={row.issued} unit={row.base_unit} />,
    },
    {
      id: "closing",
      header: "Closing",
      align: "end",
      essential: true,
      cell: (row) => <Quantity value={row.closing} unit={row.base_unit} />,
    },
  ];

  return (
    <Page title="Stock movement" meta="Counted in each product's smallest pack">
      <FilterBar
        active={(filters.warehouse !== "" ? 1 : 0) + (filters.product !== "" ? 1 : 0)}
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search stock movement"
            placeholder="Product name or code"
          />
        }
      >
        <Field label="From">
          <DateInput
            value={filters.from}
            onChange={(event) => setFilter("from", event.target.value)}
            required
          />
        </Field>
        <Field label="To">
          <DateInput value={filters.to} onChange={(event) => setFilter("to", event.target.value)} required />
        </Field>
        <Field label="Warehouse">
          <Select value={filters.warehouse} onChange={(event) => setFilter("warehouse", event.target.value)}>
            <option value="">All warehouses</option>
            {warehouses.data?.items.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Select>
        </Field>
        {chosenProduct ? (
          <Button size="sm" onClick={() => setFilter("product", "")}>
            Product: {chosenProduct} (remove)
          </Button>
        ) : null}
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter({ q: "", warehouse: "", product: "" })}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      {bothDates ? (
        <Panel flush>
          <DataTable
            caption={`Stock movement from ${filters.from} to ${filters.to}`}
            columns={columns}
            rows={movement.data?.items}
            rowKey={(row) => `${row.warehouse_id}:${row.product_id}`}
            loading={movement.isFetching && (movement.isPending || movement.isPlaceholderData)}
            error={movement.error}
            onRetry={() => void movement.refetch()}
            empty={
              <Empty title="No stock movement">
                Nothing was counted in this period. Try a longer period or another warehouse.
              </Empty>
            }
          />
          <Pager
            page={paging.page}
            pageSize={paging.limit}
            total={movement.data?.total}
            onPage={paging.setPage}
            noun="rows"
          />
        </Panel>
      ) : (
        <p className="text-ink-2">Choose both dates to see the movement.</p>
      )}
    </Page>
  );
}

/** A day, or nothing: the shape of a date field that may be cleared. */
function dayOrNone(text: string) {
  return text === "" || isDay(text);
}
