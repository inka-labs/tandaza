import { MutationCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/api/http";

/**
 * The one store of what has been fetched.
 *
 * After any change is saved, everything fetched is marked out of date. The records here lean on each
 * other (confirming an order moves stock, raises a balance and changes the day's totals), so a page
 * that tried to name what its change touched would sooner or later leave an old figure on screen.
 *
 * The same happens after a change the API refuses. A refusal very often means the screen is behind
 * what is true: someone else confirmed the order first, the region chosen has been switched off, an
 * invoice has been paid since the list was read. So what the refusal is shown beside is already up
 * to date by the time it is read.
 *
 * Pages therefore never refresh anything by hand: what is on screen is asked for again, and the rest
 * is asked for when it is next looked at. (A form keeps what was typed: its fields follow the record
 * only where the person has not changed them.)
 */
export function createQueryClient(): QueryClient {
  const queryClient: QueryClient = new QueryClient({
    mutationCache: new MutationCache({
      onSuccess: () => {
        void queryClient.invalidateQueries();
      },
      onError: (error) => {
        // Not when the server could not be reached or fell over: nothing is known to have changed.
        // Not on 401 either: the sign-in has ended and the sign-in page is about to show.
        const refused =
          error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 401;
        if (refused) void queryClient.invalidateQueries();
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Asking again will not change a refusal (4xx). A server in trouble or a dropped connection
        // (status 0) might be better in a moment, so those get two more tries.
        retry: (failureCount, error) => {
          const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
          return !refused && failureCount < 2;
        },
      },
    },
  });
  return queryClient;
}
