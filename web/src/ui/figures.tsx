// How values that are data are written: money, quantities, moments, document numbers. All in the
// mono face, so columns of them line up and a figure never changes width as it changes value.

import { Link } from "react-router";
import { formatMoney, formatQuantity, formatWhen, unitFor } from "@/lib/format";
import { useCompany } from "@/lib/session";
import { type Content, cn } from "@/ui/cn";

/** An amount of money, e.g. `5,568.00`. The currency is named once per table or panel, not here. */
export function Money({ value, className }: { value: string; className?: string }) {
  return <span className={cn("num", className)}>{formatMoney(value)}</span>;
}

interface QuantityProps {
  value: string;
  /** The unit's name as the company wrote it ("Packet"); shown in words after the figure. */
  unit?: string | undefined;
  className?: string;
}

/** A quantity, e.g. `120` or `120 packets`. */
export function Quantity({ value, unit, className }: QuantityProps) {
  return (
    <span className={cn("whitespace-nowrap", className)}>
      <span className="num">{formatQuantity(value)}</span>
      {unit ? <span className="text-ink-2"> {unitFor(value, unit)}</span> : null}
    </span>
  );
}

interface WhenProps {
  /** An ISO date-time from the API. */
  value: string;
  show?: "time" | "date" | "both";
  className?: string;
}

/** A moment, as the clock reads where the company is. */
export function When({ value, show = "both", className }: WhenProps) {
  const { timezone } = useCompany();
  return (
    <time dateTime={value} className={cn("num whitespace-nowrap", className)}>
      {formatWhen(value, show, timezone)}
    </time>
  );
}

/**
 * A document number (SO-000127, RC-000088), in serial red like the number printed on a page of the
 * book. This is the only thing that is ever this red. Put it inside a link to make it one.
 */
export function Serial({ children, className }: { children: Content; className?: string }) {
  return <span className={cn("num font-semibold whitespace-nowrap text-serial", className)}>{children}</span>;
}

interface SerialLinkProps {
  to: string;
  /**
   * Carried to the page the link opens, and not shown in the address: where the person came from,
   * `state={{ from: "/payments?status=pending" }}`, so the document's "back" returns to the list as
   * they left it.
   */
  state?: unknown;
  children: Content;
}

/**
 * A document number that leads to the document: the number in a list of orders, an invoice on a
 * statement. One look everywhere, so it is never written by hand.
 */
export function SerialLink({ to, state, children }: SerialLinkProps) {
  return (
    <Link
      to={to}
      state={state}
      className="rounded-sm underline decoration-serial/35 underline-offset-4 hover:decoration-serial"
    >
      <Serial>{children}</Serial>
    </Link>
  );
}
