// Stock on hand: what is in each store and on each van right now. A row running low is tinted in the
// stores' yellow, and says so in words as well.

import { keepPreviousData } from "@tanstack/react-query";
import { useListStockBalances, useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import type { StockBalanceRead } from "@/api/generated/model";
import { isId, useCan, useListParams } from "@/lib";
import {
  Button,
  Checkbox,
  type Column,
  DataTable,
  Empty,
  Field,
  FilterBar,
  LinkButton,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  Quantity,
  SearchBox,
  Select,
} from "@/ui";

const FILTERS = { q: "", warehouse: "", zero: "", low: "", product: "" };

export function BalancesPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, 50);
  const allowed = can("inventory.view");
  const warehouse = isId(filters.warehouse) ? filters.warehouse : undefined;
  const product = isId(filters.product) ? filters.product : undefined;

  const balances = useListStockBalances(
    {
      q: filters.q || undefined,
      warehouse_id: warehouse,
      product_id: product,
      include_zero: filters.zero === "1" ? true : undefined,
      low_only: filters.low === "1" ? true : undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const warehouses = useListWarehouses({ limit: 200 }, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );
  const manage = can("inventory.manage");

  const columns: Column<StockBalanceRead>[] = [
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
      id: "quantity",
      header: "On hand",
      align: "end",
      essential: true,
      cell: (row) => (
        <span className="flex flex-col items-end leading-tight">
          <Quantity value={row.quantity} unit={row.base_unit} />
          {row.low ? <span className="text-sm font-semibold">Running low</span> : null}
        </span>
      ),
    },
    {
      id: "packs",
      header: "In packs",
      cell: (row) =>
        row.pack_unit && row.whole_packs !== null && row.loose !== null ? (
          <span className="flex flex-col leading-tight">
            <span>
              <Quantity value={String(row.whole_packs)} unit={row.pack_unit} />
              {", "}
              <Quantity value={row.loose} unit={row.base_unit} />
            </span>
            <span className="text-sm text-ink-2">
              1 {row.pack_unit.toLowerCase()} ={" "}
              <Quantity value={row.pack_factor ?? ""} unit={row.base_unit} />
            </span>
          </span>
        ) : null,
    },
  ];

  const chosenProduct = product ? (balances.data?.items[0]?.product_name ?? "selected product") : null;
  const activeFilters = Object.entries(filters).filter(
    ([name, value]) => name !== "q" && value !== FILTERS[name as keyof typeof FILTERS],
  ).length;

  return (
    <Page
      title="Stock on hand"
      meta="Counted in each product's base unit"
      actions={
        manage ? (
          <>
            <LinkButton to={`/inventory/transfer${warehouse ? `?from=${warehouse}` : ""}`}>
              Move stock
            </LinkButton>
            <LinkButton
              to={`/inventory/receive${warehouse ? `?warehouse=${warehouse}` : ""}`}
              variant="primary"
            >
              Receive stock
            </LinkButton>
          </>
        ) : null
      }
    >
      <FilterBar
        active={activeFilters}
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search stock"
            placeholder="Product name or code"
          />
        }
      >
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
        <Checkbox
          label="Show products with none left"
          checked={filters.zero === "1"}
          onChange={(event) => setFilter("zero", event.target.checked ? "1" : "")}
          className="h-10 items-center"
        />
        <Checkbox
          label="Running low only"
          checked={filters.low === "1"}
          onChange={(event) => setFilter("low", event.target.checked ? "1" : "")}
          className="h-10 items-center"
        />
        {chosenProduct ? (
          <Button
            size="sm"
            onClick={() => setFilter("product", "")}
            aria-label={`Remove the filter Product: ${chosenProduct}`}
          >
            Product: {chosenProduct} (remove)
          </Button>
        ) : null}
        {filtered ? (
          <Button
            variant="quiet"
            onClick={() => setFilter({ q: "", warehouse: "", zero: "", low: "", product: "" })}
          >
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Stock on hand"
          columns={columns}
          rows={balances.data?.items}
          rowKey={(row) => `${row.warehouse_id}:${row.product_id}`}
          tint={(row) => (row.low ? "stores" : undefined)}
          loading={balances.isFetching && (balances.isPending || balances.isPlaceholderData)}
          error={balances.error}
          onRetry={() => void balances.refetch()}
          empty={
            filtered ? (
              <Empty title="Nothing matches">
                Try another warehouse or product, or show products with none left.
              </Empty>
            ) : (
              <Empty
                title="No stock on hand"
                action={
                  manage ? (
                    <LinkButton to="/inventory/receive" variant="primary">
                      Receive stock
                    </LinkButton>
                  ) : undefined
                }
              >
                Stock appears here once a delivery or an opening count is recorded.
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={balances.data?.total}
          onPage={paging.setPage}
          noun="rows"
        />
      </Panel>
    </Page>
  );
}
