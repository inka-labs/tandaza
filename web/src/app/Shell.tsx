// The frame every signed-in page sits in: the carbon bar across the top with the sections of the
// menu, the search field, "New sale" and the person; under it, the pages of the section in view.
// The menu comes from the API, so each role sees its own.

import { ChevronDown, Menu as MenuIcon, Search, X } from "lucide-react";
import { Dialog as Sheet } from "radix-ui";
import { type FormEvent, Suspense, useEffect, useId, useRef, useState } from "react";
import { Link, Outlet, ScrollRestoration, useLocation, useNavigate, useSearchParams } from "react-router";
import type { NavItem, NavSection } from "@/api/generated/model";
import { locate, type Place } from "@/app/navigation";
import { SEARCH_LENGTH, searchFromParam, useCan, useSession, useSessionContext } from "@/lib";
import { cn, LinkButton, Menu, notify, Skeleton } from "@/ui";

/** The same width and gutters as <Page>, so the bar lines up with what is under it. */
const WIDTH = "mx-auto w-full max-w-[1440px] px-4 sm:px-6";

export function Shell() {
  const { tenant, navigation } = useSession();
  const can = useCan();
  const { pathname } = useLocation();
  const place = locate(navigation, pathname);
  // The search page looks through orders, customers and products; a role that may see none of
  // them has nothing to search.
  const searchable = can("orders.view") || can("customers.view") || can("catalog.view");

  return (
    <div className="flex min-h-dvh flex-col">
      {/* A plain link to the page's <main>: the browser moves the keyboard's place there by itself. */}
      <a
        href="#page"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-page focus:px-4 focus:py-2 focus:font-semibold focus:text-carbon focus:shadow-float focus:outline-copy-yellow"
      >
        Skip to the page
      </a>

      <header className="on-carbon sticky top-0 z-30 bg-carbon text-white">
        {/* At least this tall: a company or a person with a very long name gets a taller bar, not a cut name. */}
        <div className={cn(WIDTH, "flex min-h-14 items-center gap-2 sm:min-h-16 sm:gap-3")}>
          <Link
            to="/"
            className="rounded-sm text-xl font-extrabold tracking-[0.01em] text-white no-underline"
          >
            Tandaza
          </Link>
          {/* Once the search field has given what it can, this gives way, onto more lines: it is never cut. */}
          <span className="my-1 ml-1 hidden max-w-56 min-w-20 shrink border-l border-carbon-line pr-1 pl-4 text-sm leading-tight wrap-anywhere text-carbon-soft xl:block">
            {tenant.name}
          </span>

          <nav aria-label="Sections" className="ml-2 hidden self-stretch bar:flex">
            {navigation.map((section) => (
              <SectionLink key={section.key} section={section} place={place} />
            ))}
          </nav>

          <span className="flex-1" />

          {/* The first to give way when the bar is full, but never narrower than its own hint needs. */}
          {searchable ? (
            <SearchForm tone="carbon" className="hidden w-64 min-w-60 shrink-[100] md:block" />
          ) : null}
          {can("orders.create") ? (
            <LinkButton to="/orders/new" variant="on-carbon">
              New sale
            </LinkButton>
          ) : null}
          <PersonMenu />
          <AllPages sections={navigation} place={place} searchable={searchable} company={tenant.name} />
        </div>
      </header>

      {place.section && place.section.items.length > 1 ? (
        <SectionPages section={place.section} current={place.item} />
      ) : null}

      <main id="page" tabIndex={-1} className="flex-1 focus:outline-none">
        <Suspense fallback={<PageOpening />}>
          <Outlet />
        </Suspense>
      </main>
      <ScrollRestoration />
    </div>
  );
}

/** The pages of the section in view, as a row of tabs under the bar. */
function SectionPages({ section, current }: { section: NavSection; current: NavItem | null }) {
  const inView = useRef<HTMLAnchorElement>(null);
  // On a phone a section's tabs can be wider than the screen, and the row scrolls sideways. The tab
  // of the page in view is brought into it, so the one name that says where the person is is whole.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run again when the page in view changes, which is what moves the tab.
  useEffect(() => {
    inView.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);
  return (
    <nav aria-label={`${section.label} pages`} className="border-b border-rule bg-page">
      <div className={WIDTH}>
        <ul className="-mx-2.5 flex gap-1 overflow-x-auto">
          {section.items.map((item) => (
            <li key={item.key} className="shrink-0">
              <Link
                ref={item === current ? inView : undefined}
                to={item.path}
                aria-current={item === current ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center border-b-2 border-transparent px-2.5 font-semibold text-ink-2 no-underline",
                  "-outline-offset-2 transition-colors duration-150 ease-out hover:text-ink",
                  "aria-[current]:border-carbon aria-[current]:text-ink",
                )}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

function SectionLink({ section, place }: { section: NavSection; place: Place }) {
  const first = section.items[0];
  if (!first) return null;
  const current = place.section === section;
  return (
    <Link
      to={first.path}
      // "page" when this link is the page in view; "true" when the page in view is elsewhere in its section.
      aria-current={current ? (place.item === first ? "page" : "true") : undefined}
      className={cn(
        "flex items-center border-y-[3px] border-transparent px-2 font-semibold whitespace-nowrap text-carbon-soft no-underline",
        "-outline-offset-4 transition-colors duration-150 ease-out hover:text-white",
        "aria-[current]:border-b-white aria-[current]:text-white",
      )}
    >
      {section.label}
    </Link>
  );
}

interface SearchFormProps {
  /** Which ground it sits on: the carbon bar, or a white page. */
  tone: "carbon" | "page";
  className?: string;
  /** Called after a search is sent, e.g. to close the panel the field is in. */
  onSent?: () => void;
}

/** One box that looks through orders, customers and products. The results are a page of their own. */
function SearchForm({ tone, className, onSent }: SearchFormProps) {
  const id = useId();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  // What the results page is searching for, read as that page reads it: a text in the address that
  // is longer than the API takes is no search, there and here.
  const shown = pathname === "/search" ? searchFromParam(params.get("q")).trim() : "";
  const [text, setText] = useState(shown);

  // On the results page the box shows what was searched for; anywhere else it starts empty.
  useEffect(() => setText(shown), [shown]);

  function send(event: FormEvent) {
    event.preventDefault();
    const query = text.trim();
    if (!query) return;
    void navigate(`/search?q=${encodeURIComponent(query)}`);
    onSent?.();
  }

  return (
    <search className={className}>
      <form onSubmit={send} className="relative">
        <label htmlFor={id} className="sr-only">
          Search orders, customers and products
        </label>
        <Search
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2",
            tone === "carbon" ? "text-carbon-soft" : "text-ink-2",
          )}
        />
        <input
          id={id}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Order, customer or product"
          enterKeyHint="search"
          // The longest search the API takes: the field stops there instead of the search being refused.
          maxLength={SEARCH_LENGTH}
          className={cn(
            "h-10 w-full rounded-md border pr-3 pl-9 text-sm transition-colors duration-150 ease-out",
            tone === "carbon"
              ? "border-carbon-line bg-carbon-field text-white placeholder:text-carbon-soft hover:border-carbon-soft"
              : "border-edge bg-page text-ink placeholder:text-ink-2 hover:border-ink-2",
          )}
        />
      </form>
    </search>
  );
}

function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return `${parts[0]?.charAt(0) ?? ""}${parts.length > 1 ? (parts.at(-1)?.charAt(0) ?? "") : ""}`.toUpperCase();
}

/** Who is signed in, with the way to their own account and the way out. */
function PersonMenu() {
  const { user, role, tenant } = useSession();
  const { signOut } = useSessionContext();
  const navigate = useNavigate();

  async function leave() {
    try {
      await signOut();
      // Start the next person at the front page, not on whatever this person had open.
      void navigate("/");
    } catch (error) {
      notify.problem(error);
    }
  }

  return (
    <Menu
      trigger={
        <button
          type="button"
          className="my-1 flex min-h-10 shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors duration-150 ease-out hover:bg-carbon-field wide:px-2.5"
        >
          <span
            aria-hidden="true"
            className="grid size-8 place-items-center rounded-full bg-carbon-field text-sm font-bold wide:hidden"
          >
            {initials(user.full_name)}
          </span>
          {/* Both in full, on a second line if need be. The menu under this button says them again with the email. */}
          <span className="sr-only wide:not-sr-only wide:block wide:max-w-40 wide:wrap-anywhere">
            <span className="block text-sm leading-tight font-bold">{user.full_name}</span>
            <span className="block text-xs leading-tight text-carbon-soft">{role.name}</span>
          </span>
          <ChevronDown aria-hidden="true" className="hidden size-4 text-carbon-soft wide:block" />
        </button>
      }
      heading={
        <>
          <span className="block font-semibold text-ink">{user.full_name}</span>
          <span className="block">{user.email}</span>
          <span className="block">
            {role.name} at {tenant.name}
          </span>
        </>
      }
      items={[
        { label: "Your account", onSelect: () => void navigate("/account") },
        { label: "Sign out", onSelect: () => void leave() },
      ]}
    />
  );
}

interface AllPagesProps {
  sections: NavSection[];
  place: Place;
  searchable: boolean;
  company: string;
}

/**
 * Every page of the menu in one panel, for screens too narrow to hold the sections in the bar.
 * Each page is one tap away here, where the bar's sections would take two.
 */
function AllPages({ sections, place, searchable, company }: AllPagesProps) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet.Root open={open} onOpenChange={setOpen}>
      <Sheet.Trigger
        aria-label="Menu"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-md transition-colors duration-150 ease-out hover:bg-carbon-field bar:hidden"
      >
        <MenuIcon aria-hidden="true" className="size-5" />
      </Sheet.Trigger>
      <Sheet.Portal>
        <Sheet.Overlay className="fixed inset-0 z-40 bg-carbon-deep/45" />
        <Sheet.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-80 max-w-full flex-col overflow-y-auto bg-page shadow-float"
        >
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-rule pr-2 pl-4 sm:h-16">
            <Sheet.Title className="text-lg font-bold">Menu</Sheet.Title>
            <Sheet.Close
              aria-label="Close the menu"
              className="inline-flex size-10 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink"
            >
              <X aria-hidden="true" className="size-5" />
            </Sheet.Close>
          </div>
          {searchable ? (
            <SearchForm tone="page" className="px-4 pt-4 md:hidden" onSent={() => setOpen(false)} />
          ) : null}
          <nav aria-label="All pages" className="flex-1 px-2 py-3">
            {sections.map((section) => (
              <div key={section.key} className="not-first:mt-3">
                {section.items.length > 1 ? (
                  <p aria-hidden="true" className="px-3 pb-1 text-sm font-bold text-ink-2">
                    {section.label}
                  </p>
                ) : null}
                <ul aria-label={section.label}>
                  {section.items.map((item) => (
                    <li key={item.key}>
                      <Link
                        to={item.path}
                        onClick={() => setOpen(false)}
                        aria-current={item === place.item ? "page" : undefined}
                        className="flex min-h-11 items-center rounded-md px-3 font-semibold text-ink no-underline hover:bg-hover aria-[current]:bg-carbon-wash aria-[current]:text-carbon"
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <p className="border-t border-rule px-5 py-4 text-sm text-ink-2">{company}</p>
        </Sheet.Content>
      </Sheet.Portal>
    </Sheet.Root>
  );
}

/** Stands in for a screen while its code is fetched, the first time an area is opened. */
function PageOpening() {
  return (
    <div className={cn(WIDTH, "pt-6")}>
      <p className="sr-only" role="status">
        Loading
      </p>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="mt-6 h-64 w-full rounded-lg" />
    </div>
  );
}
