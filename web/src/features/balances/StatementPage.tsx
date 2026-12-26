// One customer's account: every invoice and payment with the balance after each, newest first.
// The list mixes desks, so its rows carry the copy tints. The customer, the balance now and every
// running balance come from the API.

import { keepPreviousData } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { useCustomerStatement } from "@/api/generated/endpoints/balances/balances";
import type { StatementLineRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { useCan, useCompany, useListParams } from "@/lib";
import {
  type Column,
  DataTable,
  Empty,
  Fact,
  Facts,
  LinkButton,
  Money,
  NoAccessPage,
  NotFoundPage,
  Page,
  Pager,
  Panel,
  Serial,
  Skeleton,
  When,
} from "@/ui";
import { entryName, NAME_LINK, SERIAL_LINK } from "./words";

const LIST = { to: "/balances", label: "Customer balances" };
const PAGE_SIZE = 50;

export function StatementPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [, , paging] = useListParams({}, PAGE_SIZE);
  const allowed = can("balances.view");

  const statement = useCustomerStatement(
    id,
    { newest_first: true, limit: paging.limit, offset: paging.offset },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );

  if (!allowed) return <NoAccessPage />;
  if (statement.error instanceof ApiError && statement.error.status === 404) {
    return (
      <NotFoundPage title="Customer not found" back={LIST}>
        {statement.error.detail}
      </NotFoundPage>
    );
  }

  const customer = statement.data?.customer;
  const forbidden = statement.error instanceof ApiError && statement.error.status === 403;

  const columns: Column<StatementLineRead>[] = [
    {
      id: "date",
      header: "Date",
      under: "number",
      cell: (line) => (
        // The date alone fits under the number on a phone; the time joins it where there is room.
        <span className="whitespace-nowrap">
          <When value={line.occurred_at} show="date" />
          <When value={line.occurred_at} show="time" className="ml-2 text-ink-2 max-md:hidden" />
        </span>
      ),
    },
    { id: "number", header: "Document", essential: true, cell: (line) => <Document line={line} /> },
    {
      id: "entry",
      header: "Entry",
      fill: true,
      cell: (line) => <span>{entryName(line.entry_type)}</span>,
    },
    {
      id: "amount",
      header: `Amount (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (line) => <Money value={line.amount} />,
    },
    {
      id: "balance",
      header: `Balance (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (line) => <Money value={line.balance} />,
    },
  ];

  const balance = statement.data?.balance;

  return (
    <Page
      title={customer?.name ?? "Statement"}
      meta={`Account statement · amounts in ${currencyLabel}`}
      back={LIST}
      actions={<LinkButton to={`/balances/invoices?customer=${id}`}>Unpaid invoices</LinkButton>}
    >
      {customer ? (
        <Panel className="mb-6">
          <Facts columns={3}>
            <Fact label="Code">
              <span className="num">{customer.code}</span>
            </Fact>
            <Fact label={`Balance now (${currencyLabel})`}>
              {balance !== undefined ? <Money value={balance} className="text-xl" /> : null}
              {/* The sign is read off the text. Whether it is zero is the API's to say, not the page's. */}
              {balance?.startsWith("-") ? <span className="ml-2 text-sm text-ink-2">Paid ahead</span> : null}
            </Fact>
            {can("customers.view") ? (
              <Fact label="Customer">
                <Link to={`/customers/${customer.id}`} className={NAME_LINK}>
                  Customer details
                </Link>
              </Fact>
            ) : null}
          </Facts>
          <p className="mt-3 text-sm text-ink-2">
            Above zero, the customer owes. Below zero, they have paid ahead.
          </p>
        </Panel>
      ) : statement.isPending ? (
        <Panel className="mb-6">
          <div className="flex flex-col gap-3" role="status" aria-label="Loading the customer">
            <Skeleton className="w-1/4" />
            <Skeleton className="h-6 w-1/3" />
          </div>
        </Panel>
      ) : null}

      <Panel flush>
        <DataTable
          caption={customer ? `Statement for ${customer.name}` : "Statement"}
          columns={columns}
          rows={statement.data?.items}
          rowKey={(line) => line.id}
          loading={statement.isFetching && (statement.isPending || statement.isPlaceholderData)}
          error={statement.error}
          onRetry={forbidden ? undefined : () => void statement.refetch()}
          // A list that mixes desks is tinted: invoices are the sales desk's (white), payments the accounts'.
          tint={(line) => (line.entry_type === "invoice" ? undefined : "accounts")}
          empty={
            <Empty title="No invoices or payments yet">
              Confirmed orders and collected payments for this customer appear here.
            </Empty>
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={statement.data?.total}
          onPage={paging.setPage}
          noun="lines"
        />
      </Panel>
    </Page>
  );
}

function Document({ line }: { line: StatementLineRead }) {
  const can = useCan();
  if (!line.reference_number) return <span className="text-ink-2">Not available</span>;
  const serial = <Serial>{line.reference_number}</Serial>;
  const to =
    line.reference_type === "order" && can("orders.view_all")
      ? `/orders/${line.reference_id}`
      : line.reference_type === "payment" && can("payments.view_all")
        ? `/payments/${line.reference_id}`
        : null;
  return to ? (
    <Link to={to} className={SERIAL_LINK}>
      {serial}
    </Link>
  ) : (
    serial
  );
}
