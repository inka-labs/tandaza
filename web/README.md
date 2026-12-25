# Tandaza web back office

React 19, TypeScript 7, Vite 8, React Router 8, TanStack Query 5, Tailwind 4, Biome, Vitest 5, Playwright.
The API client is generated from `../api/openapi.json`. This folder holds the toolchain and a placeholder
app; product screens go in `src/features/<area>/`.

Needs Node 24.15 or newer (jsdom requires it; `npm ci` warns on older 24.x) and npm (`npm ci` once). The API must be running for `npm run dev` (`make api` in the repo
root, port 8810).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://127.0.0.1:8811 (strict port). `/api` is proxied to `TANDAZA_API_URL`, default `http://127.0.0.1:8810`. |
| `npm run build` / `preview` | Type-check, then build to `dist/`; serve the build. |
| `npm run typecheck` | The whole project, strict (also `e2e/` and the config files). |
| `npm run typecheck:feature -- customers` | Only `src/features/customers` and what it imports. Use it while another feature is half-written. An unknown name fails. |
| `npm run lint` / `lint:fix` | Biome lint and format check, failing on any finding / apply safe fixes and formatting. |
| `npm test` / `test:watch` | Vitest (jsdom, React Testing Library). Tests sit next to the code as `*.test.ts(x)`. |
| `npm run e2e` | Playwright, see below. |
| `npm run api:gen` | Regenerate `src/api/generated` from `../api/openapi.json`. Run after every API change, commit the result. |
| `npm run api:check` | Fails if `src/api/generated` is stale. Does not touch the working tree. |
| `npm run check` | lint, typecheck, test, api:check, build, stopping at the first failure. Run before calling a change done. |

`typecheck:feature` checks types only. A feature that imports another feature's broken file will report
that file's errors too, because it really depends on it.

## Never edit `src/api/generated`

It is overwritten by `npm run api:gen`, is excluded from Biome, and `api:check` (part of `npm run check`)
fails when it differs from the spec. To change what is generated, edit `orval.config.ts`,
`src/api/http.ts` or `src/api/params.ts`, then run `api:gen`. To change an API shape, change the API,
run `make openapi` in the repo root, then `api:gen` here.

## Calling the API

Hooks are named after the API's `operationId`: `list_customers` is `useListCustomers`, `create_order` is
`useCreateOrder`. They live in `src/api/generated/endpoints/<tag>/<tag>.ts`; types are in
`src/api/generated/model`. A hook resolves to the response body itself (`data.items`, not
`data.data.items`). Money and quantities are decimal strings (`"5000.00"`); never convert them to numbers.

Every request goes through `http()` in `src/api/http.ts`: same-origin `/api/v1/...` URLs, parsed JSON
(`undefined` for 204), `ApiError` for any non-2xx. Query parameters that are `undefined` or `null` are left
out of the URL.

```tsx
import { useQueryClient } from "@tanstack/react-query";
import {
  getListCustomersQueryKey,
  useCreateCustomer,
  useListCustomers,
  useUpdateCustomer,
} from "@/api/generated/endpoints/customers/customers";
import { ApiError } from "@/api/http";

// A query with parameters. Parameters are the first argument; query options go in { query: {...} }.
function CustomerList({ search }: { search: string }) {
  const { data, error, isPending } = useListCustomers({ q: search || undefined, limit: 50, is_active: true });
  if (isPending) return <p>Loading</p>;
  if (error) return <p role="alert">{error.detail}</p>; // error is an ApiError
  return <ul>{data.items.map((c) => <li key={c.id}>{c.name}: {c.credit_limit}</li>)}</ul>;
}

// A mutation with a body (the body goes in `data`, path parameters next to it), then invalidating lists.
function AddCustomer() {
  const queryClient = useQueryClient();
  const create = useCreateCustomer({
    mutation: { onSuccess: () => queryClient.invalidateQueries({ queryKey: getListCustomersQueryKey() }) },
  });
  const update = useUpdateCustomer();

  async function save() {
    try {
      const created = await create.mutateAsync({ data: { code: "C001", name: "Mama Njeri Shop", credit_limit: "5000.00" } });
      await update.mutateAsync({ itemId: created.id, data: { name: "Mama Njeri Duka" } });
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) showMessage(error.code, error.detail);
      else throw error;
    }
  }
  return <button type="button" onClick={save}>Save</button>;
}
```

`getListCustomersQueryKey()` without arguments is a prefix of every customer-list key, so it refreshes
all of them; pass the same parameters to refresh one.

**Signing in.** `useLogin` returns `{ access_token, token_type, expires_in }`. Call
`setAccessToken(token.access_token)` from `src/api/http.ts`; every later request then sends
`Authorization: Bearer ...`. `setAccessToken(null)` signs out. Token refresh will be added inside `http()`.

**`ApiError`** has `status`, `code`, `detail` (a readable string) and `body` (the raw parsed body). Two
error shapes exist today and both are mapped: `{detail: string, code: string}` keeps its code;
FastAPI's validation shape `{detail: [{loc, msg, type}]}` becomes code `validation_error` and a detail like
`name: Field required`. A body that is not JSON gives code `error` and the text as detail.

**No zod schemas are generated.** The spec describes request decimals as `number | string` with no pattern
on the string, so generated schemas accept `"abc"`, `"-5"` and floats for money fields. Until the API
describes decimals as pattern strings, write form schemas by hand (zod and react-hook-form are installed).

## Browser tests

`npm run e2e` starts two servers and reuses either when already running: the API on 8812 (database
`tandaza_e2e`; migrations are applied first) and a web server on 8813 proxying to it. The dev API (8810) and
dev web (8811) are never touched. Chromium only, 1440x900.

The API is run from `../api`; set `TANDAZA_E2E_API_DIR` to use another checkout, for example a frozen copy
while `../api` is being edited:

```sh
TANDAZA_E2E_API_DIR=/path/to/api-copy npm run e2e
```

`e2e/fixtures.ts` gives every test two fixtures, imported in place of Playwright's:

- `company`: `{ slug, adminEmail, password }` of a brand-new company, created with
  `uv run tandaza create-tenant` on the first use in each test file. Each test file gets its own company
  (per worker, if Playwright spreads a file over several workers), so tests never see each other's data
  and never touch the demo company.
- `api`: a client signed in as that company's administrator: `get`, `post`, `patch`, `put`, returning
  parsed JSON and throwing an error that contains the response body on an unexpected status. Pass
  `{ expect: 404 }` to expect a status, `{ query: { q: "x" } }` for a query string.

```ts
import { expect, test } from "./fixtures";

test("a customer created through the API is found", async ({ api, company, request }) => {
  await api.post("/api/v1/customers", { code: "C001", name: "Mama Njeri Shop" });
  const found = await api.get<{ items: { name: string }[] }>("/api/v1/customers", { query: { q: "njeri" } });
  expect(found.items).toHaveLength(1);
  // The browser or `request` goes through the web server's /api proxy, like the real app:
  const login = await request.post("/api/v1/auth/login", {
    data: { tenant: company.slug, email: company.adminEmail, password: company.password },
  });
  expect(login.status()).toBe(200);
});
```

Companies pile up in `tandaza_e2e`; that is intended (isolation is by company, not by cleanup).

## Layout

```
src/main.tsx, App.tsx    placeholder: router + QueryClientProvider (will be replaced)
src/styles/app.css       Tailwind entry; design tokens go in its @theme block
src/api/http.ts          the one request function, ApiError, setAccessToken
src/api/params.ts        query-string serializer used by the generated code
src/api/generated/       orval output, never edited
src/features/<area>/     one folder per product area
src/test/setup.ts        Vitest setup
e2e/                     Playwright tests and fixtures
scripts/                 helpers behind api:gen, api:check, typecheck:feature
```

Import with `@/...` for `src/...` (TypeScript, Vite and Vitest all read it from `tsconfig.json`).
