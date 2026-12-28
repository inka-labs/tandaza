// Turning the API's values into what a person reads. Money and quantities arrive as decimal text
// and are formatted as text: nothing here makes a number out of them, so nothing here can round.

const MINUS = "\u2212"; // a real minus sign, the width of a digit

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function split(value: string): { negative: boolean; whole: string; fraction: string } {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const [whole = "0", fraction = ""] = trimmed.replace(/^[-+]/, "").split(".");
  return { negative, whole: whole || "0", fraction };
}

/** "5568.00" becomes "5,568.00"; "-4000.5" becomes "−4,000.50". Always two decimal places. */
export function formatMoney(value: string): string {
  const { negative, whole, fraction } = split(value);
  const cents = `${fraction}00`.slice(0, 2);
  const isZero = /^0*$/.test(whole) && /^0*$/.test(cents);
  return `${negative && !isZero ? MINUS : ""}${group(whole)}.${cents}`;
}

/** "120.000" becomes "120"; "2.500" becomes "2.5"; "1294.000" becomes "1,294". */
export function formatQuantity(value: string): string {
  const { negative, whole, fraction } = split(value);
  const rest = fraction.replace(/0+$/, "");
  const isZero = /^0*$/.test(whole) && rest === "";
  return `${negative && !isZero ? MINUS : ""}${group(whole)}${rest ? `.${rest}` : ""}`;
}

/** True when the decimal text is exactly one, whatever its sign: "1", "1.000", "-1.0". */
function isOne(value: string): boolean {
  const { whole, fraction } = split(value);
  return /^0*1$/.test(whole) && /^0*$/.test(fraction);
}

/**
 * A unit's name for a quantity: ("1.000", "Carton") gives "carton", ("24", "Carton") gives "cartons".
 * Unit names are the company's own words, so the plural is the ordinary English one and no more.
 */
export function unitFor(quantity: string, unit: string): string {
  const name = unit.toLowerCase();
  if (isOne(quantity)) return name;
  if (/(s|x|z|ch|sh)$/.test(name)) return `${name}es`;
  if (/[^aeiou]y$/.test(name)) return `${name.slice(0, -1)}ies`;
  return `${name}s`;
}

/** Words for a stored code: "general_trade" becomes "General trade". */
export function words(code: string): string {
  const text = code.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type Show = "time" | "date" | "both" | "long";

const formats: Record<Show, Intl.DateTimeFormatOptions> = {
  time: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  date: { day: "numeric", month: "short", year: "numeric" },
  both: { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  long: { weekday: "long", day: "numeric", month: "long", year: "numeric" },
};

/** A moment, as the clock and calendar read where the company is, not where the browser is. */
export function formatWhen(iso: string, show: Show, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { ...formats[show], timeZone }).format(new Date(iso));
}

/** Today's date (YYYY-MM-DD) where the company is. */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** A calendar date (YYYY-MM-DD) written out: "Thursday 17 December 2026". It has no time zone to convert. */
export function formatDay(day: string, show: "date" | "long" = "long"): string {
  return new Intl.DateTimeFormat("en-GB", { ...formats[show], timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00Z`))
    .replace(",", "");
}

/** The calendar date `days` after `day` (negative for before). */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The line under a large stamp: when the decision was made and by whom, e.g. "17 Dec, K. Njoroge".
 * Either part may be missing (an order cancelled before that was recorded has neither); what is
 * known is written, and nothing at all gives undefined, so the stamp simply has no second line.
 */
export function stampDetail(
  at: string | null | undefined,
  by: string | null | undefined,
  timeZone: string,
): string | undefined {
  const when = at ? formatWhen(at, "date", timeZone).replace(/ \d{4}$/, "") : null;
  const who = by ? shortName(by) : null;
  return [when, who].filter(Boolean).join(", ") || undefined;
}

const STANDINGS = { owes: "Owes", paid_ahead: "Paid ahead", nothing_owed: "Nothing owed" } as const;

/**
 * How a customer's balance stands, in words: "Owes", "Paid ahead" or "Nothing owed". The API says
 * which (`standing`), so no page reads the sign of an amount to find out.
 */
export function standingName(standing: keyof typeof STANDINGS): string {
  return STANDINGS[standing];
}

/** "Kamau Njoroge" becomes "K. Njoroge": how a name is written on a stamp. */
export function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  const last = parts.at(-1) ?? "";
  const first = parts[0] ?? "";
  return parts.length > 1 ? `${first.charAt(0)}. ${last}` : first;
}

/** How far a time zone is ahead of UTC at one instant, in minutes. */
function offsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((one) => one.type === type)?.value ?? 0);
  const asIfUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  return Math.round((asIfUtc - instant.getTime()) / 60_000);
}

/**
 * What a <DateTimeInput> holds ("2026-12-17T14:30", the clock where the company is) as the instant
 * the API takes. Undefined when the field is empty or half filled.
 */
export function momentFromInput(value: string, timeZone: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return undefined;
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0] = match.slice(1).map(Number);
  const asIfUtc = Date.UTC(year, month - 1, day, hour, minute);
  // The zone's offset depends on the instant (daylight saving), so find it, then find it again at
  // the instant the first answer gives.
  const first = asIfUtc - offsetMinutes(new Date(asIfUtc), timeZone) * 60_000;
  return new Date(asIfUtc - offsetMinutes(new Date(first), timeZone) * 60_000).toISOString();
}

/** An instant from the API as the text a <DateTimeInput> shows: the clock where the company is. */
export function inputFromMoment(iso: string, timeZone: string): string {
  const instant = new Date(iso);
  return new Date(instant.getTime() + offsetMinutes(instant, timeZone) * 60_000).toISOString().slice(0, 16);
}
