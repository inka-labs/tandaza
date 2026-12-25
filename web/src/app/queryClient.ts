import { MutationCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/api/http";

/**
 * The one store of what has been fetched.
 *
 * After any change is saved, everything fetched is marked out of date. The records here lean on each
 * other (confirming an order moves stock, raises a balance and changes the day's totals), so a page
 * that tried to name what its change touched would sooner or later leave an old figure on screen.
 * Pages therefore never refresh anything by hand: what is on screen is asked for again, and the rest
 * is asked for when it is next looked at.
 */
export function createQueryClient(): QueryClient {
  const queryClient: QueryClient = new QueryClient({
    mutationCache: new MutationCache({
      onSuccess: () => {
        void queryClient.invalidateQueries();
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
