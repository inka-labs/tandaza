// One order as a document: its stamp, who sold what to whom, the lines, and what has been paid.
// A draft can be confirmed or cancelled from here; both ask first, and the API's refusal is said in
// the dialog it was asked from. A refused change asks for the order again by itself.

import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useCancelOrder, useConfirmOrder, useReadOrder } from "@/api/generated/endpoints/orders/orders";
import type { OrderLineRead, OrderStatus } from "@/api/generated/model";
import { WarehouseKind } from "@/api/generated/model";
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
  Quantity,
  Refusal,
  Serial,
  Skeleton,
  Stamp,
  Sums,
  TextLink,
  When,
} from "@/ui";
import { placeKind } from "./words";

const LIST = { to: "/orders", label: "Orders" };

type Asking = "confirm" | "cancel" | null;

export function OrderPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const { currencyLabel, timezone } = useCompany();
  const allowed = can("orders.view");

  const read = useReadOrder(id, { query: { enabled: allowed } });
  const confirm = useConfirmOrder();
  const cancel = useCancelOrder();
  const [asking, setAsking] = useState<Asking>(null);
  // The status the person has just decided, here or on the sale form that brought them here, so
  // that stamp presses in once. A reload or Back must not press it in again, so what the sale form
  // left in the history entry is taken and the entry cleared.
  const location = useLocation();
  const navigate = useNavigate();
  const [justDecided, setJustDecided] = useState<OrderStatus | null>(
    (location.state as { landed?: OrderStatus } | null)?.landed ?? null,
  );
  useEffect(() => {
    if (location.state) void navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location, navigate]);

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

  /** The save marks the order out of date, so the page asks again and shows it as it now stands. */
  function decided(status: OrderStatus, message: string) {
    setAsking(null);
    setJustDecided(status);
    notify.done(message);
  }

  const lineColumns: Column<OrderLineRead>[] = [
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (line) => line.product_name,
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

  return (
    <Page
      title={`Order ${order.number}`}
      heading={
        <>
          Order <Serial>{order.number}</Serial>
        </>
      }
      back={LIST}
      actions={
        <>
          {decide ? (
            <Button
              variant="primary"
              onClick={() => {
                // A refusal from an earlier try is about then, not now.
                confirm.reset();
                setAsking("confirm");
              }}
            >
              Confirm order
            </Button>
          ) : null}
          {decide ? (
            <Button
              variant="danger"
              onClick={() => {
                cancel.reset();
                setAsking("cancel");
              }}
            >
              Cancel order
            </Button>
          ) : null}
          {order.status === "confirmed" && !order.settled && can("payments.create") ? (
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
            <Stamp
              key={order.status}
              tone={stamp.tone}
              size="lg"
              detail={detail}
              landing={justDecided === order.status}
            >
              {stamp.label}
            </Stamp>
          </div>
          <Facts columns={2}>
            <Fact label="Customer">
              {can("customers.view") ? (
                <TextLink to={`/customers/${order.customer_id}`}>{order.customer.name}</TextLink>
              ) : (
                order.customer.name
              )}{" "}
              <span className="num text-ink-2">{order.customer.code}</span>
            </Fact>
            <Fact label="Sold from">
              {order.warehouse.name}
              {order.warehouse.kind === WarehouseKind.van ? null : (
                <span className="text-ink-2"> ({placeKind(order.warehouse.kind)})</span>
              )}
            </Fact>
            <Fact label="Sold by">{order.rep.full_name}</Fact>
            {order.created_by.id !== order.rep.id ? (
              <Fact label="Entered by">{order.created_by.full_name}</Fact>
            ) : null}
            <Fact label="Ordered">
              <When value={order.ordered_at} />
            </Fact>
            {order.confirmed_at ? (
              <Fact label="Confirmed">
                <When value={order.confirmed_at} />
              </Fact>
            ) : null}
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
              {order.settled ? (
                <Fact label="Still to pay">Paid in full</Fact>
              ) : (
                <Fact label={`Still to pay (${currencyLabel})`}>
                  {order.outstanding === null ? null : (
                    <Money value={order.outstanding} className="text-xl" />
                  )}
                </Fact>
              )}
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
        <Sums
          className="ml-auto border-t border-rule px-4 py-3"
          items={[
            { label: `Subtotal (${currencyLabel})`, value: <Money value={order.subtotal} /> },
            { label: `Tax (${currencyLabel})`, value: <Money value={order.tax_total} /> },
            { label: `Total (${currencyLabel})`, value: <Money value={order.total} />, total: true },
          ]}
        />
      </Panel>

      <Dialog
        open={asking === "confirm"}
        onOpenChange={(open) => !open && setAsking(null)}
        possible={decide}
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
                  {
                    onSuccess: (next) => decided(next.status, `${order.number} confirmed`),
                  },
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
        possible={decide}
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
                  {
                    onSuccess: (next) => decided(next.status, `${order.number} cancelled`),
                  },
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
        {asking === "cancel" && cancel.error ? <Refusal error={cancel.error} /> : null}
      </Dialog>
    </Page>
  );
}
