import { resolve } from "node:path";
import { defineConfig } from "orval";

// TANDAZA_API_ROOT lets `npm run api:check` generate into a scratch copy of src/ with the same layout.
const root = process.env.TANDAZA_API_ROOT ?? process.cwd();
const out = (path: string) => resolve(root, path);

// No zod output: the spec describes decimals as `number | string` with no pattern on the string, so the
// generated schemas accept "abc" and "-5" for money fields. See README.md.
export default defineConfig({
  tandaza: {
    input: { target: process.env.TANDAZA_OPENAPI ?? resolve(process.cwd(), "../api/openapi.json") },
    output: {
      mode: "tags-split",
      client: "react-query",
      httpClient: "fetch",
      target: out("src/api/generated/endpoints"),
      schemas: out("src/api/generated/model"),
      override: {
        // Every request goes through http() in src/api/http.ts, which returns the parsed body.
        mutator: { path: out("src/api/http.ts"), name: "http" },
        // Query strings without undefined/null values.
        paramsSerializer: { path: out("src/api/params.ts"), name: "serializeParams" },
        // Hooks resolve to the response body, not {data, status, headers}.
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
});
