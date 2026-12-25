// Decides what a visitor sees at any address: the app, the sign-in page, or a holding page while
// that is being worked out. The sign-in page is shown in place, without changing the address, so
// after signing in the person is where they were going.

import { BrandBar } from "@/app/BrandBar";
import { Shell } from "@/app/Shell";
import { SignIn } from "@/app/SignIn";
import { useSessionContext } from "@/lib";
import { Button } from "@/ui";

export function Gate() {
  const { status, retry } = useSessionContext();
  if (status === "signed-in") return <Shell />;
  if (status === "signed-out") return <SignIn />;
  return (
    <div className="min-h-dvh">
      <BrandBar />
      {status === "unreachable" ? (
        <main className="mx-auto max-w-md px-4 pt-16 text-center">
          <h1 className="text-xl font-bold">Tandaza cannot be reached</h1>
          <p className="mt-2 text-ink-2">
            The server did not answer. Check your connection, then try again. Nothing you entered has been
            lost.
          </p>
          <Button className="mt-5" variant="primary" onClick={() => void retry()}>
            Try again
          </Button>
        </main>
      ) : (
        // Checking for a saved sign-in takes a moment. Say so to screen readers; show sighted
        // visitors the bar they are about to see anyway, and no spinner.
        <p className="sr-only" role="status">
          Opening Tandaza
        </p>
      )}
    </div>
  );
}
