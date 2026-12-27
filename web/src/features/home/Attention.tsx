// What is waiting for someone. Each line says what it is and leads to where it is dealt with. The
// API fills in only what the signed-in role can act on or needs to know.

import type { ReactNode } from "react";
import type { Attention as AttentionData, LowStock } from "@/api/generated/model";
import { stampDetail, useCan, useCompany } from "@/lib";
import { Money, Panel, Problem, Serial, Skeleton, Stamp, TextLink } from "@/ui";

interface LineProps {
  to: string;
  /** The word on the link: where it leads. */
  go: string;
  children: ReactNode;
  after?: ReactNode;
}

function Line({ to, go, children, after }: LineProps) {
  return (
    <li className="border-rule px-4 py-3 not-first:border-t">
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0">{children}</div>
        <TextLink to={to} className="shrink-0">
          {go}
        </TextLink>
      </div>
      {after}
    </li>
  );
}

/** Low products grouped by the store they are in: "Main store: A and B are running low". */
function byStore(low: LowStock[]): { id: string; name: string; products: string[] }[] {
  const stores = new Map<string, { id: string; name: string; products: string[] }>();
  for (const item of low) {
    const store = stores.get(item.warehouse.id) ?? {
      id: item.warehouse.id,
      name: item.warehouse.name,
      products: [],
    };
    store.products.push(item.product.name);
    stores.set(item.warehouse.id, store);
  }
  return [...stores.values()];
}

function listed(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

interface AttentionProps {
  /** False when an earlier day's book is open. What needs attention is always as things stand now. */
  isToday: boolean;
  attention: AttentionData | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}

export function Attention({ isToday, attention, loading, error, onRetry }: AttentionProps) {
  const { timezone } = useCompany();
  const can = useCan();

  let body: ReactNode;
  if (error && !attention) {
    body = <Problem error={error} onRetry={onRetry} />;
  } else if (loading && !attention) {
    body = (
      <div className="flex flex-col gap-4 p-4">
        <Skeleton className="w-4/5" />
        <Skeleton className="w-3/5" />
        <Skeleton className="w-2/3" />
      </div>
    );
  } else {
    const rejected = attention?.rejected_payments ?? [];
    const waiting = attention?.payments_waiting;
    const overdue = attention?.overdue;
    const stores = byStore(attention?.low_stock ?? []);
    const lines: ReactNode[] = [];

    rejected.forEach((payment, index) => {
      lines.push(
        <Line
          key={payment.id}
          to={`/payments/${payment.id}`}
          go="Review"
          after={
            // The newest rejection carries the one large stamp on the page. The rest are named in words.
            index === 0 ? (
              <Stamp
                tone="rejected"
                size="lg"
                detail={stampDetail(payment.rejected_at, payment.rejected_by?.full_name, timezone)}
                className="mt-3 ml-3"
              >
                Rejected
              </Stamp>
            ) : null
          }
        >
          <p className="font-semibold">
            Payment <Serial>{payment.number}</Serial> was rejected
          </p>
          <p>
            {payment.reason ? <>“{payment.reason}” </> : null}
            {payment.customer.name}, <Money value={payment.amount} />
          </p>
        </Line>,
      );
    });

    if (waiting && waiting.count > 0) {
      // For someone who confirms payments, these are the morning's work, so they come first; for
      // anyone else they are only something to know, after what was rejected.
      const line = (
        <Line key="waiting" to="/payments?status=pending" go="Open">
          {waiting.count} {waiting.count === 1 ? "payment is" : "payments are"} waiting for{" "}
          {can("payments.confirm") ? "you to confirm" : "accounts"}: <Money value={waiting.amount} />
        </Line>
      );
      if (can("payments.confirm")) lines.unshift(line);
      else lines.push(line);
    }
    if (overdue && overdue.count > 0) {
      lines.push(
        <Line key="overdue" to="/balances?overdue=1" go="Open">
          {overdue.count} {overdue.count === 1 ? "customer has" : "customers have"} owed for over{" "}
          {overdue.after_days} days: <Money value={overdue.amount} />
        </Line>,
      );
    }
    for (const store of stores) {
      lines.push(
        // Opens on the rows the line is about: this store's stock that is running low.
        <Line key={store.id} to={`/inventory/balances?warehouse=${store.id}&low=1`} go="Open">
          {/* Why it counts as low is the API's to decide, and the stock list's LOW stamp shows it. */}
          {store.name}: {listed(store.products)} {store.products.length === 1 ? "is" : "are"} running low
        </Line>,
      );
    }

    body =
      lines.length > 0 ? (
        <ul>{lines}</ul>
      ) : (
        <p className="px-4 py-6 text-ink-2">Nothing is waiting for you.</p>
      );
  }

  return (
    <Panel title={isToday ? "Needs attention" : "Needs attention now"} flush>
      {body}
    </Panel>
  );
}
