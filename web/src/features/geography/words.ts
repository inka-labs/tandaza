// The words and small rules the geography pages share: what the "State" filter sends, and how a
// link to the page keeps what the person has chosen.

/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
export const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

/** The value of the "Rep" filter that asks for routes nobody works. */
export const NO_REP = "none";

/** The most a list asks for at once in a form's choices. */
export const CHOICES = 200;

/**
 * The address of the page with some of what is in the current one changed. A `null` removes that
 * name. Everything not mentioned stays, so a click on a region keeps the filters.
 */
export function geographyUrl(current: URLSearchParams, changes: Record<string, string | null>): string {
  const next = new URLSearchParams(current);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === "") next.delete(name);
    else next.set(name, value);
  }
  const text = next.toString();
  return text ? `/geography?${text}` : "/geography";
}
