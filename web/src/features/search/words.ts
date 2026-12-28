/** How many rows each panel shows. The footer link leads to the full, paged list. */
export const PANEL_ROWS = 5;

/** The kinds of record the page looks through, in the order their panels appear. */
export const KINDS = {
  orders: { title: "Orders", noun: "orders", list: "/orders", permission: "orders.view" },
  customers: { title: "Customers", noun: "customers", list: "/customers", permission: "customers.view" },
  products: { title: "Products", noun: "products", list: "/catalog/products", permission: "catalog.view" },
} as const;

export type Kind = keyof typeof KINDS;

/** The list a panel's footer link opens, filtered by the same text. */
export function listAddress(kind: Kind, q: string): string {
  // Customers and products open on the ones in use; the search counted the switched-off ones too.
  const all = kind === "orders" ? "" : "&state=all";
  return `${KINDS[kind].list}?q=${encodeURIComponent(q)}${all}`;
}
