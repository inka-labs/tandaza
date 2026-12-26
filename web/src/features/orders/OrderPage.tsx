// One order as a document: its stamp, who sold what to whom, the lines, and what has been paid.
// A draft can be confirmed or cancelled from here; both ask first, and the API's refusal is said in
// the dialog it was asked from.

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import {
  getReadOrderQueryKey,
  useCancelOrder,
  useConfirmOrder,
  useReadOrder,
} from "@/api/generated/endpoints/orders/orders";
import type { OrderLineRead, OrderRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { stampDetail, useCan, useCompany } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Dialog,
  Empty,
  Fact,
  Facts,
  LinkButton,
  Money,
  NoAccessPage,
  NotFoundPage,
  notify,
  orderStamp,
  Page,
  Panel,
  Problem,
  problemText,
  Quantity,
  Skeleton,
  Stamp,
  When,
} from "@/ui";
import { placeKind } from "./words";

const LIST = { to: "/orders", label: "Orders" };

type Asking = "confirm" | "cancel" | null;

export function OrderPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const { currencyLabel, timezone } = useCompany();
  const queryClient = useQueryClient();
  const allowed = can("orders.view");

  const read = useReadOrder(id, { query: { enabled: allowed } });
  const confirm = useConfirmOrder();
  const cancel = useCancelOrder();
  const [asking, setAsking] = useState<Asking>(null);
  // Set once the person has decided something on this page, so the stamp presses in once.
  const [justDecided, setJustDecided] = useState(
    Boolean((useLocation().state as { landed?: boolean } | null)?.landed),
  );

  if (!allowed) return <NoAccessPage />;
  if (read.error instanceof ApiError && read.error.status === 404) {
    return (
      <NotFoundPage title="Order not found" back={LIST}>
        {read.error.detail}
      </NotFoundPage>
    );
  }
  if (read.error && !read.data) {
    return (
      <Page title="Order" back={LIST}>
        <Panel>
          <Problem error={read.error} onRetry={() => void read.refetch()} />
        </Panel>
      </Page>
    );
  }
  if (!read.data) {
    return (
      <Page title="Order" back={LIST}>
        <div className="flex flex-col gap-6" role="status" aria-label="Loading the order">
          <Panel>
            <div className="flex flex-col gap-4">
              <Skeleton className="h-14 w-40" />
              <Skeleton className="w-1/2" />
              <Skeleton className="w-1/3" />
            </div>
          </Panel>
          <Panel>
            <div className="flex flex-col gap-4">
              <Skeleton />
              <Skeleton />
              <Skeleton className="w-2/3" />
            </div>
          </Panel>
        </div>
      </Page>
    );
  }

  const order = read.data;
  const stamp = orderStamp(order.status);
  const detail =
    order.status === "confirmed"
      ? stampDetail(order.confirmed_at, order.confirmed_by?.full_name, timezone)
      : order.status === "cancelled"
        ? stampDetail(order.cancelled_at, order.cancelled_by?.full_name, timezone)
        : stampDetail(order.ordered_at, order.rep.full_name, timezone);
  const isDraft = order.status === "draft";
  const decide = can("orders.create") && isDraft;

  /** The answer of a confirm or cancel is the order as it now stands: show it without waiting. */
  function decided(next: OrderRead, message: string) {
    queryClient.setQueryData(getReadOrderQueryKey(id), next);
    setAsking(null);
    setJustDecided(true);
    notify.done(message);
  }

  /** Whatever was asked, the API's answer has settled it: say why, and show the order as it is now. */
  function refused(error: unknown) {
    if (error instanceof ApiError && error.code === "wrong_status") {
      setAsking(null);
      void read.refetch();
      notify.problem(error);
    } else if (error instanceof ApiError && error.status === 404) {
      setAsking(null);
      void read.refetch();
    }
    // Any other refusal is shown in the dialog, which stays open.
  }

  const lineColumns: Column<OrderLineRead>[] = [
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (line) => (
        <span title={line.product_name} className="whitespace-normal md:whitespace-nowrap">
          {line.product_name}
        </span>
      ),
    },
    { id: "pack", header: "Pack", under: "product", cell: (line) => line.unit_name },
    {
      id: "quantity",
      header: "Quantity",
      align: "end",
      essential: true,
      cell: (line) => <Quantity value={line.quantity} />,
    },
    {
      id: "price",
      header: `Price (${currencyLabel})`,
      align: "end",
      cell: (line) => <Money value={line.unit_price} />,
    },
    {
      id: "rate",
      header: "Tax (%)",
      align: "end",
      cell: (line) => <Quantity value={line.tax_rate} />,
    },
    { id: "subtotal", header: "Subtotal", align: "end", cell: (line) => <Money value={line.subtotal} /> },
    { id: "tax", header: "Tax", align: "end", cell: (line) => <Money value={line.tax} /> },
    {
      id: "total",
      header: "Total",
      align: "end",
      essential: true,
      cell: (line) => <Money value={line.total} />,
    },
  ];

  const action = asking === "confirm" ? confirm : cancel;

  return (
    <Page
      title={order.number}
      back={LIST}
      actions={
        <>
          {decide ? (
            <Button variant="primary" onClick={() => setAsking("confirm")}>
              Confirm order
            </Button>
          ) : null}
          {decide ? (
            <Button variant="danger" onClick={() => setAsking("cancel")}>
              Cancel order
            </Button>
          ) : null}
          {order.status === "confirmed" && can("payments.create") ? (
            <LinkButton to={`/payments/new?customer=${order.customer_id}&order=${order.id}`}>
              Record payment
            </LinkButton>
          ) : null}
        </>
      }
    >
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Sale">
          <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Stamp tone={stamp.tone} size="lg" detail={detail} landing={justDecided}>
              {stamp.label}
            </Stamp>
          </div>
          <Facts columns={2}>
            <Fact label="Customer">
              {can("customers.view") ? (
                <Link
                  to={`/customers/${order.customer_id}`}
                  className="underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
                >
                  {order.customer.name}
                </Link>
              ) : (
                order.customer.name
              )}{" "}
              <span className="num text-ink-2">{order.customer.code}</span>
            </Fact>
            <Fact label="Sold from">
              {order.warehouse.name} <span className="text-ink-2">({placeKind(order.warehouse.kind)})</span>
            </Fact>
            <Fact label="Sold by">{order.rep.full_name}</Fact>
            {order.created_by.id !== order.rep.id ? (
              <Fact label="Entered by">{order.created_by.full_name}</Fact>
            ) : null}
            <Fact label="Ordered">
              <When value={order.ordered_at} />
            </Fact>
            <Fact label="Confirmed">
              {order.confirmed_at ? (
                <When value={order.confirmed_at} />
              ) : (
                <span className="text-ink-2">Not confirmed</span>
              )}
            </Fact>
            <Fact label="Price list">{order.price_list.name}</Fact>
            {order.note ? <Fact label="Note">{order.note}</Fact> : null}
          </Facts>
        </Panel>

        {order.status === "confirmed" && can("balances.view") ? (
          <Panel title="Payment">
            <Facts columns={1}>
              <Fact label={`Paid (${currencyLabel})`}>
                <Money value={order.paid} className="text-xl" />
              </Fact>
              <Fact label={`Still to pay (${currencyLabel})`}>
                {order.outstanding === null ? null : <Money value={order.outstanding} className="text-xl" />}
              </Fact>
            </Facts>
          </Panel>
        ) : null}
      </div>

      <Panel title="Lines" flush className="mt-6">
        <DataTable
          caption="Lines"
          columns={lineColumns}
          rows={order.lines}
          rowKey={(line) => line.id}
          empty={<Empty title="No lines">This order has no lines.</Empty>}
        />
        <dl className="ml-auto flex max-w-sm flex-col gap-1 border-t border-rule px-4 py-3">
          <Row label={`Subtotal (${currencyLabel})`} value={order.subtotal} />
          <Row label={`Tax (${currencyLabel})`} value={order.tax_total} />
          <Row label={`Total (${currencyLabel})`} value={order.total} strong />
        </dl>
      </Panel>

      <Dialog
        open={asking === "confirm"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Confirm ${order.number}?`}
        description={
          <>
            This takes the goods off {order.warehouse.name} and adds <Money value={order.total} /> to{" "}
            {order.customer.name}'s account. It cannot be undone from here.
          </>
        }
        footer={
          <>
            <Button
              variant="primary"
              loading={confirm.isPending}
              onClick={() => {
                confirm.reset();
                confirm.mutate(
                  { orderId: id },
                  { onSuccess: (next) => decided(next, `${order.number} confirmed`), onError: refused },
                );
              }}
            >
              Confirm order
            </Button>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              Keep as draft
            </Button>
          </>
        }
      >
        {asking === "confirm" && confirm.error ? <Refusal error={confirm.error} /> : null}
      </Dialog>

      <Dialog
        open={asking === "cancel"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Cancel ${order.number}?`}
        description="A cancelled order cannot be reopened. Make a new sale instead."
        footer={
          <>
            <Button
              variant="danger"
              loading={cancel.isPending}
              onClick={() => {
                cancel.reset();
                cancel.mutate(
                  { orderId: id },
                  { onSuccess: (next) => decided(next, `${order.number} cancelled`), onError: refused },
                );
              }}
            >
              Cancel order
            </Button>
            <Button variant="quiet" onClick={() => setAsking(null)}>
              Keep order
            </Button>
          </>
        }
      >
        {asking === "cancel" && action.error ? <Refusal error={action.error} /> : null}
      </Dialog>
    </Page>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-6">
      <dt className="text-ink-2">{label}</dt>
      <dd className={strong ? "text-lg font-bold" : "font-medium"}>
        <Money value={value} />
      </dd>
    </div>
  );
}

/** The API's sentence for a refusal, inside the dialog it came from. */
function Refusal({ error }: { error: unknown }) {
  return (
    <p
      role="alert"
      className="rounded-md border border-ink-red bg-ink-red-wash px-3 py-2 font-medium text-ink-red"
    >
      {problemText(error)}
    </p>
  );
}
