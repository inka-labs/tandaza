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
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["e2e/**", "node_modules/**", "dist/**"],
    css: false,
  },
});
