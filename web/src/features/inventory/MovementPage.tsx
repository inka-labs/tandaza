// The movement report: what a warehouse started a period with, what came in, what went out, and
// what it ended with. All four figures are the API's; this page adds nothing up.

import { keepPreviousData } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSearchParams } from "react-router";
import { useListStockMovement, useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import type { StockMovementRead } from "@/api/generated/model";
import { isId, todayIn, useCan, useCompany, useListParams } from "@/lib";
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
  const defaults = { q: "", warehouse: "", from: `${today.slice(0, 8)}01`, to: today };
  const [filters, setFilter, paging] = useListParams(defaults, 50);
  const [searchParams, setSearchParams] = useSearchParams();
  const allowed = can("inventory.view");

  // Put the period in the address, so it can be linked to and a reload keeps it. A date the person
  // has cleared is in the address as empty text, and stays cleared.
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

  const bothDates = filters.from !== "" && filters.to !== "";
  const movement = useListStockMovement(
    {
      date_from: filters.from,
      date_to: filters.to,
      warehouse_id: isId(filters.warehouse) ? filters.warehouse : undefined,
      q: filters.q || undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed && bothDates, placeholderData: keepPreviousData } },
  );
  const warehouses = useListWarehouses({ limit: 200 }, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const filtered = filters.warehouse !== "" || filters.q !== "";

  const columns: Column<StockMovementRead>[] = [
    {
      id: "warehouse",
      header: "Warehouse",
      under: "product",
      cell: (row) => <span title={row.warehouse_name}>{row.warehouse_name}</span>,
    },
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (row) => (
        <span className="flex flex-col leading-tight" title={row.product_name}>
          <span className="truncate font-medium">{row.product_name}</span>
          <span className="num truncate text-sm text-ink-2">{row.sku}</span>
        </span>
      ),
    },
    {
      id: "opening",
      header: "Opening",
      align: "end",
      cell: (row) => <Quantity value={row.opening} />,
    },
    {
      id: "received",
      header: "Received",
      align: "end",
      cell: (row) => <Quantity value={row.received} />,
    },
    {
      id: "issued",
      header: "Issued",
      align: "end",
      cell: (row) => <Quantity value={row.issued} />,
    },
    {
      id: "closing",
      header: "Closing",
      align: "end",
      essential: true,
      cell: (row) => <Quantity value={row.closing} />,
    },
  ];

  return (
    <Page title="Stock movement" meta="Counted in each product's base unit">
      <FilterBar
        active={filters.warehouse !== "" ? 1 : 0}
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
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter({ q: "", warehouse: "" })}>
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
