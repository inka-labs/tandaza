import type { AccountEntryType } from "@/api/generated/model";

/** What a line on a customer's account is, in the words the office uses. */
export function entryName(entry: AccountEntryType): string {
  if (entry === "invoice") return "Invoice";
  if (entry === "payment") return "Payment";
  return "Payment rejected, put back";
}

/** The class of a link to a customer's statement or a record: the same on every page here. */
export const NAME_LINK =
  "font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon";

/** The class of a link around a document number. */
export const SERIAL_LINK =
  "rounded-sm underline decoration-serial/35 underline-offset-4 hover:decoration-serial";
