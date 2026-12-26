import type { AccountEntryType } from "@/api/generated/model";

/** What a line on a customer's account is, in the words the office uses. */
export function entryName(entry: AccountEntryType): string {
  if (entry === "invoice") return "Invoice";
  if (entry === "payment") return "Payment";
  return "Payment rejected, put back";
}
