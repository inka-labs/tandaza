// The day's book: every order, payment and stock movement of one day in one list, newest first.
// It is the one list that mixes desks, so rows carry the copy tints: white for sales, pink for
// accounts, yellow for stores.

import type { BookEntry, PageBookEntry } from "@/api/generated/model";
import { type Paging, shortName, useCan, useCompany } from "@/lib";
import {
  Button,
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
  SerialLink,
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

/** Where a line of the book leads: the order, the payment, or the stock document's entries. */
function documentAddress(entry: BookEntry, seesStock: boolean): string | null {
  if (entry.kind === "order") return `/orders/${entry.id}`;
  if (entry.kind === "payment") return `/payments/${entry.id}`;
  // A stock document's own page is the stock statement, narrowed to that document.
  return seesStock ? `/inventory/entries?document=${entry.id}` : null;
}

function DocumentNumber({ entry, seesStock }: { entry: BookEntry; seesStock: boolean }) {
  const to = documentAddress(entry, seesStock);
  return (
    <>
      {entry.number && to ? (
        <SerialLink to={to}>{entry.number}</SerialLink>
      ) : entry.number ? (
        <Serial>{entry.number}</Serial>
      ) : null}
      {/* On a narrow screen the time and the kind have no column of their own, and the day is read in
          time order, so they are written here, under the number. */}
      <span className="block text-sm text-ink-2 md:hidden">
        <When value={entry.occurred_at} show="time" />, {documentName(entry)}
      </span>
    </>
  );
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
  /** Open the day before. Offered when today's book is still empty, which it is every morning. */
  onDayBefore: () => void;
}

export function DayBook({
  book,
  loading,
  error,
  onRetry,
  paging,
  isToday,
  showsMoney,
  onDayBefore,
}: DayBookProps) {
  const { currencyLabel } = useCompany();
  const can = useCan();

  const all: Column<BookEntry>[] = [
    {
      id: "time",
      header: "Time",
      width: "4.5rem",
      cell: (entry) => <When value={entry.occurred_at} show="time" className="text-ink-2" />,
    },
    {
      id: "number",
      header: "No.",
      essential: true,
      cell: (entry) => <DocumentNumber entry={entry} seesStock={can("inventory.view")} />,
    },
    {
      id: "document",
      header: "Document",
      cell: (entry) => <span className="whitespace-nowrap">{documentName(entry)}</span>,
    },
    {
      id: "title",
      header: showsMoney ? "Outlet or store" : "Store",
      fill: true,
      under: "number",
      cell: (entry) => entry.title,
    },
    {
      id: "by",
      header: "By",
      wide: true,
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
  // Someone who sees only stock has nothing stamped in their book: a stock document is recorded, not
  // decided. Their column of stamps would be empty from top to bottom, so it is left out.
  const columns = showsMoney ? all : all.filter((column) => column.id !== "status");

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
            <Empty
              title="Nothing in the book yet"
              action={
                <Button size="sm" onClick={onDayBefore}>
                  Open yesterday's book
                </Button>
              }
            >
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
