import { resolve } from "node:path";

// Browser tests run against their own API and their own web server, never the dev ones (8810 and 8811).
export const E2E_API_PORT = 8812;
export const E2E_WEB_PORT = 8813;
export const E2E_API_URL = `http://127.0.0.1:${E2E_API_PORT}`;
export const E2E_WEB_URL = `http://127.0.0.1:${E2E_WEB_PORT}`;
export const E2E_DB_NAME = "tandaza_e2e";

/** The API checkout the e2e API and the company-creating command run from. */
export const E2E_API_DIR = resolve(
  process.env.TANDAZA_E2E_API_DIR ?? resolve(import.meta.dirname, "../../api"),
);

/** process.env without the undefined values, as Playwright's env option wants. */
export function envWith(extra: Record<string, string>): Record<string, string> {
  const base = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return { ...base, ...extra };
}
