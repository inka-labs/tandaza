// Lists: the table, the pager under it and the search box above it.

import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/ui/Button";
import { type Content, cn } from "@/ui/cn";
import { Problem, Skeleton } from "@/ui/layout";

export interface Column<Row> {
  /** A stable id; used as the React key. */
  id: string;
  header: Content;
  cell: (row: Row) => Content;
  /** "end" for figures, so the digits line up on the right. */
  align?: "end";
  /**
   * Kept as a column on a narrow screen (under 768px). Give a table two, or three if they are slim:
   * what names the row first, then its figure. The first of them takes the width the others leave.
   */
  essential?: boolean;
  /**
   * On a narrow screen, show this column's value as a second line inside the essential column with
   * this id, instead of dropping it: the customer under the document number, the stamp under the
   * amount. A column with neither `essential` nor `under` is not shown on a narrow screen.
   */
  under?: string;
  /**
   * A column there is only room for on a wide screen: not shown under 1280px. For what is good to
   * know but not needed to work the list (who entered it, a second reference).
   */
  wide?: boolean;
  /** A fixed width, e.g. "8rem", for columns that should not flex. */
  width?: string;
  /**
   * On a wide screen, give this column the space the others leave, and cut its text short with an
   * ellipsis when there is not enough. Set it on the one column that holds a name, so a long name can
   * never push the table wider than its panel. Put the full text in a `title` on what the cell returns.
   */
  fill?: boolean;
}

/** Whose desk a row belongs to: pink for accounts, yellow for stores. Leave unset for sales. */
export type Tint = "accounts" | "stores" | undefined;

// A tinted row keeps its tint under the pointer. Any deeper tint would take the red and green inks
// stamped on it below the contrast they need (4.5:1), and the tint is already saying something.
const tints: Record<NonNullable<Tint>, string> = {
  accounts: "bg-copy-pink",
  stores: "bg-copy-yellow",
};

interface DataTableProps<Row> {
  /** Names the table for screen readers. Not shown. */
  caption: string;
  columns: Column<Row>[];
  /** The rows of the page in view. Undefined while the first load is under way. */
  rows: Row[] | undefined;
  rowKey: (row: Row) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  /** What to show when there are no rows: an <Empty>. */
  empty: Content;
  /** Tints a row by whose desk it belongs to. Only for lists that mix kinds, or a row that needs eyes. */
  tint?: (row: Row) => Tint;
}

export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  loading = false,
  error,
  onRetry,
  empty,
  tint,
}: DataTableProps<Row>) {
  const hidden = (column: Column<Row>) =>
    column.essential ? "" : column.wide ? "max-xl:hidden" : "max-md:hidden";
  const align = (column: Column<Row>) => (column.align === "end" ? "text-right" : "text-left");
  const firstLoad = loading && rows === undefined;
  // On a narrow screen the first essential column takes the width the others leave; on a wide one
  // the column marked `fill` does. A cell that may be no wider than nothing but wants the whole row
  // ends up with exactly what is left, and what is in it is cut short to fit.
  const narrowFill = columns.find((column) => column.essential)?.id;
  const stretch = (column: Column<Row>) =>
    cn(column.id === narrowFill && "max-md:w-full max-md:max-w-0", column.fill && "md:w-full md:max-w-0");
  const cut = (column: Column<Row>) =>
    cn(column.id === narrowFill && "max-md:truncate", column.fill && "md:truncate");

  let body: Content;
  if (error && rows === undefined) {
    body = <Message span={columns.length}>{<Problem error={error} onRetry={onRetry} />}</Message>;
  } else if (firstLoad) {
    // The shape of the table while it loads, so the page does not jump when the rows arrive.
    body = ["a", "b", "c", "d", "e", "f"].map((key) => (
      <tr key={key} className="border-t border-rule">
        {columns.map((column, index) => (
          <td key={column.id} className={cn("h-12 px-3", hidden(column))}>
            <Skeleton
              className={cn(index % 3 === 0 ? "w-2/3" : "w-1/2", column.align === "end" && "ml-auto")}
            />
          </td>
        ))}
      </tr>
    ));
  } else if (!rows || rows.length === 0) {
    body = <Message span={columns.length}>{empty}</Message>;
  } else {
    body = rows.map((row) => {
      const desk = tint?.(row);
      return (
        <tr
          key={rowKey(row)}
          className={cn(
            "border-t border-rule transition-colors duration-150 ease-out",
            desk ? tints[desk] : "hover:bg-hover",
          )}
        >
          {columns.map((column) => (
            <td
              key={column.id}
              className={cn(
                "h-12 px-3 py-2 align-middle whitespace-nowrap",
                align(column),
                hidden(column),
                stretch(column),
              )}
            >
              <div className={cut(column)}>{column.cell(row)}</div>
              {column.essential
                ? columns
                    .filter((other) => other.under === column.id)
                    .map((other) => (
                      <div key={other.id} className={cn("mt-0.5 text-sm text-ink-2 md:hidden", cut(column))}>
                        {other.cell(row)}
                      </div>
                    ))
                : null}
            </td>
          ))}
        </tr>
      );
    });
  }

  return (
    <div className="overflow-x-auto" aria-busy={loading || undefined}>
      <table
        className={cn(
          "w-full border-collapse text-left transition-opacity duration-150 ease-out",
          // Rows from before stay while the next ones load, dimmed so they are not mistaken for new.
          loading && rows !== undefined && "opacity-60",
        )}
      >
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                style={column.width ? { width: column.width } : undefined}
                className={cn(
                  "h-10 px-3 text-sm font-bold whitespace-nowrap",
                  align(column),
                  hidden(column),
                  column.id === narrowFill && "max-md:w-full",
                  column.fill && "md:w-full",
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );
}

function Message({ span, children }: { span: number; children: Content }) {
  return (
    <tr className="border-t border-rule">
      <td colSpan={span}>{children}</td>
    </tr>
  );
}

interface PagerProps {
  /** The page in view, counting from 1. */
  page: number;
  pageSize: number;
  /** How many rows there are in all. Undefined while loading. */
  total: number | undefined;
  onPage: (page: number) => void;
  /** What the rows are, for the sentence: "orders". Defaults to nothing. */
  noun?: string;
}

/** Says which span of the list is in view, and steps through it. */
export function Pager({ page, pageSize, total, onPage, noun }: PagerProps) {
  const pages = total ? Math.ceil(total / pageSize) : 0;
  // The newest callback, so a page can pass an inline function without re-running the check below.
  const latest = useRef(onPage);
  useEffect(() => {
    latest.current = onPage;
  });
  // An address can ask for a page past the end: an old link, or rows removed since. Go to the last
  // page that exists, so the list never shows "nothing here" above a count that says otherwise.
  useEffect(() => {
    if (pages > 0 && page > pages) latest.current(pages);
  }, [page, pages]);

  if (!total || page > pages) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <nav
      aria-label="Pages"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-rule px-3 py-2"
    >
      <p className="text-sm text-ink-2" aria-live="polite">
        Showing <span className="num">{first}</span> to <span className="num">{last}</span> of{" "}
        <span className="num">{total}</span>
        {noun ? ` ${noun}` : ""}
      </p>
      {pages > 1 ? (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            icon={<ChevronLeft aria-hidden="true" className="size-4" />}
          >
            Previous
          </Button>
          <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Next
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div>
      ) : null}
    </nav>
  );
}

interface SearchBoxProps {
  /** The search text currently applied (usually from the URL). */
  value: string;
  /** Called a moment after typing stops, not on every key. */
  onChange: (value: string) => void;
  /** Names the box for screen readers: "Search orders". */
  label: string;
  placeholder?: string;
  className?: string;
}

/** A search field that waits for a pause in typing before it asks the server. */
export function SearchBox({ value, onChange, label, placeholder, className }: SearchBoxProps) {
  const id = useId();
  const [text, setText] = useState(value);
  // The newest callback, so a page can pass an inline function without restarting the wait below.
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });

  // Follow the applied value when it changes from outside (the back button, a cleared filter), but
  // leave alone what is being typed when it is the same search with a space on the end.
  useEffect(() => {
    setText((current) => (current.trim() === value ? current : value));
  }, [value]);

  useEffect(() => {
    if (text.trim() === value) return;
    const timer = window.setTimeout(() => latest.current(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text, value]);

  return (
    <div className={cn("relative w-full sm:w-72", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2"
      />
      <input
        id={id}
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder}
        className={cn(
          "h-10 w-full rounded-md border border-edge bg-page pr-3 pl-9 text-base text-ink",
          "placeholder:text-ink-2 transition-colors duration-150 ease-out hover:border-ink-2",
        )}
      />
    </div>
  );
}
