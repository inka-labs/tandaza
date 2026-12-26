// The payments area through the browser and the real API: record a payment against an invoice, work
// through what is waiting for accounts, and what each role may and may not do.
import { randomBytes } from "node:crypto";
import { E2E_API_URL } from "./env";
import { type ApiHelper, expect, type Person, type Trading, test } from "./fixtures";

interface Invoice {
  id: string;
  number: string;
  total: string;
}
interface Payment {
  id: string;
  number: string;
  status: string;
  received_by: { full_name: string };
}

// Codes only have to differ within one company, and a company lasts one test file.
const unique = () => randomBytes(4).toString("hex").toUpperCase();

/** A customer of its own, so no test depends on what another test left owing. */
async function newCustomer(api: ApiHelper, name: string) {
  return api.post<{ id: string; code: string; name: string }>("/api/v1/customers", {
    code: `P${unique()}`,
    name,
  });
}

/** A confirmed sale of five packets: an invoice of a few hundred shillings. */
async function sell(api: ApiHelper, trading: Trading, customerId: string) {
  return api.post<Invoice>("/api/v1/orders", {
    customer_id: customerId,
    warehouse_id: trading.van.id,
    lines: [{ product_unit_id: trading.product.packet, quantity: "5" }],
    confirm: true,
  });
}

async function collect(api: ApiHelper, customerId: string, fields: Record<string, unknown> = {}) {
  return api.post<Payment>("/api/v1/payments", {
    customer_id: customerId,
    amount: "100.00",
    method: "cash",
    ...fields,
  });
}

/** A request to the API as a person other than the administrator, for what only they can make. */
async function asPerson<T>(
  company: { slug: string },
  person: Person,
  path: string,
  body: unknown,
): Promise<T> {
  const login = await fetch(`${E2E_API_URL}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenant: company.slug, email: person.email, password: person.password }),
  });
  const { access_token } = (await login.json()) as { access_token: string };
  const response = await fetch(`${E2E_API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${access_token}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`POST ${path} as ${person.email} returned ${response.status}`);
  return (await response.json()) as T;
}

test("record a payment against an invoice, then confirm it", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Neema Kiosk Umoja");
  const invoice = await sell(api, trading, customer.id);
  await signIn(`/payments/new?customer=${customer.id}`, await person("Accountant"));

  await page.getByLabel("Method").selectOption("M-Pesa");
  await page.getByLabel("M-Pesa code", { exact: true }).fill("TEST12345X");
  await page.getByLabel("Amount", { exact: true }).fill("100.00");
  await page.getByLabel(`Amount to set against ${invoice.number}`).fill("100.00");
  await page.getByRole("button", { name: "Record payment" }).click();

  // The document: waiting, with what it was set against.
  await expect(page).toHaveURL(/\/payments\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Payment RC-");
  await expect(page.getByText("Waiting", { exact: true })).toBeVisible();
  const against = page.getByRole("table", { name: "Invoices this payment was set against" });
  await expect(against.getByRole("row").filter({ hasText: invoice.number })).toContainText("100.00");

  // Confirm: the button, then the dialog.
  await page.getByRole("button", { name: "Confirm payment" }).click();
  await page
    .getByRole("dialog", { name: "Confirm this payment" })
    .getByRole("button", { name: "Confirm payment" })
    .click();
  await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reject payment" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  // The API holds exactly what was typed, decided by the accountant.
  const stored = await api.get<{ items: { status: string; reference: string; amount: string }[] }>(
    "/api/v1/payments",
    { query: { customer_id: customer.id } },
  );
  expect(stored.items).toMatchObject([{ status: "confirmed", reference: "TEST12345X", amount: "100.00" }]);
});

test("rejecting needs a reason, and the API's words about it are beside the field", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Faraja Duka Kangemi");
  const waiting = await collect(api, customer.id, { method: "mpesa", reference: "NOTONSTMT1" });
  await signIn(`/payments/${waiting.id}`, await person("Accountant"));

  await page.getByRole("button", { name: "Reject payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Reject this payment" });
  await dialog.getByLabel("Reason").fill("no");
  await dialog.getByRole("button", { name: "Reject payment" }).click();

  await expect(dialog.getByText("at least 3 characters", { exact: false })).toBeVisible();
  await expect(dialog.getByLabel("Reason")).toHaveValue("no");

  await dialog.getByLabel("Reason").fill("M-Pesa code not found on the statement.");
  await dialog.getByRole("button", { name: "Reject payment" }).click();

  await expect(page.getByText("Rejected", { exact: true })).toBeVisible();
  await expect(page.getByText("M-Pesa code not found on the statement.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reject payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirm payment" })).toHaveCount(0);
  // The decision took its own buttons off the page. The keyboard was on one of them: it is now on
  // the page's heading, where a screen reader says what the page is, and not on nothing.
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

  // The API holds the decision and the reason as written, and has put nothing of it on the account.
  const stored = await api.get<{
    status: string;
    review_note: string;
    unallocated: string;
    reviewed_by: { full_name: string } | null;
  }>(`/api/v1/payments/${waiting.id}`);
  expect(stored).toMatchObject({
    status: "rejected",
    review_note: "M-Pesa code not found on the statement.",
    unallocated: "0.00",
  });
  expect(stored.reviewed_by).not.toBeNull();
  await expect(page.getByText("paid ahead (KSh): 0.00", { exact: false })).toBeVisible();

  // This customer's only payment is now rejected, so there is nothing to add up: the API gives no
  // sums, and none are shown, with the status filter or without it.
  await page.goto(`/payments?customer=${customer.id}&status=rejected`);
  const table = page.getByRole("table", { name: "Payments" });
  await expect(table.getByRole("link", { name: waiting.number })).toBeVisible();
  await expect(page.getByText("Amount, not counting rejected")).toHaveCount(0);
  await page.goto(`/payments?customer=${customer.id}`);
  await expect(table.getByRole("link", { name: waiting.number })).toBeVisible();
  await expect(page.getByText("Amount, not counting rejected")).toHaveCount(0);
});

test("the list shows the API's sums once a payment that counts exists, and waiting as well", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Zawadi Stores Embakasi");
  const counted = await collect(api, customer.id, { amount: "250.00" });
  await api.post(`/api/v1/payments/${counted.id}/confirm`, {});
  const rejected = await collect(api, customer.id, { amount: "75.00" });
  await api.post(`/api/v1/payments/${rejected.id}/reject`, { note: "Not on the statement." });
  await collect(api, customer.id, { amount: "30.00" });
  await signIn(`/payments?customer=${customer.id}`, await person("Accountant"));

  // The sums are the API's, over the payments that count: the rejected one is not in them.
  const sums = page.locator("dl").filter({ hasText: "Amount, not counting rejected" });
  await expect(sums).toBeVisible();
  await expect(sums).toContainText("280.00");
  await expect(sums.getByText("Of it, waiting").locator("xpath=following-sibling::*[1]")).toHaveText("30.00");
});

test("a payment decided by someone else first is refused inside the dialog, which then offers only Close", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Baraka Duka Githurai");
  const waiting = await collect(api, customer.id, { method: "mpesa", reference: "DECIDED001" });
  await signIn(`/payments/${waiting.id}`, await person("Accountant"));
  await expect(page.getByRole("button", { name: "Confirm payment" })).toBeVisible();

  // Rejected through the API after the page was loaded.
  await api.post(`/api/v1/payments/${waiting.id}/reject`, { note: "Not on the statement." });
  await page.getByRole("button", { name: "Confirm payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm this payment" });
  await dialog.getByRole("button", { name: "Confirm payment" }).click();

  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button")).toHaveText(["Close"]);
  await expect(dialog.getByLabel(/^Note/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Rejected", { exact: true })).toBeVisible();
  // The button that opened the dialog went when the payment was read again, so the keyboard is on
  // the page's heading, not on nothing.
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("what the server refuses on the form is said beside the invoice row, with everything typed kept", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Amani Mini Mart Ruiru");
  const invoice = await sell(api, trading, customer.id);
  await signIn(`/payments/new?customer=${customer.id}`, await person("Accountant"));

  await page.getByLabel("Method").selectOption("M-Pesa");
  await page.getByLabel("M-Pesa code", { exact: true }).fill("TEST99999Z");
  // Enough money for the row, so it is the invoice that cannot take the amount.
  await page.getByLabel("Amount", { exact: true }).fill("99999999.00");
  const row = page.getByLabel(`Amount to set against ${invoice.number}`);
  await row.fill("99999999.00");
  await page.getByRole("button", { name: "Record payment" }).click();

  await expect(page.getByText("is too much.", { exact: false })).toBeVisible();
  await expect(row).toHaveAttribute("aria-invalid", "true");
  await expect(row).toHaveValue("99999999.00");
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("99999999.00");
  await expect(page.getByLabel("M-Pesa code", { exact: true })).toHaveValue("TEST99999Z");
  await expect(page).toHaveURL(/\/payments\/new/);
});

test("a customer left out is refused in the API's words beside the customer field", async ({
  page,
  person,
  signIn,
}) => {
  await signIn("/payments/new", await person("Accountant"));

  await page.getByLabel("Amount", { exact: true }).fill("100.00");
  await page.getByRole("button", { name: "Record payment" }).click();

  const customer = page.getByRole("button", { name: "Customer" });
  await expect(customer).toHaveAttribute("aria-invalid", "true");
  await expect(customer).toHaveAccessibleDescription(/This is required\./);
  await expect(page.getByText("This is required.")).toHaveCount(1);
  await expect(page.getByText("not a valid id", { exact: false })).toHaveCount(0);
  await expect(page).toHaveURL(/\/payments\/new/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("100.00");
});

test("an address with a malformed id is a page that is not found, not an error panel", async ({
  page,
  person,
  signIn,
}) => {
  await signIn("/payments/abc", await person("Accountant"));

  await expect(page.getByRole("heading", { name: "Payment not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to payments" })).toHaveAttribute("href", "/payments");
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a payment opened from a filtered list leads back to that list as it was left", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Zawadi Stores Ngong");
  const waiting = await collect(api, customer.id, { method: "mpesa", reference: "BACKLINK01" });
  await signIn(`/payments?status=pending&customer=${customer.id}`, await person("Accountant"));

  await page.getByRole("table", { name: "Payments" }).getByRole("link", { name: waiting.number }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(waiting.number);
  await page.getByRole("main").getByRole("link", { name: "Payments", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/payments\\?status=pending&customer=${customer.id}$`));
});

test("the copy button puts the invoice's outstanding amount in the field, as the server wrote it", async ({
  page,
  api,
  trading,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Imani Wholesalers Kangemi");
  const invoice = await sell(api, trading, customer.id);
  await signIn(`/payments/new?customer=${customer.id}`, await person("Accountant"));

  await page.getByRole("button", { name: `Use outstanding for ${invoice.number}` }).click();
  await expect(page.getByLabel(`Amount to set against ${invoice.number}`)).toHaveValue(invoice.total);
});

test("a role that may look but not act sees the list and a waiting payment, and no way to change anything", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Baraka Cafe Ruiru");
  const waiting = await collect(api, customer.id, { method: "mpesa", reference: "LOOKONLY01" });
  await signIn("/payments", await person("Supervisor"));

  const table = page.getByRole("table", { name: "Payments" });
  await expect(table.getByRole("row").filter({ hasText: waiting.number })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Collected by" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Record payment" })).toHaveCount(0);

  await table.getByRole("link", { name: waiting.number }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(waiting.number);
  await expect(page.getByText("Waiting", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reject payment" })).toHaveCount(0);

  await page.goto("/payments/new");
  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveCount(0);
});

test("a role without payments has no menu item, and the page asks the API for nothing", async ({
  page,
  person,
  signIn,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/payments")) asked.push(request.url());
  });
  await signIn("/payments", await person("Storekeeper"));

  await expect(page.getByRole("heading", { name: "Your role cannot open this page" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Payments", exact: true })).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("a sales rep sees only the payments they collected, and another person's is not found", async ({
  page,
  api,
  company,
  person,
  signIn,
}) => {
  const rep = await person("Sales Rep");
  const customer = await newCustomer(api, "Upendo Kiosk Juja");
  const mine = await asPerson<Payment>(company, rep, "/api/v1/payments", {
    customer_id: customer.id,
    amount: "50.00",
    method: "cash",
  });
  const others = await collect(api, customer.id, { amount: "60.00" });
  await signIn("/payments", rep);

  const table = page.getByRole("table", { name: "Payments" });
  await expect(table.getByRole("link", { name: mine.number })).toBeVisible();
  await expect(table.getByRole("link", { name: others.number })).toHaveCount(0);
  await expect(table.getByRole("columnheader", { name: "Collected by" })).toHaveCount(0);
  await expect(page.getByLabel("Collected by")).toHaveCount(0);

  await page.goto(`/payments/${others.id}`);
  await expect(page.getByRole("heading", { name: "Payment not found" })).toBeVisible();
});

test("filters live in the address, survive a reload, and say when nothing matches", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Tumaini Shop Parklands");
  const mpesa = await collect(api, customer.id, { method: "mpesa", reference: "FILTER0001" });
  const cash = await collect(api, customer.id, { amount: "70.00" });
  await signIn(`/payments?customer=${customer.id}`, await person("Accountant"));

  const table = page.getByRole("table", { name: "Payments" });
  await expect(table.getByRole("link", { name: cash.number })).toBeVisible();
  await expect(table.getByRole("link", { name: mpesa.number })).toBeVisible();

  await page.getByLabel("Status").selectOption("Waiting");
  await page.getByLabel("Method").selectOption("M-Pesa");
  await expect(page).toHaveURL(/status=pending/);
  await expect(page).toHaveURL(/method=mpesa/);
  await expect(table.getByRole("link", { name: cash.number })).toHaveCount(0);
  await expect(table.getByRole("row")).toHaveCount(2);
  // A narrow layout repeats a row's stamp in the markup, so count rows, not stamps.
  await expect(table.getByRole("row").filter({ hasText: "Waiting" })).toHaveCount(1);
  await expect(table.getByRole("row").filter({ hasText: "Confirmed" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel("Status")).toHaveValue("pending");
  await expect(table.getByRole("link", { name: mpesa.number })).toBeVisible();

  await page.getByRole("searchbox", { name: "Search payments" }).fill("NOSUCHCODE");
  await expect(page.getByText("No payments match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(table.getByRole("link", { name: mpesa.number })).toBeVisible();
});

test("pressing Record payment again after the answer was lost records one payment, not two", async ({
  page,
  api,
  person,
  signIn,
}) => {
  const customer = await newCustomer(api, "Neema Duka Roysambu");
  await signIn(`/payments/new?customer=${customer.id}`, await person("Accountant"));
  await page.getByLabel("Amount", { exact: true }).fill("100.00");

  // The first try reaches the server, and its answer never reaches the page.
  let blocked = true;
  await page.route("**/api/v1/payments", async (route) => {
    if (route.request().method() === "POST" && blocked) {
      blocked = false;
      await route.fetch();
      await route.abort("connectionreset");
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/payments\/new/);

  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page).toHaveURL(/\/payments\/[0-9a-f-]{36}$/);

  const stored = await api.get<{ total: number }>("/api/v1/payments", {
    query: { customer_id: customer.id },
  });
  expect(stored.total).toBe(1);
});

test("the payment pages pass the accessibility checks and fit a phone", async ({
  page,
  api,
  trading,
  person,
  signIn,
  expectAccessible,
}) => {
  const customer = await newCustomer(api, "Jamii Supermarket Thika");
  await sell(api, trading, customer.id);
  const waiting = await collect(api, customer.id, { method: "mpesa", reference: "A11YCHECK1" });
  await signIn("/payments", await person("Accountant"));
  await expect(page.getByRole("link", { name: waiting.number })).toBeVisible();
  await expectAccessible();

  await page.goto(`/payments/new?customer=${customer.id}`);
  await expect(page.getByRole("table", { name: /^Unpaid invoices for/ })).toBeVisible();
  await expectAccessible();

  await page.goto(`/payments/${waiting.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(waiting.number);
  await expectAccessible();
  await page.getByRole("button", { name: "Reject payment" }).click();
  await expect(page.getByRole("dialog", { name: "Reject this payment" })).toBeVisible();
  await expectAccessible();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/payments", `/payments/new?customer=${customer.id}`, `/payments/${waiting.id}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${path} is wider than a phone`,
    ).toBeLessThanOrEqual(390);
  }
});
