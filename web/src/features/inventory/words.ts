import type { ProductRead, ProductUnitRead } from "@/api/generated/model";
import { StockEntryType, WarehouseKind } from "@/api/generated/model";

/** The seven kinds of stock movement, in the trade's words, in the order the filter offers them. */
export const ENTRY_TYPES: { value: StockEntryType; label: string }[] = [
  { value: StockEntryType.opening, label: "Opening count" },
  { value: StockEntryType.receipt, label: "Delivery" },
  { value: StockEntryType.adjustment, label: "Correction" },
  { value: StockEntryType.transfer_out, label: "Moved out" },
  { value: StockEntryType.transfer_in, label: "Moved in" },
  { value: StockEntryType.sale, label: "Sale" },
  { value: StockEntryType.return, label: "Return" },
];

export function entryTypeName(type: StockEntryType): string {
  return ENTRY_TYPES.find((one) => one.value === type)?.label ?? type;
}

/** The three things a person can record by hand on the Receive page. */
export type Recording = "receipt" | "opening" | "adjustment";

export const RECORDINGS: { value: Recording; label: string; hint: string; when: string; done: string }[] = [
  {
    value: "receipt",
    label: "Delivery received",
    hint: "Goods that came in from a supplier or the factory.",
    when: "When it arrived",
    done: "Delivery recorded",
  },
  {
    value: "opening",
    label: "Opening count",
    hint: "Stock counted when you start using Tandaza.",
    when: "When it was counted",
    done: "Opening count recorded",
  },
  {
    value: "adjustment",
    label: "Correction after a count, damage or loss",
    hint: "Fixes the stock figure. Choose whether to add or take out.",
    when: "When it was found",
    done: "Correction recorded",
  },
];

export function isRecording(value: string): value is Recording {
  return RECORDINGS.some((one) => one.value === value);
}

export const KINDS: { value: WarehouseKind; label: string }[] = [
  { value: WarehouseKind.warehouse, label: "Warehouse" },
  { value: WarehouseKind.van, label: "Van" },
];

export function kindName(kind: WarehouseKind): string {
  return KINDS.find((one) => one.value === kind)?.label ?? kind;
}

export function isKind(value: string): value is WarehouseKind {
  return KINDS.some((one) => one.value === value);
}

/** Whether a unit is the one stock is counted in: the API gives it the size one ("1.000"). Text, not arithmetic. */
export function isBaseUnit(unit: ProductUnitRead): boolean {
  return /^0*1(\.0*)?$/.test(unit.factor);
}

/** A product's packs with the base unit first, as the Pack select offers them. */
export function packsOf(product: ProductRead): ProductUnitRead[] {
  return [...product.units.filter(isBaseUnit), ...product.units.filter((unit) => !isBaseUnit(unit))];
}

/** What to send as `product_unit_id`: nothing for the base unit, the pack's id otherwise. */
export function packToSend(product: ProductRead, unitId: string): string | undefined {
  const unit = product.units.find((one) => one.id === unitId);
  return unit && !isBaseUnit(unit) ? unit.id : undefined;
}

export function newId(): string {
  return crypto.randomUUID();
}
