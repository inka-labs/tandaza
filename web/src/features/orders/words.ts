import { OrderStatus, WarehouseKind } from "@/api/generated/model";

/** The statuses an order can be filtered by, in the order they are offered. */
export const STATUSES: { value: OrderStatus; label: string }[] = [
  { value: OrderStatus.draft, label: "Draft" },
  { value: OrderStatus.confirmed, label: "Confirmed" },
  { value: OrderStatus.cancelled, label: "Cancelled" },
];

/** What a warehouse is, in the trade's words. */
export function placeKind(kind: WarehouseKind): string {
  return kind === WarehouseKind.van ? "van" : "warehouse";
}

/** "Van 1 (van)": how a place goods are sold from is written in a choice. */
export function placeName(place: { name: string; kind: WarehouseKind }): string {
  return `${place.name} (${placeKind(place.kind)})`;
}
