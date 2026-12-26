import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";
import { E2E_API_DIR, E2E_API_URL, E2E_DB_NAME, envWith } from "./env";

const run = promisify(execFile);

export interface Company {
  slug: string;
  adminEmail: string;
  password: string;
}

export interface ApiOptions {
  /** Accepted statuses; default is any 2xx. */
  expect?: number | number[];
  query?: Record<string, string | number | boolean | null | undefined>;
}

/** A client for the e2e API, signed in as a company's administrator. */
export interface ApiHelper {
  get<T = unknown>(path: string, options?: ApiOptions): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, options?: ApiOptions): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, options?: ApiOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, options?: ApiOptions): Promise<T>;
  delete<T = unknown>(path: string, options?: ApiOptions): Promise<T>;
}

async function createCompany(): Promise<Company> {
  // Matches the API's slug rule (^[a-z0-9]+(-[a-z0-9]+)*$, 3 to 63 characters); unique per run and per call.
  const slug = `e2e-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
  const company: Company = {
    slug,
    // The API rejects reserved domains such as .test, so use a real-looking one.
    adminEmail: `admin@${slug}.example.com`,
    password: `Pw-${randomBytes(9).toString("hex")}`,
  };
  try {
    await run(
      "uv",
      [
        "run",
        "tandaza",
        "create-tenant",
        "--slug",
        slug,
        "--name",
        `E2E ${slug}`,
        "--admin-email",
        company.adminEmail,
        "--admin-name",
        "E2E Administrator",
        "--admin-password",
        company.password,
      ],
      { cwd: E2E_API_DIR, env: envWith({ TANDAZA_DB_NAME: E2E_DB_NAME }) },
    );
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; message: string };
    throw new Error(
      `create-tenant failed for ${slug} in ${E2E_API_DIR}:\n${failure.stderr || failure.stdout || failure.message}`,
    );
  }
  return company;
}

async function signIn(company: Company): Promise<string> {
  const response = await fetch(`${E2E_API_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenant: company.slug, email: company.adminEmail, password: company.password }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Sign-in as ${company.adminEmail} failed: ${response.status} ${text}`);
  return (JSON.parse(text) as { access_token: string }).access_token;
}

function makeApi(token: string): ApiHelper {
  async function send<T>(method: string, path: string, body: unknown, options: ApiOptions = {}): Promise<T> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== null) search.set(key, String(value));
    }
    const url = `${E2E_API_URL}${path}${search.size > 0 ? `?${search}` : ""}`;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const accepted = options.expect === undefined ? undefined : [options.expect].flat();
    const ok = accepted ? accepted.includes(response.status) : response.ok;
    if (!ok) {
      const wanted = accepted ? accepted.join(" or ") : "2xx";
      throw new Error(`${method} ${path} returned ${response.status} (expected ${wanted}): ${text}`);
    }
    if (text === "") return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }
  return {
    get: (path, options) => send("GET", path, undefined, options),
    post: (path, body, options) => send("POST", path, body, options),
    patch: (path, body, options) => send("PATCH", path, body, options),
    put: (path, body, options) => send("PUT", path, body, options),
    delete: (path, options) => send("DELETE", path, undefined, options),
  };
}

/** Someone who can sign in to the test's company. */
export interface Person {
  email: string;
  password: string;
  fullName: string;
}

/** The least a company needs before anything can be sold: something to sell, somewhere to sell it from, someone to sell it to. */
export interface Trading {
  product: { id: string; sku: string; name: string; packet: string; carton: string };
  priceList: { id: string };
  /** The main store, holding 40 cartons. */
  store: { id: string; name: string };
  /** A van, loaded with 10 cartons (240 packets). */
  van: { id: string; name: string };
  customer: { id: string; code: string; name: string };
}

interface WorkerFixtures {
  /** One of each per test file in this worker; made on first use. */
  companies: Map<string, Promise<Company>>;
  people: Map<string, Promise<Person>>;
  tradings: Map<string, Promise<Trading>>;
}

interface TestFixtures {
  company: Company;
  api: ApiHelper;
  /**
   * A user of the company holding one of its roles ("Supervisor", "Accountant", "Storekeeper",
   * "Sales Rep"), made the first time a test file asks for that role.
   */
  person: (role: string) => Promise<Person>;
  /**
   * Open the app at a path, already signed in: as the company's administrator, or as the person
   * given. The sign-in page itself is covered by smoke.spec.ts, so other tests skip it.
   */
  signIn: (path?: string, person?: Person) => Promise<void>;
  /** A product with prices, a store and a loaded van, and a customer; made once per test file. */
  trading: Trading;
  /** Fail the test if the page in view breaks an accessibility rule a machine can check (WCAG 2.2 AA). */
  expectAccessible: () => Promise<void>;
}

async function startTrading(api: ApiHelper): Promise<Trading> {
  const priceList = await api.post<{ id: string }>("/api/v1/catalog/price-lists", {
    name: "Standard",
    is_default: true,
  });
  const product = await api.post<{
    id: string;
    sku: string;
    name: string;
    units: { id: string; name: string }[];
  }>("/api/v1/catalog/products", {
    sku: "TEA-BLK-100",
    name: "Highland Black Tea 100g",
    units: [
      { name: "Packet", factor: "1" },
      { name: "Carton", factor: "24" },
    ],
  });
  const unit = (name: string) => {
    const found = product.units.find((one) => one.name === name);
    if (!found) throw new Error(`The product came back without its ${name}`);
    return found.id;
  };
  const [packet, carton] = [unit("Packet"), unit("Carton")];
  await api.put(`/api/v1/catalog/price-lists/${priceList.id}/prices`, {
    prices: [
      { product_unit_id: packet, price: "100.00" },
      { product_unit_id: carton, price: "2280.00" },
    ],
  });
  const store = await api.post<{ id: string; name: string }>("/api/v1/inventory/warehouses", {
    code: "MAIN",
    name: "Main store",
  });
  const van = await api.post<{ id: string; name: string }>("/api/v1/inventory/warehouses", {
    code: "VAN1",
    name: "Van 1",
    kind: "van",
  });
  await api.post("/api/v1/inventory/entries", {
    entry_type: "receipt",
    warehouse_id: store.id,
    product_id: product.id,
    product_unit_id: carton,
    quantity: "50",
  });
  await api.post("/api/v1/inventory/transfers", {
    from_warehouse_id: store.id,
    to_warehouse_id: van.id,
    lines: [{ product_id: product.id, product_unit_id: carton, quantity: "10" }],
  });
  const customer = await api.post<{ id: string; code: string; name: string }>("/api/v1/customers", {
    code: "C0001",
    name: "Baraka Mini Mart",
    credit_limit: "20000.00",
  });
  return {
    product: { id: product.id, sku: product.sku, name: product.name, packet, carton },
    priceList,
    store,
    van,
    customer,
  };
}

/** Sign a browser in without the sign-in page: the API sets the cookie, and the app finds it on opening. */
async function open(page: Page, company: Company, person: { email: string; password: string }, path: string) {
  const response = await page.request.post("/api/v1/auth/login", {
    data: { tenant: company.slug, email: person.email, password: person.password },
  });
  if (!response.ok())
    throw new Error(`Sign-in as ${person.email} failed: ${response.status()} ${await response.text()}`);
  // The app only looks for a saved sign-in when this note is there (see SessionProvider).
  await page.addInitScript(() => window.localStorage.setItem("tandaza.signed-in", "1"));
  await page.goto(path);
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  // Worker scope keeps these alive across tests; each map is keyed by the test file, so two files that
  // happen to run in the same worker still get separate companies.
  companies: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from its first parameter's destructuring.
    async ({}, use) => {
      await use(new Map());
    },
    { scope: "worker" },
  ],
  people: [
    // biome-ignore lint/correctness/noEmptyPattern: as above.
    async ({}, use) => {
      await use(new Map());
    },
    { scope: "worker" },
  ],
  tradings: [
    // biome-ignore lint/correctness/noEmptyPattern: as above.
    async ({}, use) => {
      await use(new Map());
    },
    { scope: "worker" },
  ],
  company: async ({ companies }, use, testInfo) => {
    let created = companies.get(testInfo.file);
    if (!created) {
      created = createCompany();
      companies.set(testInfo.file, created);
    }
    await use(await created);
  },
  api: async ({ company }, use) => {
    await use(makeApi(await signIn(company)));
  },
  person: async ({ api, company, people }, use, testInfo) => {
    await use((role) => {
      const key = `${testInfo.file} ${role}`;
      let made = people.get(key);
      if (!made) {
        made = (async () => {
          const roles = await api.get<{ id: string; name: string }[]>("/api/v1/roles");
          const held = roles.find((one) => one.name === role);
          if (!held)
            throw new Error(
              `The company has no role called "${role}". It has: ${roles.map((one) => one.name).join(", ")}`,
            );
          const slug = role.toLowerCase().replaceAll(" ", "");
          const person: Person = {
            email: `${slug}@${company.slug}.example.com`,
            password: `Pw-${randomBytes(9).toString("hex")}`,
            fullName: `Test ${role}`,
          };
          await api.post("/api/v1/users", {
            email: person.email,
            full_name: person.fullName,
            password: person.password,
            role_id: held.id,
          });
          return person;
        })();
        people.set(key, made);
      }
      return made;
    });
  },
  signIn: async ({ page, company }, use) => {
    await use((path = "/", person) =>
      open(page, company, person ?? { email: company.adminEmail, password: company.password }, path),
    );
  },
  trading: async ({ api, tradings }, use, testInfo) => {
    let made = tradings.get(testInfo.file);
    if (!made) {
      made = startTrading(api);
      tradings.set(testInfo.file, made);
    }
    await use(await made);
  },
  expectAccessible: async ({ page }, use) => {
    await use(async () => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const found = results.violations.map(
        (violation) =>
          `${violation.id}: ${violation.help}\n  ${violation.nodes.map((node) => node.target.join(" ")).join("\n  ")}`,
      );
      expect(found, "accessibility rules broken on this page").toEqual([]);
    });
  },
});

export { expect, type Page } from "@playwright/test";
