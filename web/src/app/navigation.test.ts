import { describe, expect, it } from "vitest";
import { locate } from "@/app/navigation";
import { makeSession } from "@/test/app";

const menu = makeSession().navigation;

describe("where an address sits in the menu", () => {
  it("finds the page an address is, or is under", () => {
    expect(locate(menu, "/").item?.key).toBe("today");
    expect(locate(menu, "/customers/123/edit").item?.key).toBe("customers");
    expect(locate(menu, "/customers/123/edit").section?.key).toBe("sales");
  });

  it("prefers the longest matching page: unpaid invoices is not customer balances", () => {
    expect(locate(menu, "/balances/invoices").item?.key).toBe("open_invoices");
    expect(locate(menu, "/balances/customers/9").item?.key).toBe("balances");
  });

  it("does not take /ordersomething for a page under /orders", () => {
    expect(locate(menu, "/orders-archive").item).toBeNull();
  });

  it("puts a page reached from a button in the section its address starts like", () => {
    const place = locate(menu, "/payments-none");
    expect(place.section).toBeNull();
    const section = [
      ...menu,
      {
        key: "inventory",
        label: "Inventory",
        items: [{ key: "stock", label: "Stock", path: "/inventory/balances" }],
      },
    ];
    expect(locate(section, "/inventory/receive")).toMatchObject({
      section: { key: "inventory" },
      item: null,
    });
  });

  it("finds nothing for an address outside the menu", () => {
    expect(locate(menu, "/search")).toEqual({ section: null, item: null });
  });
});
