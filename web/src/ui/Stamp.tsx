// Status as a rubber stamp: the signature of the whole product. A document's state is always shown
// this way and never any other: the word in capitals inside an outline, in that state's ink, with
// the page showing through.

import { type Content, cn } from "@/ui/cn";

export type StampTone =
  /** An order confirmed: violet. */
  | "confirmed"
  /** A payment confirmed by accounts: green. */
  | "settled"
  /** Refused: red. */
  | "rejected"
  /** Stock running low: red. */
  | "low"
  /** Not decided yet (a draft, a payment waiting for accounts): a dashed outline. */
  | "pending"
  /** Withdrawn (a cancelled order): struck through. */
  | "void";

const inks: Record<StampTone, string> = {
  confirmed: "border-ink-violet text-ink-violet",
  settled: "border-ink-green text-ink-green",
  rejected: "border-ink-red text-ink-red",
  low: "border-ink-red text-ink-red",
  pending: "border-dashed border-ink-2 text-ink-2",
  void: "border-ink-2 text-ink-2 line-through",
};

interface StampProps {
  tone: StampTone;
  /** "sm" in lists, set straight. "lg" on a document's own page: turned, with who and when. */
  size?: "sm" | "lg";
  /** Under a large stamp: the date and who stamped it, e.g. "17 Dec, K. Njoroge". */
  detail?: Content;
  /** Play the press-in once. Set it when the user has just made the decision the stamp records. */
  landing?: boolean;
  className?: string;
  /** The word, in ordinary case ("Confirmed"). It is shown in capitals but read out as written. */
  children: Content;
}

export function Stamp({ tone, size = "sm", detail, landing = false, className, children }: StampProps) {
  if (size === "lg") {
    return (
      <span
        className={cn(
          // Turned two degrees: the one thing on any screen that is not set straight.
          "inline-flex -rotate-2 flex-col items-center gap-0.5 rounded-md border-[3px] px-5 py-2",
          "outline outline-1 -outline-offset-[6px] outline-current",
          inks[tone],
          landing && "animate-stamp",
          className,
        )}
      >
        <span className="text-3xl leading-tight font-extrabold tracking-[0.14em] uppercase">{children}</span>
        {detail ? (
          <span className="num text-sm font-extrabold tracking-[0.12em] uppercase no-underline">
            {detail}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-sm border-[1.5px] px-2",
        "text-xs font-bold tracking-[0.1em] whitespace-nowrap uppercase",
        inks[tone],
        landing && "animate-stamp",
        className,
      )}
    >
      {children}
    </span>
  );
}

export interface StampFor {
  tone: StampTone;
  label: string;
}

/** The stamp for an order's status. */
export function orderStamp(status: string): StampFor {
  switch (status) {
    case "confirmed":
      return { tone: "confirmed", label: "Confirmed" };
    case "cancelled":
      return { tone: "void", label: "Cancelled" };
    default:
      return { tone: "pending", label: "Draft" };
  }
}

/** The stamp for a payment's status. */
export function paymentStamp(status: string): StampFor {
  switch (status) {
    case "confirmed":
      return { tone: "settled", label: "Confirmed" };
    case "rejected":
      return { tone: "rejected", label: "Rejected" };
    default:
      return { tone: "pending", label: "Waiting" };
  }
}
