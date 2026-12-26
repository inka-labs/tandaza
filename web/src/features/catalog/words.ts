/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
export const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

/** The class of a link inside a table, the same as the customers' lists use. */
export const TABLE_LINK =
  "font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon";
