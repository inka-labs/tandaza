// The front page: how the day stands, and what is waiting. One request gives each role its own
// version of it, because the API leaves out what a role may not see.

import { keepPreviousData } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useDayBook, useOverview } from "@/api/generated/endpoints/overview/overview";
import { formatDay, formatWhen, isDay, shiftDay, todayIn, useCan, useCompany, useListParams } from "@/lib";
import { Button, DateInput, Page } from "@/ui";
import { Attention } from "./Attention";
import { DayBook } from "./DayBook";
import { DayTotals } from "./DayTotals";
import { VansToday } from "./VansToday";

/** A page of the book holds this many lines, so the day's total stays in view under it. */
const LINES = 10;

/** While today is on screen, ask again this often: the book fills as the vans sell. */
const REFRESH_MS = 60_000;

export function TodayPage() {
  const { timezone, currencyLabel } = useCompany();
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(
    { day: "" },
    { pageSize: LINES, shapes: { day: isDay } },
  );

  const today = todayIn(timezone);
  // Anything that is not a day up to today (a mistyped address, a day still to come) shows today.
  const day = filters.day !== "" && filters.day <= today ? filters.day : today;
  const isToday = day === today;
  const refetchInterval = isToday ? REFRESH_MS : false;

  const overview = useOverview({ day }, { query: { refetchInterval, placeholderData: keepPreviousData } });
  const book = useDayBook(
    { day, limit: paging.limit, offset: paging.offset },
    { query: { refetchInterval, placeholderData: keepPreviousData } },
  );

  const showsMoney = can("orders.view") || can("payments.view");
  const go = (to: string) => setFilter("day", to === today ? "" : to);
  const asAt = overview.dataUpdatedAt
    ? formatWhen(new Date(overview.dataUpdatedAt).toISOString(), "time", timezone)
    : null;

  return (
    <Page
      title={isToday ? "Today's book" : `Book for ${formatDay(day)}`}
      meta={
        <>
          {isToday ? `${formatDay(day)}${asAt ? `, ${asAt}` : ""}` : null}
          {isToday && showsMoney ? " · " : null}
          {showsMoney ? `Amounts in ${currencyLabel}` : null}
        </>
      }
      actions={
        <>
          <Button aria-label="The day before" className="w-10 px-0" onClick={() => go(shiftDay(day, -1))}>
            <ChevronLeft aria-hidden="true" className="size-5" />
          </Button>
          <DateInput
            aria-label="Show the book for"
            className="w-40"
            value={day}
            max={today}
            onChange={(event) => {
              if (event.target.value) go(event.target.value);
            }}
          />
          <Button
            aria-label="The day after"
            className="w-10 px-0"
            disabled={isToday}
            onClick={() => go(shiftDay(day, 1))}
          >
            <ChevronRight aria-hidden="true" className="size-5" />
          </Button>
          {isToday ? null : (
            <Button variant="quiet" onClick={() => go(today)}>
              Back to today
            </Button>
          )}
        </>
      }
    >
      {/* Two columns from 1120px, the width a small laptop has, so what waits is on the first screen. */}
      <div className="grid items-start gap-6 bar:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <DayBook
            book={book.data}
            loading={book.isFetching && (book.isPending || book.isPlaceholderData)}
            error={book.error}
            onRetry={() => void book.refetch()}
            paging={paging}
            isToday={isToday}
            showsMoney={showsMoney}
            onDayBefore={() => go(shiftDay(day, -1))}
          />
          {/* A day with no sales and no money in has nothing to add up. (Counts are compared; money never is.) */}
          {overview.data?.day && (overview.data.day.orders > 0 || overview.data.day.payments > 0) ? (
            <DayTotals day={overview.data.day} isToday={isToday} />
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {/* Null from the API means this role does not see vans; while loading, assume it might. */}
          {overview.data?.vans === null ? null : can("inventory.view") ? (
            <VansToday
              vans={overview.data?.vans ?? undefined}
              loading={overview.isPending}
              error={overview.error}
              onRetry={() => void overview.refetch()}
              isToday={isToday}
            />
          ) : null}
          <Attention
            isToday={isToday}
            attention={overview.data?.attention}
            loading={overview.isPending}
            error={overview.error}
            onRetry={() => void overview.refetch()}
          />
        </div>
      </div>
    </Page>
  );
}
