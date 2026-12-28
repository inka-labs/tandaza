// A list's filters and page number, kept in the URL. That makes a filtered list something that can
// be linked to and reloaded, and makes the back button return to the list as it was left.

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

/** Rows per page on every list, unless a page has a reason for another number. */
export const PAGE_SIZE = 25;

/** The API refuses an offset beyond this, so a page number typed into the URL is held under it. */
const MAX_OFFSET = 10_000_000;

/** The longest text the API takes in a search (`q`), on every list and on the search page. */
export const SEARCH_LENGTH = 100;

/**
 * The search text an address asks for: what is written there when the API can take it, none when it
 * is longer than any search box lets a person type. `useListParams` reads a list's `q` with this.
 * Call it directly only where the text is read another way (the search page).
 */
export function searchFromParam(text: string | null): string {
  return text !== null && text.length <= SEARCH_LENGTH ? text : "";
}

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

export interface ListOptions<Filters> {
  /** Rows per page. `PAGE_SIZE` unless said. */
  pageSize?: number;
  /**
   * What each filter must look like to be taken from the address:
   * `{ customer: isId, from: isDay, status: oneOf(["draft", "confirmed"]) }`.
   */
  shapes?: Partial<Record<keyof Filters & string, (text: string) => boolean>>;
}

/**
 * `const [filters, setFilter, paging] = useListParams({ q: "", status: "" })`
 *
 * Give every filter the list has, each with the value it has when nothing is chosen. A filter at
 * that value is left out of the URL. Changing a filter goes back to page 1 and replaces the current
 * history step (typing in a search box should not fill the history); changing the page adds one.
 * Values are text, as they are in a URL: send `filters.status || undefined` to the API so an unset
 * filter is not sent at all.
 *
 * An address can be mistyped, cut off or out of date, so what is read from it is checked for shape
 * here, once. Say what each filter must look like in `shapes`; a filter named `q` is the search text
 * and is held to the length the API takes without being asked. A value that does not fit is treated
 * as not set, everywhere: the filter has its default, so it is not sent, not shown in its field and
 * not counted as chosen, and the list shows unfiltered instead of an error about a value nobody
 * typed. It leaves the address at the next change of a filter.
 *
 * Three things to know about shapes:
 * - A shape must take every value the page itself sets, the empty one included when empty is a choice
 *   ("All statuses" where the default is "confirmed", a date the person has cleared):
 *   `oneOf(["", "draft", "confirmed"])`, `(text) => text === "" || isDay(text)`. `setFilter` throws
 *   on a value its own shape would not take, because it would be read back as the default.
 * - Each filter is checked on its own. A From later than the To is two good days; the API says what
 *   it makes of the pair.
 * - The defaults and the shapes are read once, when the list opens. They must not depend on anything
 *   that changes while it is open.
 */
export function useListParams<Filters extends Record<string, string>>(
  defaults: Filters,
  options: ListOptions<Filters> = {},
): [Filters, SetFilter<Filters>, Paging] {
  const { pageSize = PAGE_SIZE } = options;
  const [searchParams, setSearchParams] = useSearchParams();
  // The defaults and shapes describe the list and do not change while it is open, so the first ones
  // given are kept: callers can pass object literals without making every value below look new each
  // render.
  const [fixed] = useState<Record<string, string>>(defaults);
  const [shapes] = useState<Record<string, ((text: string) => boolean) | undefined>>(options.shapes ?? {});

  const fits = useCallback(
    (name: string, text: string) =>
      (name !== "q" || text.length <= SEARCH_LENGTH) && (shapes[name]?.(text) ?? true),
    [shapes],
  );

  const filters = useMemo(() => {
    const values: Record<string, string> = {};
    for (const [name, fallback] of Object.entries(fixed)) {
      const written = searchParams.get(name);
      values[name] = written !== null && fits(name, written) ? written : fallback;
    }
    return values as Filters;
  }, [searchParams, fixed, fits]);

  const setFilter = useCallback(
    (nameOrChanges: string | Partial<Filters>, value?: string) => {
      const changes: Record<string, string | undefined> =
        typeof nameOrChanges === "string" ? { [nameOrChanges]: value ?? "" } : nameOrChanges;
      for (const [name, text] of Object.entries(changes)) {
        if (text === undefined || text === fixed[name] || fits(name, text)) continue;
        throw new Error(
          `useListParams: "${text}" is not a value the shape of the "${name}" filter takes, so it would be read back as the default. A shape must take every value the page sets, the empty one included when it is a choice.`,
        );
      }
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          // Whatever in the address was not taken goes, now that the address is being written anyway.
          for (const name of Object.keys(fixed)) {
            const written = next.get(name);
            if (written !== null && !fits(name, written)) next.delete(name);
          }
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
    [setSearchParams, fixed, fits],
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
