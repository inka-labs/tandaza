// The foot of the day's page: what was sold, less what has been collected against it, is what is out
// on credit. Every figure comes from the API; nothing is added or subtracted here.

import type { DayFigures } from "@/api/generated/model";
import { cn, Money } from "@/ui";

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

interface FigureProps {
  label: string;
  value: string;
  note: string;
  /** The result of the sum: ruled off underneath, as a total is in a ledger. */
  total?: boolean;
}

function Figure({ label, value, note, total = false }: FigureProps) {
  return (
    <div className="flex items-baseline justify-between gap-4 sm:block sm:min-w-0 sm:flex-1">
      <dt className="font-bold">
        {label}
        <span className="block text-sm font-normal text-ink-2 sm:hidden">{note}</span>
      </dt>
      <dd>
        <Money
          value={value}
          className={cn(
            "text-xl font-semibold sm:text-2xl",
            total && "border-b-[3px] border-double border-ink pb-0.5",
          )}
        />
        <span className="hidden text-sm text-ink-2 sm:mt-1 sm:block">{note}</span>
      </dd>
    </div>
  );
}

function Sign({ children }: { children: string }) {
  return (
    <span aria-hidden="true" className="mt-6 hidden text-2xl leading-none font-bold text-ink-2 sm:block">
      {children}
    </span>
  );
}

export function DayTotals({ day, isToday }: { day: DayFigures; isToday: boolean }) {
  const these = isToday ? "today's" : "the day's";
  return (
    <section
      aria-label="The day's total"
      className="mt-4 rounded-lg border border-rule bg-page px-5 pt-4 pb-4"
    >
      <p className="sr-only">Sold, less collected, is what is out on credit.</p>
      <dl className="flex flex-col gap-3 border-t-[3px] border-double border-ink pt-3 sm:flex-row sm:items-start sm:gap-5">
        <Figure
          label="Sold"
          value={day.sold}
          note={`${count(day.orders, "order", "orders")} ${day.vans === 1 ? "from" : "across"} ${count(day.vans, "van or store", "vans and stores")}`}
        />
        <Sign>−</Sign>
        <Figure label="Collected" value={day.collected} note={`paid so far against ${these} orders`} />
        <Sign>=</Sign>
        <Figure
          label="Out on credit"
          value={day.out_on_credit}
          note={`still owed on ${these} orders`}
          total
        />
      </dl>
      <p className="mt-4 text-sm text-ink-2">
        {day.sold_yesterday_by_now !== null ? (
          <>
            By this time yesterday <Money value={day.sold_yesterday_by_now} /> had been sold.{" "}
          </>
        ) : null}
        Payments received {isToday ? "today" : "that day"}, for these orders or older ones:{" "}
        <Money value={day.payments_received} /> in {count(day.payments, "payment", "payments")}.
      </p>
    </section>
  );
}
