// The day's book: every order, payment and stock movement of one day in one list, newest first.
// It is the one list that mixes desks, so rows carry the copy tints: white for sales, pink for
// accounts, yellow for stores.

import { Link } from "react-router";
import type { BookEntry, PageBookEntry } from "@/api/generated/model";
import { type Paging, shortName, useCompany } from "@/lib";
import {
  type Column,
  DataTable,
  Empty,
  Money,
  orderStamp,
  Pager,
  Panel,
  paymentStamp,
  Quantity,
  Serial,
  Stamp,
  type Tint,
  When,
} from "@/ui";

const PAID_BY: Record<string, string> = {
  cash: "Cash payment",
  mpesa: "M-Pesa payment",
  cheque: "Cheque payment",
  bank_transfer: "Bank payment",
};

const STOCK: Record<string, string> = {
  transfer: "Stock moved",
  receipt: "Stock received",
  adjustment: "Stock corrected",
  opening: "Opening stock",
};

/** What kind of document a line of the book is, in the words the office uses. */
export function documentName(entry: BookEntry): string {
  if (entry.kind === "order") return "Order";
  if (entry.kind === "payment") return (entry.method && PAID_BY[entry.method]) || "Payment";
  return STOCK[entry.kind] ?? "Stock movement";
}

function deskOf(entry: BookEntry): Tint {
  if (entry.kind === "order") return undefined;
  return entry.kind === "payment" ? "accounts" : "stores";
}

function DocumentNumber({ entry }: { entry: BookEntry }) {
  const to =
    entry.kind === "order"
      ? `/orders/${entry.id}`
      : entry.kind === "payment"
        ? `/payments/${entry.id}`
        : null;
  if (to && entry.number) {
    return (
      <Link
        to={to}
        className="rounded-sm underline decoration-serial/35 underline-offset-4 hover:decoration-serial"
      >
        <Serial>{entry.number}</Serial>
      </Link>
    );
  }
  // A stock movement has no number. On a narrow screen this column is all that names the row.
  return <span className="md:hidden">{documentName(entry)}</span>;
}

function Status({ entry }: { entry: BookEntry }) {
  // A stock movement is recorded, not decided, so it carries no stamp.
  if (entry.kind !== "order" && entry.kind !== "payment") return null;
  const stamp = entry.kind === "order" ? orderStamp(entry.status) : paymentStamp(entry.status);
  return <Stamp tone={stamp.tone}>{stamp.label}</Stamp>;
}

interface DayBookProps {
  book: PageBookEntry | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  paging: Paging;
  isToday: boolean;
  /** False for a role that sees only stock: the figures column then holds quantities, not money. */
  showsMoney: boolean;
}

export function DayBook({ book, loading, error, onRetry, paging, isToday, showsMoney }: DayBookProps) {
  const { currencyLabel } = useCompany();

  const all: Column<BookEntry>[] = [
    {
      id: "time",
      header: "Time",
      width: "4.5rem",
      cell: (entry) => <When value={entry.occurred_at} show="time" className="text-ink-2" />,
    },
    { id: "number", header: "No.", essential: true, cell: (entry) => <DocumentNumber entry={entry} /> },
    {
      id: "document",
      header: "Document",
      essential: !showsMoney,
      cell: (entry) => <span className="whitespace-nowrap">{documentName(entry)}</span>,
    },
    {
      id: "title",
      header: showsMoney ? "Outlet or store" : "Store",
      fill: true,
      under: showsMoney ? "number" : "document",
      cell: (entry) => <span title={entry.title}>{entry.title}</span>,
    },
    {
      id: "by",
      header: "By",
      cell: (entry) => <span className="whitespace-nowrap">{shortName(entry.by.full_name)}</span>,
    },
    {
      id: "amount",
      header: showsMoney ? `Amount (${currencyLabel})` : "Quantity",
      align: "end",
      essential: true,
      cell: (entry) =>
        entry.amount !== null ? (
          <Money value={entry.amount} />
        ) : entry.quantity !== null ? (
          <Quantity value={entry.quantity} unit="unit" className="text-ink-2" />
        ) : null,
    },
    {
      id: "status",
      header: "Status",
      under: "amount",
      width: "7.5rem",
      cell: (entry) => <Status entry={entry} />,
    },
  ];
  // Someone who sees only stock movements has no numbered documents and nothing stamped, so those
  // two columns would be empty from top to bottom.
  const columns = showsMoney ? all : all.filter((column) => column.id !== "number" && column.id !== "status");

  return (
    <Panel flush>
      <DataTable
        caption="The day's documents, newest first"
        columns={columns}
        rows={book?.items}
        rowKey={(entry) => `${entry.kind} ${entry.id}`}
        loading={loading}
        error={error}
        onRetry={onRetry}
        tint={deskOf}
        empty={
          isToday ? (
            <Empty title="Nothing in the book yet">
              Sales, payments and stock movements appear here as they happen.
            </Empty>
          ) : (
            <Empty title="Nothing was recorded on this day" />
          )
        }
      />
      <Pager
        page={paging.page}
        pageSize={paging.limit}
        total={book?.total}
        onPage={paging.setPage}
        noun="documents"
      />
    </Panel>
  );
}
