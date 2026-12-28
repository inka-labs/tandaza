// The frame every page is built in: its heading, its panels, and what it shows when there is
// nothing to show or something has gone wrong.

import { ArrowLeft, RotateCw, SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ApiError } from "@/api/http";
import { Button, LinkButton } from "@/ui/Button";
import { type Content, cn } from "@/ui/cn";

interface PageProps {
  /** The page's name: its h1 and the browser tab's title. */
  title: string;
  /**
   * What the h1 shows when it is more than the plain title: a document's own page writes its number
   * in serial red, `heading={<>Payment <Serial>RC-000088</Serial></>}`, and keeps `title` as the text.
   */
  heading?: Content;
  /** A quiet line beside the title: the date, "Amounts in KSh", a count. */
  meta?: Content;
  /** The page's own actions, on the right. The primary one, if any, first. */
  actions?: Content;
  /** Where this page came from, for pages reached from a list. */
  back?: { to: string; label: string };
  /** "form" keeps a form to a readable width; "wide" (the default) is for lists and documents. */
  width?: "wide" | "form";
  children: Content;
}

export function Page({ title, heading: shown, meta, actions, back, width = "wide", children }: PageProps) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = `${title} · Tandaza`;
  }, [title]);

  // Move focus to the heading when a page opens, so the keyboard and screen readers start at the
  // top of the new page and not wherever the last one left them. Once only: a title that arrives
  // later (a customer's name, once loaded) must not pull the focus back from where it has gone.
  // A layout effect, so it is done before any ordinary effect runs: something on the page that
  // wants the keyboard as it opens (`<SearchBox focusOnOpen>`) takes it after this, and keeps it.
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  // A control that leaves the page while it has the keyboard (the Confirm button of an order just
  // confirmed, a row's Remove once the row is gone) leaves the browser's focus on nothing, and the
  // next Tab starts from the top of the window. Bring the keyboard to the heading instead, where a
  // page's keyboard starts. Not while a dialog is open: it keeps the keyboard inside itself.
  useEffect(() => {
    let held: Element | null = document.activeElement;
    let waiting = 0;
    const nowhere = () => document.activeElement === null || document.activeElement === document.body;
    const note = () => {
      held = document.activeElement;
    };
    // A moment later, not at once: a menu, a picker or a dialog that is closing gives the keyboard
    // back to whatever opened it just after it has gone, and that must not be answered first.
    const settle = () => {
      waiting = 0;
      if (!nowhere() || held === null || held === document.body || held.isConnected) return;
      if (document.querySelector('[role="dialog"]')) return;
      heading.current?.focus({ preventScroll: true });
    };
    const observer = new MutationObserver(() => {
      if (waiting === 0 && nowhere()) waiting = window.setTimeout(settle, 100);
    });
    document.addEventListener("focusin", note);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", note);
      observer.disconnect();
      window.clearTimeout(waiting);
    };
  }, []);

  return (
    <div
      className={cn(
        "mx-auto w-full px-4 pt-6 pb-16 sm:px-6",
        width === "form" ? "max-w-3xl" : "max-w-[1440px]",
      )}
    >
      {back ? (
        <Link
          to={back.to}
          className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-carbon no-underline hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {back.label}
        </Link>
      ) : null}
      <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          {/* A title with no spaces in it (a long search, a pasted code) breaks instead of widening the page. */}
          <h1
            ref={heading}
            tabIndex={-1}
            className="min-w-0 text-2xl font-bold tracking-[-0.01em] wrap-anywhere"
          >
            {shown ?? title}
          </h1>
          {meta ? <p className="text-sm text-ink-2">{meta}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

interface PanelProps {
  title?: Content;
  actions?: Content;
  /** No inner padding: for a table, which brings its own. */
  flush?: boolean;
  className?: string;
  children: Content;
}

/** A white page on the paper ground. Panels sit side by side or stacked; they are never nested. */
export function Panel({ title, actions, flush = false, className, children }: PanelProps) {
  return (
    <section className={cn("overflow-hidden rounded-lg border border-rule bg-page", className)}>
      {title || actions ? (
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-2">
          {title ? <h2 className="text-lg font-bold">{title}</h2> : <span />}
          {actions ? <div className="flex items-center gap-3 text-sm">{actions}</div> : null}
        </div>
      ) : null}
      <div className={flush ? undefined : "p-4"}>{children}</div>
    </section>
  );
}

interface FilterBarProps {
  /** The search box, which stays in view at every width. */
  search?: Content;
  /** How many of the filters are set, so a narrow screen can say so while they are folded away. */
  active?: number;
  className?: string;
  /** The other filters: selects, dates, pickers, each in a <Field> for its label. */
  children?: Content;
}

/**
 * The row of filters above a list. Controls keep their natural width. On a narrow screen the search
 * box stays and the rest fold away behind a "Filters" button, so the list is not pushed off the screen.
 */
export function FilterBar({ search, active = 0, className, children }: FilterBarProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("mb-4 flex flex-wrap items-end gap-3", className)}>
      {search}
      {children ? (
        <>
          <Button
            className="md:hidden"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((now) => !now)}
            icon={<SlidersHorizontal aria-hidden="true" className="size-4" />}
          >
            {active > 0 ? `Filters (${active})` : "Filters"}
          </Button>
          {/* On a wide screen this wrapper is not a box at all, and its controls sit in the row above. */}
          <div
            id={id}
            className={cn(
              "md:contents max-md:w-full max-md:flex-wrap max-md:items-end max-md:gap-3",
              open ? "max-md:flex" : "max-md:hidden",
            )}
          >
            {children}
          </div>
        </>
      ) : null}
    </div>
  );
}

interface EmptyProps {
  /** What is not here yet: "No orders yet". */
  title: string;
  /** What belongs here and how the first one arrives. */
  children?: Content;
  action?: Content;
}

/** What a list shows when it has nothing: what belongs here, and how to add the first one. */
export function Empty({ title, children, action }: EmptyProps) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-2 px-4 py-12 text-center">
      <p className="text-lg font-bold">{title}</p>
      {children ? <p className="text-ink-2">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** A sentence for something that failed, in the API's words when it gave any. */
export function problemText(error: unknown): string {
  if (error instanceof ApiError) return error.detail;
  return "Something went wrong. Try again, and if it keeps happening, reload the page.";
}

interface ProblemProps {
  error: unknown;
  /** Asks again. Always give it: the block leaves the button out when asking again cannot help. */
  onRetry?: (() => void) | undefined;
  /**
   * What could not be loaded, said before the API's sentence, where the page shows more than this
   * one thing and the API's words alone would not say which: "The categories could not be loaded."
   */
  what?: string;
  /** One line at the size of a field's message, for inside a form: a select whose choices did not load. */
  small?: boolean;
  className?: string;
}

/**
 * Something could not be loaded: what the API said, and a way to try again. The way to try again is
 * left out when the API refused the request (a 4xx): the same request would be refused the same way,
 * and a button that cannot work is not shown. No page draws a "Try again" of its own.
 */
export function Problem({ error, onRetry, what, small = false, className }: ProblemProps) {
  const refused = error instanceof ApiError && error.refused;
  return (
    <div
      role="alert"
      className={cn(
        small
          ? "flex flex-wrap items-center gap-x-3 gap-y-2"
          : "mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-10 text-center",
        className,
      )}
    >
      <p className={cn("text-ink-red", small ? "text-sm font-medium" : "font-semibold")}>
        {what ? `${what} ` : null}
        {problemText(error)}
      </p>
      {onRetry && !refused ? (
        <Button size="sm" onClick={onRetry} icon={<RotateCw aria-hidden="true" className="size-4" />}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Something true about what is on the page that the person should know before they act, and that is
 * not a failure: no price list is the default, this role cannot be changed and why. A ruled box in
 * plain ink at the top of the page, or above the panel it is about (never inside a panel: boxes are
 * not nested). A refusal is `<Refusal>`; something that could not be loaded is `<Problem>`.
 */
export function Notice({ children, className }: { children: Content; className?: string }) {
  return (
    <div role="note" className={cn("mb-5 rounded-lg border border-rule bg-page px-4 py-3", className)}>
      {children}
    </div>
  );
}

export interface Sum {
  /** What the figure is, with its currency: "Total (KSh)". */
  label: string;
  /**
   * The figure as the API gave it, usually a <Money>. Leave it out while there is none yet (a sale
   * that has not been priced): the line shows a dash, and a total is not ruled off until it is one.
   */
  value?: Content | undefined;
  /** The figure the others lead to. Set heavier and ruled off, as a total is in a book. */
  total?: boolean;
}

/**
 * The figures that close a document, one to a line with the figure at the right: subtotal, tax,
 * total. The page adds nothing up: every value is a field of the API's.
 */
export function Sums({ items, className }: { items: Sum[]; className?: string }) {
  return (
    <dl className={cn("flex max-w-sm flex-col gap-1", className)}>
      {items.map((item) => {
        const waiting = item.value === undefined || item.value === null;
        return (
          <div key={item.label} className="flex items-baseline justify-between gap-6">
            <dt className="text-ink-2">{item.label}</dt>
            <dd
              className={cn(
                item.total ? "text-lg font-bold" : "font-medium",
                item.total && !waiting && "border-b-[3px] border-double border-ink pb-0.5",
                waiting && "text-ink-2",
              )}
            >
              {waiting ? (
                <>
                  <span aria-hidden="true" className="num">
                    {"\u2014"}
                  </span>
                  <span className="sr-only">Not yet known</span>
                </>
              ) : (
                item.value
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** A pulsing bar standing in for text that is on its way. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("block h-4 animate-pulse rounded-sm bg-rule", className)} />;
}

interface FactsProps {
  /** How many columns on a wide screen. One column on a phone whatever is asked. */
  columns?: 1 | 2 | 3;
  children: Content;
}

/** A record's details, as labels with their values. Fill it with <Fact>. */
export function Facts({ columns = 2, children }: FactsProps) {
  return (
    <dl
      className={cn(
        "grid gap-x-8 gap-y-4",
        columns === 2 && "sm:grid-cols-2",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3",
      )}
    >
      {children}
    </dl>
  );
}

/** One detail of a record. With nothing inside, it says "Not set", so an empty value is never a blank. */
export function Fact({ label, children }: { label: string; children?: Content }) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div className="min-w-0">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className={cn("break-words", empty ? "text-ink-2" : "font-medium")}>
        {empty ? "Not set" : children}
      </dd>
    </div>
  );
}

interface NotFoundPageProps {
  /** What could not be found: "Customer not found". */
  title?: string;
  /** Where to go instead, when the page belongs to a list. */
  back?: { to: string; label: string };
  children?: Content;
}

/**
 * For an address with nothing behind it: an unknown path, or a record the API answers 404 for
 * (it does that for another company's records too, so say "not found", never "not allowed").
 */
export function NotFoundPage({ title = "Page not found", back, children }: NotFoundPageProps) {
  return (
    <Page title={title} {...(back ? { back } : {})}>
      <p className="mb-5 max-w-[60ch] text-ink-2">
        {children ??
          "There is nothing at this address. The link may be wrong, or the record may have been removed."}
      </p>
      <LinkButton to={back?.to ?? "/"}>
        {back ? `Back to ${back.label.toLowerCase()}` : "Go to Today"}
      </LinkButton>
    </Page>
  );
}

/**
 * For a page the signed-in person's role may not open. Pages check with `useCan()` before asking the
 * API for anything, and show this in place of themselves. It is the same on every page.
 */
export function NoAccessPage() {
  return (
    <Page title="Your role cannot open this page">
      <p className="mb-5 max-w-[60ch] text-ink-2">
        If you need it for your work, ask your company's administrator to change what your role allows.
      </p>
      <LinkButton to="/">Go to Today</LinkButton>
    </Page>
  );
}

/**
 * Whether a record (a customer, a product, a van, a person) is in use or switched off. Not a stamp:
 * stamps are for what was decided about a document. A switched-off record says so in plain words.
 */
export function InUse({ active }: { active: boolean }) {
  return active ? <span>Active</span> : <span className="text-ink-2">Switched off</span>;
}
