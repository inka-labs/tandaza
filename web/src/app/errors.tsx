// What is shown when a screen fails to load or crashes while drawing. The rest of the app stays up.

import { isRouteErrorResponse, useRouteError } from "react-router";
import { BrandBar } from "@/app/BrandBar";
import { Button, Page } from "@/ui";

function reason(error: unknown): string {
  if (isRouteErrorResponse(error)) return `${error.status} ${error.statusText}`;
  // A screen that could not be downloaded: usually a new version went out while this tab was open.
  if (
    error instanceof Error &&
    /dynamically imported module|Importing a module script failed/i.test(error.message)
  ) {
    return "This screen could not be downloaded. A newer version of Tandaza may have been installed.";
  }
  return "Something went wrong while showing this screen.";
}

function Reload() {
  return (
    <Button variant="primary" onClick={() => window.location.reload()}>
      Reload the page
    </Button>
  );
}

/** A screen inside the shell failed. The bar and menu stay, so the person can go elsewhere. */
export function PageError() {
  const error = useRouteError();
  // The details go to the browser's console for whoever is asked to look into it.
  console.error(error);
  return (
    <Page title="This screen could not be shown">
      <p className="mb-5 max-w-[60ch] text-ink-2">
        {reason(error)} Reloading usually fixes it. What you have already saved is safe.
      </p>
      <Reload />
    </Page>
  );
}

/** The shell itself failed. */
export function RootError() {
  const error = useRouteError();
  console.error(error);
  return (
    <div className="min-h-dvh">
      <BrandBar />
      <main className="mx-auto max-w-md px-4 pt-16 text-center">
        <h1 className="text-xl font-bold">Tandaza could not be shown</h1>
        <p className="mt-2 mb-5 text-ink-2">{reason(error)} Reloading usually fixes it.</p>
        <Reload />
      </main>
    </div>
  );
}
