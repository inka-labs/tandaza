import { listCustomers } from "@/api/generated/endpoints/customers/customers";
import { PaymentMethod, type PaymentStatus } from "@/api/generated/model";
import type { PickerOption } from "@/ui";

/** The ways money comes in, in the trade's words, in the order they are offered. */
export const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: PaymentMethod.cash, label: "Cash" },
  { value: PaymentMethod.mpesa, label: "M-Pesa" },
  { value: PaymentMethod.cheque, label: "Cheque" },
  { value: PaymentMethod.bank_transfer, label: "Bank transfer" },
];

export function methodName(method: PaymentMethod): string {
  return METHODS.find((one) => one.value === method)?.label ?? method;
}

/** What a payment's reference is called, by how it was paid. Cash has none. */
export function referenceLabel(method: PaymentMethod): string {
  switch (method) {
    case PaymentMethod.mpesa:
      return "M-Pesa code";
    case PaymentMethod.cheque:
      return "Cheque number";
    case PaymentMethod.bank_transfer:
      return "Bank reference";
    default:
      return "Reference";
  }
}

/** The help under the reference field, by how it was paid. */
export function referenceHint(method: PaymentMethod): string | undefined {
  switch (method) {
    case PaymentMethod.mpesa:
      return "The code in the M-Pesa message";
    case PaymentMethod.cheque:
      return "As printed on the cheque";
    case PaymentMethod.bank_transfer:
      return "From the bank statement";
    default:
      return undefined;
  }
}

/** The statuses the list can be narrowed to, in the words the stamps use. */
export const STATUSES: { value: PaymentStatus; label: string }[] = [
  { value: "pending", label: "Waiting" },
  { value: "confirmed", label: "Confirmed" },
  { value: "rejected", label: "Rejected" },
];

/** "1 payment", "12 payments". */
export function countOf(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What a customer picker asks the API for as the person types: name or code, twenty at most. */
export async function findCustomers(query: string): Promise<PickerOption[]> {
  const found = await listCustomers({ q: query || undefined, limit: 20 });
  return found.items.map((customer) => ({ id: customer.id, label: customer.name, hint: customer.code }));
}
