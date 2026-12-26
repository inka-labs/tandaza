// Small helpers for turning what a form holds into what the API takes.

/** What was typed, trimmed; or null when the field was left empty, which is how the API is told "no value". */
export function orNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * The fields of `all` that are named in `fields`. For saving an edit: send only what the person
 * changed (react-hook-form's `dirtyFields`), so two people changing different fields of one record
 * do not undo each other.
 */
export function only<Body extends object>(all: Body, fields: readonly PropertyKey[]): Partial<Body> {
  const picked: Partial<Body> = {};
  for (const field of fields) {
    if (field in all) picked[field as keyof Body] = all[field as keyof Body];
  }
  return picked;
}

/**
 * Whether text has the shape of a record's id. For an id read from the address: one that could not
 * be an id (a mistyped or cut-off link) is left out of the request, so the list shows unfiltered
 * instead of an error about a value the person never typed.
 */
export function isId(text: string | undefined | null): text is string {
  return typeof text === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text);
}

// The API's own first and last day for a filter (core/crud.py).
const FIRST_DAY = Date.UTC(2000, 0, 1);
const LAST_DAY = Date.UTC(2200, 0, 1);

/**
 * Whether text is a day the API takes: a real date written YYYY-MM-DD, from 1 January 2000 to
 * 1 January 2200 (the API's own first and last day). For a day read from the address (a list's From
 * and To): one that is not a day is left out of the request, as an id that is not an id is, so a
 * mistyped or cut-off link shows the list unfiltered instead of an error about a value the person
 * never typed.
 */
export function isDay(text: string | undefined | null): text is string {
  if (typeof text !== "string") return false;
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map((part) => Number.parseInt(part, 10)) as [
    number,
    number,
    number,
  ];
  // A date that does not exist (the 31st of June) rolls over into the next month when it is built.
  const built = Date.UTC(year, month - 1, day);
  const real = new Date(built).getUTCMonth() === month - 1 && new Date(built).getUTCDate() === day;
  return real && built >= FIRST_DAY && built <= LAST_DAY;
}

/**
 * A check for a value that is one of a few words: `oneOf(["draft", "confirmed", "cancelled"])`. For
 * a filter read from the address that has a fixed set of values (a status, a kind, a "1" for on).
 */
export function oneOf(words: readonly string[]): (text: string) => boolean {
  return (text) => words.includes(text);
}
