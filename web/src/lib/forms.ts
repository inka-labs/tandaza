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
