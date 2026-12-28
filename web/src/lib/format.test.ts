import { describe, expect, it } from "vitest";
import {
  formatDay,
  formatMoney,
  formatQuantity,
  formatWhen,
  inputFromMoment,
  momentFromInput,
  shiftDay,
  shortName,
  stampDetail,
  unitFor,
  words,
} from "@/lib/format";

describe("money and quantities are written from their text, never through a number", () => {
  it("groups thousands and always shows two decimal places", () => {
    expect(formatMoney("5568.00")).toBe("5,568.00");
    expect(formatMoney("0")).toBe("0.00");
    expect(formatMoney("1234567.5")).toBe("1,234,567.50");
    expect(formatMoney("-4000.5")).toBe("\u22124,000.50");
    expect(formatMoney("-0.00")).toBe("0.00");
  });

  it("keeps every digit of a figure too large for a floating-point number", () => {
    expect(formatMoney("999999999999.99")).toBe("999,999,999,999.99");
    expect(formatMoney("90071992547409931.07")).toBe("90,071,992,547,409,931.07");
  });

  it("drops the zeros a quantity does not need", () => {
    expect(formatQuantity("120.000")).toBe("120");
    expect(formatQuantity("2.500")).toBe("2.5");
    expect(formatQuantity("1294.000")).toBe("1,294");
    expect(formatQuantity("-2.000")).toBe("\u22122");
    expect(formatQuantity("0.000")).toBe("0");
  });

  it("names the unit in the singular for exactly one", () => {
    expect(unitFor("1.000", "Carton")).toBe("carton");
    // One packet taken out is still one packet.
    expect(unitFor("-1.000", "Packet")).toBe("packet");
    expect(unitFor("-2.000", "Packet")).toBe("packets");
    expect(unitFor("24", "Carton")).toBe("cartons");
    expect(unitFor("0.500", "Box")).toBe("boxes");
    expect(unitFor("3", "Tray")).toBe("trays");
    expect(unitFor("2", "Sachet")).toBe("sachets");
  });
});

describe("dates and times are read where the company is", () => {
  it("shows a moment on the company's clock, not the browser's", () => {
    expect(formatWhen("2026-12-17T11:52:00Z", "time", "Africa/Nairobi")).toBe("14:52");
    expect(formatWhen("2026-12-17T22:30:00Z", "date", "Africa/Nairobi")).toBe("18 Dec 2026");
  });

  it("writes a calendar day out without shifting it", () => {
    expect(formatDay("2026-12-17")).toBe("Thursday 17 December 2026");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("turns a date-time field's text into the instant, and back", () => {
    expect(momentFromInput("2026-12-17T14:30", "Africa/Nairobi")).toBe("2026-12-17T11:30:00.000Z");
    expect(inputFromMoment("2026-12-17T11:30:00Z", "Africa/Nairobi")).toBe("2026-12-17T14:30");
    // A zone with daylight saving, on either side of the change.
    expect(momentFromInput("2026-07-01T09:00", "Europe/London")).toBe("2026-07-01T08:00:00.000Z");
    expect(momentFromInput("2026-12-01T09:00", "Europe/London")).toBe("2026-12-01T09:00:00.000Z");
    expect(momentFromInput("", "Africa/Nairobi")).toBeUndefined();
  });
});

describe("names and codes", () => {
  it("shortens a name the way a stamp writes it", () => {
    expect(shortName("Kamau Njoroge")).toBe("K. Njoroge");
    expect(shortName("Hassan  Ali Abdi")).toBe("H. Abdi");
    expect(shortName("Wanjiru")).toBe("Wanjiru");
  });

  it("writes the line under a large stamp from what is known", () => {
    expect(stampDetail("2026-12-17T11:52:00Z", "Kamau Njoroge", "Africa/Nairobi")).toBe("17 Dec, K. Njoroge");
    expect(stampDetail("2026-12-17T22:30:00Z", null, "Africa/Nairobi")).toBe("18 Dec");
    expect(stampDetail(null, "Hassan Abdi", "Africa/Nairobi")).toBe("H. Abdi");
    expect(stampDetail(null, undefined, "Africa/Nairobi")).toBeUndefined();
  });

  it("writes a stored code in words", () => {
    expect(words("general_trade")).toBe("General trade");
  });
});
