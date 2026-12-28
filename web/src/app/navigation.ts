import type { NavItem, NavSection } from "@/api/generated/model";

export interface Place {
  /** The section of the menu the address belongs to, if any. */
  section: NavSection | null;
  /** The menu's own page the address is, or is under. Null for a page reached from a button. */
  item: NavItem | null;
}

/**
 * Where an address sits in the menu the API gave this person. `/orders/123` is under the Orders
 * page; `/balances/invoices` is the Unpaid invoices page and not the Customer balances page whose
 * path it starts with, so the longest matching path wins.
 */
export function locate(sections: NavSection[], pathname: string): Place {
  let found: { section: NavSection; item: NavItem } | null = null;
  for (const section of sections) {
    for (const item of section.items) {
      const under =
        item.path === "/" ? pathname === "/" : pathname === item.path || pathname.startsWith(`${item.path}/`);
      if (under && (!found || item.path.length > found.item.path.length)) found = { section, item };
    }
  }
  if (found) return found;
  // A page reached from a button and not from the menu (/inventory/receive) belongs to the section
  // whose pages share the first part of its address. A page that is in no section's part of the
  // address space (/account, /search) belongs to none: the bar marks nothing and no tabs show.
  const first = pathname.split("/")[1];
  const section = first
    ? sections.find((one) => one.items.some((item) => item.path.split("/")[1] === first))
    : undefined;
  return { section: section ?? null, item: null };
}
