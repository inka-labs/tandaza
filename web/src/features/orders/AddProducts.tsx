// The panel under a sale's lines where what can be sold is found: every priced pack of every product
// on sale, with what the van or warehouse holds. The server searches and pages it.

import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { useListSellable } from "@/api/generated/endpoints/orders/orders";
import type { SellableItem } from "@/api/generated/model";
import { useCompany } from "@/lib";
import {
  Button,
  Checkbox,
  type Column,
  DataTable,
  Empty,
  Money,
  Pager,
  Panel,
  Quantity,
  SearchBox,
} from "@/ui";

const PAGE = 20;

interface Props {
  /** Both are needed before anything can be asked. */
  customerId: string | undefined;
  warehouseId: string | undefined;
  /** The packs already on the sale, by pack id. */
  added: ReadonlySet<string>;
  onAdd: (item: SellableItem) => void;
  /** An "Added" pack is clicked: go to its quantity. */
  onFind: (item: SellableItem) => void;
  onClose: () => void;
}

export function AddProducts({ customerId, warehouseId, added, onAdd, onFind, onClose }: Props) {
  const { currencyLabel } = useCompany();
  const [q, setQ] = useState("");
  const [inStock, setInStock] = useState(false);
  const [page, setPage] = useState(1);
  const ready = Boolean(customerId && warehouseId);

  const items = useListSellable(
    {
      customer_id: customerId ?? "",
      warehouse_id: warehouseId ?? "",
      q: q || undefined,
      in_stock_only: inStock || undefined,
      limit: PAGE,
      offset: (page - 1) * PAGE,
    },
    { query: { enabled: ready, placeholderData: keepPreviousData } },
  );

  const columns: Column<SellableItem>[] = [
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (item) => (
        <span title={item.product_name} className="whitespace-normal md:whitespace-nowrap">
          {item.product_name}
        </span>
      ),
    },
    { id: "sku", header: "Code", cell: (item) => <span className="num">{item.sku}</span> },
    { id: "pack", header: "Pack", under: "product", cell: (item) => item.unit_name },
    {
      id: "price",
      header: `Price (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (item) => <Money value={item.price} />,
    },
    {
      id: "onhand",
      header: "On hand",
      align: "end",
      cell: (item) => <Quantity value={item.on_hand} unit={item.base_unit} />,
    },
    {
      id: "packs",
      header: "Packs available",
      align: "end",
      cell: (item) => <span className="num">{item.packs_available}</span>,
    },
    {
      id: "add",
      header: <span className="sr-only">Add</span>,
      align: "end",
      essential: true,
      cell: (item) =>
        added.has(item.product_unit_id) ? (
          <Button size="sm" variant="quiet" onClick={() => onFind(item)}>
            Added
          </Button>
        ) : (
          <Button
            size="sm"
            aria-label={`Add ${item.product_name}, ${item.unit_name}`}
            onClick={() => onAdd(item)}
          >
            Add
          </Button>
        ),
    },
  ];

  return (
    <Panel
      title="Add products"
      actions={
        <Button size="sm" variant="quiet" onClick={onClose}>
          Done
        </Button>
      }
      flush
    >
      {ready ? (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-rule px-4 py-3">
            <SearchBox
              value={q}
              onChange={(next) => {
                setQ(next);
                setPage(1);
              }}
              label="Search products"
              placeholder="Name or code"
            />
            <Checkbox
              label="Only what is in stock"
              hint="Prices exclude tax."
              checked={inStock}
              onChange={(event) => {
                setInStock(event.target.checked);
                setPage(1);
              }}
            />
          </div>
          <DataTable
            caption="What can be sold"
            columns={columns}
            rows={items.data?.items}
            rowKey={(item) => item.product_unit_id}
            loading={items.isFetching && (items.isPending || items.isPlaceholderData)}
            error={items.error}
            onRetry={() => void items.refetch()}
            empty={
              <Empty title="Nothing to sell here">
                No product matches. Change the search or untick Only what is in stock.
              </Empty>
            }
          />
          <Pager page={page} pageSize={PAGE} total={items.data?.total} onPage={setPage} noun="packs" />
        </>
      ) : (
        <p className="px-4 py-6 text-ink-2">
          Choose a customer and a van or warehouse to see what can be sold.
        </p>
      )}
    </Panel>
  );
}
