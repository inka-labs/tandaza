// A list's filters and page number, kept in the URL. That makes a filtered list something that can
// be linked to and reloaded, and makes the back button return to the list as it was left.

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

/** Rows per page on every list, unless a page has a reason for another number. */
export const PAGE_SIZE = 25;

/** The API refuses an offset beyond this, so a page number typed into the URL is held under it. */
const MAX_OFFSET = 10_000_000;

/**
 * The page a `page=` in the address asks for, counting from 1: what was written when it is a whole
 * number the API can serve, page 1 otherwise. `useListParams` reads the list's own `page` with this.
 * Call it directly only for a second list on the same page, whose page number has its own name in
 * the address (`region_page`).
 */
export function pageFromParam(text: string | null, pageSize: number = PAGE_SIZE): number {
  const asked = Number.parseInt(text ?? "1", 10);
  return Math.min(Math.max(1, Number.isFinite(asked) ? asked : 1), Math.floor(MAX_OFFSET / pageSize));
}

export interface Paging {
  /** The page in view, counting from 1. */
  page: number;
  /** Go to a page. Adds a step to the browser's history, so Back returns to the page before. */
  setPage: (page: number) => void;
  /** What to send the API with the list request. */
  limit: number;
  offset: number;
}

export interface SetFilter<Filters> {
  /** Change one filter. */
  (name: keyof Filters & string, value: string): void;
  /** Change several at once, e.g. to clear them all. */
  (changes: Partial<Filters>): void;
}

/**
 * `const [filters, setFilter, paging] = useListParams({ q: "", status: "" })`
 *
 * Give every filter the list has, each with the value it has when nothing is chosen. A filter at
 * that value is left out of the URL. Changing a filter goes back to page 1 and replaces the current
 * history step (typing in a search box should not fill the history); changing the page adds one.
 * Values are text, as they are in a URL: send `filters.status || undefined` to the API so an unset
 * filter is not sent at all.
 */
export function useListParams<Filters extends Record<string, string>>(
  defaults: Filters,
  pageSize: number = PAGE_SIZE,
): [Filters, SetFilter<Filters>, Paging] {
  const [searchParams, setSearchParams] = useSearchParams();
  // The defaults describe the list and do not change while it is open, so the first ones given are
  // kept: callers can pass an object literal without making every value below look new each render.
  const [fixed] = useState<Record<string, string>>(defaults);

  const filters = useMemo(() => {
    const values: Record<string, string> = {};
    for (const [name, fallback] of Object.entries(fixed)) values[name] = searchParams.get(name) ?? fallback;
    return values as Filters;
  }, [searchParams, fixed]);

  const setFilter = useCallback(
    (nameOrChanges: string | Partial<Filters>, value?: string) => {
      const changes: Record<string, string | undefined> =
        typeof nameOrChanges === "string" ? { [nameOrChanges]: value ?? "" } : nameOrChanges;
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [name, text] of Object.entries(changes)) {
            if (text === undefined) continue;
            if (text === fixed[name]) next.delete(name);
            else next.set(name, text);
          }
          next.delete("page");
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams, fixed],
  ) as SetFilter<Filters>;

  const page = pageFromParam(searchParams.get("page"), pageSize);

  const setPage = useCallback(
    (next: number) => {
      setSearchParams((current) => {
        const params = new URLSearchParams(current);
        if (next <= 1) params.delete("page");
        else params.set("page", String(next));
        return params;
      });
    },
    [setSearchParams],
  );

  const paging = useMemo(
    () => ({ page, setPage, limit: pageSize, offset: (page - 1) * pageSize }),
    [page, setPage, pageSize],
  );

  return [filters, setFilter, paging];
}
