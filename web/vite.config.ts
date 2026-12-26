import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const api = process.env.TANDAZA_API_URL ?? "http://127.0.0.1:8810";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // "@/..." means "src/..."; the mapping lives in tsconfig.json (paths) and Vite reads it from there.
  resolve: { tsconfigPaths: true },
  // The browser tests run a second dev server, which keeps its own cache (see playwright.config.ts).
  ...(process.env.TANDAZA_VITE_CACHE ? { cacheDir: process.env.TANDAZA_VITE_CACHE } : {}),
  server: {
    host: "127.0.0.1",
    port: 8811,
    strictPort: true,
    proxy: { "/api": { target: api, changeOrigin: true } },
  },
  preview: {
    host: "127.0.0.1",
    port: 8811,
    strictPort: true,
    proxy: { "/api": { target: api, changeOrigin: true } },
  },
  build: {
    rolldownOptions: {
      output: {
        // The libraries change far less often than the app does, so they are built into files of
        // their own: a release that touches only our code leaves them in the browser's cache.
        codeSplitting: {
          groups: [
            // React and the router: the largest part, and the slowest to change.
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
              priority: 2,
            },
            // The other libraries the first screen needs. One that only a page opened later uses
            // (the form library) stays with that page, so nobody downloads it before they need it.
            { name: "vendor", test: /node_modules/, tags: ["$initial"], priority: 1 },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["e2e/**", "node_modules/**", "dist/**"],
    css: false,
  },
});
