// One customer: who they are, what they owe, and what they last bought. The shape a record's own
// page follows: the name as the title, the actions the role may take on the right, the details as
// labelled facts, and panels for what other areas know about the record.

import { useParams } from "react-router";
import { useListBalances } from "@/api/generated/endpoints/balances/balances";
import { useReadCustomer, useUpdateCustomer } from "@/api/generated/endpoints/customers/customers";
import { useListOrders } from "@/api/generated/endpoints/orders/orders";
import type { OrderSummary } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { standingName, useCan, useCompany } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Empty,
  Fact,
  Facts,
  InUse,
  LinkButton,
  Money,
  NoAccessPage,
  NotFoundPage,
  notify,
  orderStamp,
  Page,
  Panel,
  Problem,
  SerialLink,
  Skeleton,
  Stamp,
  TextLink,
  When,
} from "@/ui";
import { channelName } from "./words";

const LIST = { to: "/customers", label: "Customers" };

export function CustomerPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const { currencyLabel } = useCompany();
  const allowed = can("customers.view");

  const customer = useReadCustomer(id, { query: { enabled: allowed } });
  // What the customer owes and what they bought belong to other areas, each with its own permission.
  const balance = useListBalances(
    { customer_id: id, owing_only: false, limit: 1 },
    { query: { enabled: allowed && can("balances.view") } },
  );
  const orders = useListOrders(
    { customer_id: id, limit: 5 },
    { query: { enabled: allowed && can("orders.view") } },
  );
  const update = useUpdateCustomer();

  if (!allowed) return <NoAccessPage />;
  if (customer.error instanceof ApiError && customer.error.status === 404) {
    return <NotFoundPage title="Customer not found" back={LIST} />;
  }
  if (customer.error) {
    return (
      <Page title="Customer" back={LIST}>
        <Panel>
          <Problem error={customer.error} onRetry={() => void customer.refetch()} />
        </Panel>
      </Page>
    );
  }
  if (!customer.data) {
    return (
      <Page title="Customer" back={LIST}>
        <Panel>
          <div className="flex flex-col gap-4" role="status" aria-label="Loading the customer">
            <Skeleton className="w-1/3" />
            <Skeleton className="w-1/2" />
            <Skeleton className="w-1/4" />
          </div>
        </Panel>
      </Page>
    );
  }

  const record = customer.data;

  function switchTo(active: boolean) {
    update.mutate(
      { itemId: record.id, data: { is_active: active } },
      {
        onSuccess: () => notify.done(active ? "Customer switched on" : "Customer switched off"),
        onError: (error) => notify.problem(error),
      },
    );
  }

  const orderColumns: Column<OrderSummary>[] = [
    {
      id: "number",
      header: "No.",
      essential: true,
      cell: (order) => <SerialLink to={`/orders/${order.id}`}>{order.number}</SerialLink>,
    },
    {
      id: "ordered",
      header: "Ordered",
      under: "number",
      cell: (order) => <When value={order.ordered_at} show="date" />,
    },
    {
      id: "total",
      header: `Total (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (order) => <Money value={order.total} />,
    },
    {
      id: "status",
      header: "Status",
      under: "total",
      cell: (order) => {
        const stamp = orderStamp(order.status);
        return <Stamp tone={stamp.tone}>{stamp.label}</Stamp>;
      },
    },
  ];

  const owed = balance.data?.items[0];

  return (
    <Page
      title={record.name}
      meta={<span className="num">{record.code}</span>}
      back={LIST}
      actions={
        <>
          {can("orders.create") && record.is_active ? (
            // Not "New sale": the bar above has that, and this one starts the sale with the customer filled in.
            <LinkButton to={`/orders/new?customer=${record.id}`} variant="primary">
              Sell to this customer
            </LinkButton>
          ) : null}
          {can("payments.create") ? (
            <LinkButton to={`/payments/new?customer=${record.id}`}>Record payment</LinkButton>
          ) : null}
          {can("customers.manage") ? <LinkButton to={`/customers/${record.id}/edit`}>Edit</LinkButton> : null}
          {can("customers.manage") ? (
            <Button
              variant={record.is_active ? "danger" : "secondary"}
              loading={update.isPending}
              onClick={() => switchTo(!record.is_active)}
            >
              {record.is_active ? "Switch off" : "Switch on"}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Details">
          <Facts columns={2}>
            <Fact label="Channel">{channelName(record.channel)}</Fact>
            <Fact label="Category">{record.category?.name}</Fact>
            <Fact label="Route">{record.route?.name}</Fact>
            <Fact label="Price list">{record.price_list?.name ?? "The company's standard list"}</Fact>
            <Fact label="Phone">{record.phone ? <span className="num">{record.phone}</span> : null}</Fact>
            <Fact label="Contact person">{record.contact_name}</Fact>
            <Fact label={`Credit limit (${currencyLabel})`}>
              <Money value={record.credit_limit} />
            </Fact>
            <Fact label="Position">
              {record.latitude && record.longitude ? (
                <span className="num">
                  {record.latitude}, {record.longitude}
                </span>
              ) : null}
            </Fact>
            <Fact label="State">
              <InUse active={record.is_active} />
            </Fact>
          </Facts>
        </Panel>

        <div className="flex min-w-0 flex-col gap-6">
          {can("balances.view") ? (
            <Panel
              title="Account"
              actions={<TextLink to={`/balances/customers/${record.id}`}>Statement</TextLink>}
            >
              {balance.error ? (
                <Problem error={balance.error} onRetry={() => void balance.refetch()} />
              ) : (
                <Facts columns={1}>
                  <Fact label={`Balance (${currencyLabel})`}>
                    {owed ? (
                      <>
                        <Money value={owed.balance} className="text-xl" />
                        {/* The API says how the balance stands; the page never reads the sign of an amount. */}
                        <span className="ml-2 text-sm font-normal text-ink-2">
                          {standingName(owed.standing)}
                        </span>
                      </>
                    ) : (
                      <Skeleton className="h-6 w-28" />
                    )}
                  </Fact>
                </Facts>
              )}
            </Panel>
          ) : null}

          {can("orders.view") ? (
            <Panel
              title="Latest orders"
              actions={<TextLink to={`/orders?customer=${record.id}`}>All orders</TextLink>}
              flush
            >
              <DataTable
                caption={`The latest orders from ${record.name}`}
                columns={orderColumns}
                rows={orders.data?.items}
                rowKey={(order) => order.id}
                loading={orders.isPending}
                error={orders.error}
                onRetry={() => void orders.refetch()}
                empty={<Empty title="No orders yet">Sales to this customer appear here.</Empty>}
              />
            </Panel>
          ) : null}
        </div>
      </div>
    </Page>
  );
}
