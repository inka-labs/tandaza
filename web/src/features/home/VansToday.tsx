// Each van's day: who is on it, what it has sold, and how much of its load is left. A van with
// products running low is tinted yellow, the stores' colour, because the stores are who must act.

import { Link } from "react-router";
import type { VanToday } from "@/api/generated/model";
import { useCan, useCompany } from "@/lib";
import { type Column, DataTable, Empty, Money, Panel, Stamp, When } from "@/ui";

function StockLeft({ van }: { van: VanToday }) {
  if (van.loading_since) {
    return (
      <span className="text-ink-2">
        Loading since <When value={van.loading_since} show="time" />
      </span>
    );
  }
  if (van.stock_left_percent === null) return <span className="text-ink-2">Not loaded</span>;
  return (
    <>
      {/* Running low is stamped in red, on a row already tinted the stores' yellow: the two together
          are how the book says "the stores must act". The stamp sits beside the figure so the column
          stays narrow and the rep's name beside it is written whole. */}
      <span className="flex items-center justify-end gap-2">
        {van.low_products > 0 ? <Stamp tone="low">Low</Stamp> : null}
        <span className={van.low_products > 0 ? "num font-bold" : "num"}>{van.stock_left_percent}%</span>
      </span>
      {van.low_products > 0 ? (
        <span className="mt-0.5 block text-sm">
          on {van.low_products} {van.low_products === 1 ? "product" : "products"}
        </span>
      ) : null}
    </>
  );
}

interface VansTodayProps {
  vans: VanToday[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  isToday: boolean;
}

export function VansToday({ vans, loading, error, onRetry, isToday }: VansTodayProps) {
  const { currencyLabel } = useCompany();
  const can = useCan();

  const columns: Column<VanToday>[] = [
    {
      id: "van",
      header: "Van",
      essential: true,
      cell: (van) =>
        can("inventory.view") ? (
          <Link
            to={`/inventory/balances?warehouse=${van.warehouse.id}`}
            className="font-semibold whitespace-nowrap text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
          >
            {van.warehouse.name}
          </Link>
        ) : (
          <span className="font-semibold whitespace-nowrap">{van.warehouse.name}</span>
        ),
    },
    {
      id: "rep",
      header: "Rep and routes",
      fill: true,
      wide: true,
      cell: (van) => (
        <>
          <span className="block">{van.rep?.full_name ?? "No rep"}</span>
          {van.routes.length > 0 ? (
            <span className="block text-sm text-ink-2">{van.routes.join(", ")}</span>
          ) : null}
        </>
      ),
    },
    // What a van took is left out by the API for a role that may not see sales (the storekeeper, who
    // is here for the stock), and so is the column.
    ...(can("orders.view")
      ? [
          {
            id: "sold",
            header: `Sold (${currencyLabel})`,
            align: "end",
            essential: true,
            cell: (van) =>
              van.sold !== null && van.orders ? (
                <Money value={van.sold} />
              ) : (
                <span className="text-ink-2">{isToday ? "No sales yet" : "No sales"}</span>
              ),
          } satisfies Column<VanToday>,
        ]
      : []),
    {
      id: "left",
      header: "Stock left",
      align: "end",
      essential: true,
      cell: (van) => <StockLeft van={van} />,
    },
  ];

  return (
    <Panel
      title={isToday ? "Vans out today" : "Vans that day"}
      actions={
        can("inventory.view") ? (
          <Link
            to="/inventory/balances"
            className="font-semibold text-carbon underline-offset-4 hover:underline"
          >
            Stock on hand
          </Link>
        ) : null
      }
      flush
    >
      <DataTable
        caption={
          can("orders.view")
            ? "Vans, with what each has sold and the stock it has left"
            : "Vans, with the stock each has left"
        }
        columns={columns}
        rows={vans}
        rowKey={(van) => van.warehouse.id}
        loading={loading}
        error={error}
        onRetry={onRetry}
        tint={(van) => (van.low_products > 0 ? "stores" : undefined)}
        empty={<Empty title="No vans">A van is a warehouse a rep sells from. Add one under Inventory.</Empty>}
      />
    </Panel>
  );
}
