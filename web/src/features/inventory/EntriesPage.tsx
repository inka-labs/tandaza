// The stock statement: every movement of stock, newest first. Someone opens it to find out why a
// quantity is what it is. Entries are never edited; a mistake is put right with a correction.

import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { listProducts, useReadProduct } from "@/api/generated/endpoints/catalog/catalog";
import { useListStockEntries, useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import { type StockEntryRead, StockEntryType, WarehouseKind } from "@/api/generated/model";
import { isId, useCan, useListParams } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  DateInput,
  Empty,
  Field,
  FilterBar,
  LinkButton,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  Picker,
  Quantity,
  Select,
  Serial,
  When,
} from "@/ui";
import { ENTRY_TYPES, entryTypeName } from "./words";

const FILTERS = { warehouse: "", product: "", type: "", from: "", to: "", document: "" };

export function EntriesPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, 50);
  const allowed = can("inventory.view");
  const warehouse = isId(filters.warehouse) ? filters.warehouse : undefined;
  const product = isId(filters.product) ? filters.product : undefined;
  const seeProducts = can("catalog.view");

  const entries = useListStockEntries(
    {
      warehouse_id: warehouse,
      product_id: product,
      // A type the address should not hold is not sent, so the list is not refused for a link's typo.
      entry_type: ENTRY_TYPES.some((one) => one.value === filters.type)
        ? (filters.type as StockEntryType)
        : undefined,
      reference_id: isId(filters.document) ? filters.document : undefined,
      date_from: filters.from || undefined,
      date_to: filters.to || undefined,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const warehouses = useListWarehouses({ limit: 200 }, { query: { enabled: allowed } });
  // The name of the product chosen, for the picker, when the address carries only its id.
  const chosen = useReadProduct(product ?? "", { query: { enabled: allowed && seeProducts && !!product } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );
  const manage = can("inventory.manage");
  const seeOrders = can("orders.view_all");

  async function findProducts(q: string) {
    const found = await listProducts({ q: q || undefined, limit: 20 });
    return found.items.map((one) => ({ id: one.id, label: one.name, hint: one.sku }));
  }

  const columns: Column<StockEntryRead>[] = [
    { id: "when", header: "When", under: "product", cell: (row) => <When value={row.occurred_at} /> },
    {
      id: "warehouse",
      header: "Warehouse",
      under: "product",
      cell: (row) => (
        <span title={row.warehouse.name}>
          {row.warehouse.name}
          {row.warehouse.kind === WarehouseKind.van && !/van/i.test(row.warehouse.name) ? (
            <span className="text-ink-2"> Van</span>
          ) : null}
        </span>
      ),
    },
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (row) => (
        <span className="flex flex-col leading-tight" title={row.product.name}>
          <span className="truncate font-medium">{row.product.name}</span>
          <span className="num truncate text-sm text-ink-2">{row.product.sku}</span>
        </span>
      ),
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "end",
      essential: true,
      cell: (row) => <Quantity value={row.quantity} unit={row.base_unit} />,
    },
    {
      id: "type",
      header: "Type",
      cell: (row) => (
        <span>
          {entryTypeName(row.entry_type)}
          {row.entry_type === StockEntryType.sale && row.reference_type === "order" && seeOrders ? (
            <>
              {" "}
              <Link to={`/orders/${row.reference_id}`} className="no-underline hover:underline">
                <Serial>{row.reference_number ?? "Order"}</Serial>
              </Link>
            </>
          ) : null}
          {row.entry_type === StockEntryType.sale && row.reference_number && !seeOrders ? (
            <>
              {" "}
              <Serial>{row.reference_number}</Serial>
            </>
          ) : null}
          {row.entry_type === StockEntryType.transfer_in || row.entry_type === StockEntryType.transfer_out ? (
            <>
              {" "}
              <Link
                to={`/inventory/entries?document=${row.reference_id}`}
                aria-label={`See both sides of this move of ${row.product.name}`}
                className="text-sm"
              >
                Both sides
              </Link>
            </>
          ) : null}
        </span>
      ),
    },
    { id: "by", header: "By", cell: (row) => row.created_by.full_name },
    {
      id: "note",
      header: "Note",
      cell: (row) =>
        row.note ? <span className="block max-w-80 break-words whitespace-normal">{row.note}</span> : null,
    },
  ];

  const here = (path: string, name: string) => `${path}${warehouse ? `?${name}=${warehouse}` : ""}`;

  return (
    <Page
      title="Stock statement"
      meta="Quantities in each product's base unit. Minus means stock went out."
      actions={
        manage ? (
          <>
            <LinkButton to={here("/inventory/transfer", "from")}>Move stock</LinkButton>
            <LinkButton to={here("/inventory/receive", "warehouse")} variant="primary">
              Receive stock
            </LinkButton>
          </>
        ) : null
      }
    >
      <FilterBar active={Object.values(filters).filter(Boolean).length}>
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
        {seeProducts ? (
          <Field label="Product">
            <Picker
              value={product ? { id: product, label: chosen.data?.name ?? "Selected product" } : null}
              onChange={(option) => setFilter("product", option?.id ?? "")}
              search={findProducts}
              placeholder="Type a name or code"
              searchPlaceholder="Type a name or code"
            />
          </Field>
        ) : null}
        <Field label="Type">
          <Select value={filters.type} onChange={(event) => setFilter("type", event.target.value)}>
            <option value="">All types</option>
            {ENTRY_TYPES.map((one) => (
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
        {filters.document ? (
          <Button size="sm" onClick={() => setFilter("document", "")}>
            One document only (show all)
          </Button>
        ) : null}
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter({ ...FILTERS })}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Stock statement"
          columns={columns}
          rows={entries.data?.items}
          rowKey={(row) => row.id}
          loading={entries.isFetching && (entries.isPending || entries.isPlaceholderData)}
          error={entries.error}
          onRetry={() => void entries.refetch()}
          empty={
            filtered ? (
              <Empty title="Nothing matches">Try another warehouse, product or dates.</Empty>
            ) : (
              <Empty title="No stock movements yet">
                Every delivery, transfer and sale is listed here, newest first.
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={entries.data?.total}
          onPage={paging.setPage}
          noun="movements"
        />
      </Panel>
    </Page>
  );
}
