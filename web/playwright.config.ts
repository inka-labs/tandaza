import { defineConfig, devices } from "@playwright/test";
import { E2E_API_DIR, E2E_API_URL, E2E_DB_NAME, E2E_WEB_PORT, E2E_WEB_URL, envWith } from "./e2e/env";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: E2E_WEB_URL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    {
      name: "api",
      // Migrations first, so a fresh machine works; they are a no-op when the schema is current.
      command: "uv run alembic upgrade head && uv run uvicorn tandaza.main:app --host 127.0.0.1 --port 8812",
      cwd: E2E_API_DIR,
      env: envWith({ TANDAZA_DB_NAME: E2E_DB_NAME }),
      url: `${E2E_API_URL}/health`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      name: "web",
      // Its own dev server, beside the one a developer may have running on 8811: Vite allows a second
      // one for the same project only when told to (--bypass-lock), and the two must not share a
      // dependency cache. A dev server, not a build, so the tests always run the code as it is now.
      command: `npx vite --port ${E2E_WEB_PORT} --bypass-lock`,
      env: envWith({ TANDAZA_API_URL: E2E_API_URL, TANDAZA_VITE_CACHE: "node_modules/.vite-e2e" }),
      url: `${E2E_WEB_URL}/`,
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
