import { describe, expect, it } from "vitest";
import { currencyLabel, isDay, isId, oneOf, pageFromParam, SEARCH_LENGTH, searchFromParam } from "@/lib";

describe("what is read from the address is checked before it is sent", () => {
  it("takes a day only when it is a real date the API serves", () => {
    // The first and the last are the API's own first and last day.
    for (const day of ["2000-01-01", "2026-12-25", "2028-02-29", "2200-01-01"]) expect(isDay(day)).toBe(true);
    for (const text of [
      "abc",
      "",
      "2026-13-01", // no thirteenth month
      "2026-06-31", // June has thirty days
      "2027-02-29", // not a leap year
      "2026-00-10",
      "2026-1-5", // not written in full
      "1999-12-31", // the day before the API's first
      "2200-01-02", // the day after its last
      "2200-12-31",
      "2201-01-01",
      "2026-12-25T10:00", // a moment, not a day
      " 2026-12-25",
    ]) {
      expect(isDay(text), text).toBe(false);
    }
    expect(isDay(undefined)).toBe(false);
    expect(isDay(null)).toBe(false);
  });

  it("takes an id only when it has the shape of one", () => {
    expect(isId("0199a6e1-7d2b-7c11-8f37-0a1b2c3d4e5f")).toBe(true);
    expect(isId("0199a6e1-7d2b-7c11-8f37")).toBe(false);
    expect(isId("abc")).toBe(false);
    expect(isId(null)).toBe(false);
  });

  it("takes a word only when it is one of those a filter has", () => {
    const status = oneOf(["draft", "confirmed"]);
    expect(status("draft")).toBe(true);
    for (const text of ["", "Draft", "drafts", "cancelled"]) expect(status(text), text).toBe(false);
  });

  it("takes a search text only when it is no longer than the API takes", () => {
    expect(searchFromParam("faraja")).toBe("faraja");
    expect(searchFromParam("x".repeat(SEARCH_LENGTH))).toHaveLength(100);
    expect(searchFromParam("x".repeat(SEARCH_LENGTH + 1))).toBe("");
    expect(searchFromParam(null)).toBe("");
  });

  it("reads a page number, and falls back to the first page for anything else", () => {
    expect(pageFromParam("3")).toBe(3);
    expect(pageFromParam(null)).toBe(1);
    for (const text of ["", "abc", "0", "-4", "NaN"]) expect(pageFromParam(text), text).toBe(1);
    // Held under the largest offset the API serves, whatever is typed.
    expect(pageFromParam("99999999999999999999", 25)).toBe(400_000);
    expect(pageFromParam("99999999999999999999", 10)).toBe(1_000_000);
  });
});

describe("a currency's short name", () => {
  it("is the one people write, or the code when there is none", () => {
    expect(currencyLabel("KES")).toBe("KSh");
    expect(currencyLabel("UGX")).toBe("USh");
    expect(currencyLabel("TZS")).toBe("TSh");
    expect(currencyLabel("USD")).toBe("USD");
  });
});
