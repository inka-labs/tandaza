// The front page against the real API: a day's trading shows up as documents with the right tint
// and stamp, and the totals are the API's own.
import { expect, test } from "./fixtures";

test("a day's sale and its payment appear in the book, tinted and stamped, with the day's total", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const order = await api.post<{ id: string; number: string; total: string }>("/api/v1/orders", {
    customer_id: trading.customer.id,
    warehouse_id: trading.van.id,
    lines: [{ product_unit_id: trading.product.carton, quantity: "2" }],
    confirm: true,
  });
  const payment = await api.post<{ id: string; number: string }>("/api/v1/payments", {
    customer_id: trading.customer.id,
    amount: "1000.00",
    method: "cash",
    allocations: [{ order_id: order.id, amount: "1000.00" }],
  });
  const overview = await api.get<{ day: { sold: string; collected: string; out_on_credit: string } }>(
    "/api/v1/overview",
  );

  await signIn("/");
  const book = page.getByRole("table", { name: "The day's documents, newest first" });

  const sale = book.getByRole("row").filter({ hasText: order.number });
  await expect(sale).toContainText("Order");
  await expect(sale).toContainText("Baraka Mini Mart");
  await expect(sale).toContainText("Confirmed");
  await expect(sale.getByRole("link", { name: order.number })).toHaveAttribute("href", `/orders/${order.id}`);

  const paid = book.getByRole("row").filter({ hasText: payment.number });
  await expect(paid).toContainText("Cash payment");
  await expect(paid).toContainText("1,000.00");
  await expect(paid).toContainText("Waiting");
  // The payment's row is the accounts' pink; the sale's is not.
  await expect(paid).toHaveCSS("background-color", "rgb(249, 220, 225)");
  await expect(sale).not.toHaveCSS("background-color", "rgb(249, 220, 225)");

  // The stock that was received and loaded is in the book too, in the stores' yellow.
  await expect(book.getByRole("row").filter({ hasText: "Main store to Van 1" })).toHaveCSS(
    "background-color",
    "rgb(251, 240, 184)",
  );

  // The total is what the API says it is. The page adds nothing up.
  const total = page.getByRole("region", { name: "The day's total" });
  const written = (amount: string) => Number(amount).toLocaleString("en-KE", { minimumFractionDigits: 2 });
  await expect(total).toContainText(written(overview.day.sold));
  await expect(total).toContainText(written(overview.day.collected));
  await expect(total).toContainText(written(overview.day.out_on_credit));

  await expect(page.getByRole("heading", { name: "Vans out today" })).toBeVisible();
  await expect(
    page.getByRole("table", { name: /^Vans/ }).getByRole("row").filter({ hasText: "Van 1" }),
  ).toContainText(written(order.total));
});

test("a rejected payment is what needs attention, with the reason and the one large stamp", async ({
  page,
  api,
  trading,
  signIn,
}) => {
  const payment = await api.post<{ id: string; number: string }>("/api/v1/payments", {
    customer_id: trading.customer.id,
    amount: "450.00",
    method: "mpesa",
    reference: "QWE123RTY4",
  });
  await api.post(`/api/v1/payments/${payment.id}/reject`, {
    note: "M-Pesa code not found on the statement.",
  });

  await signIn("/");
  const attention = page.getByRole("heading", { name: "Needs attention" }).locator("xpath=ancestor::section");
  await expect(attention).toContainText(`Payment ${payment.number} was rejected`);
  await expect(attention).toContainText("M-Pesa code not found on the statement.");
  await expect(attention.getByText("Rejected", { exact: true })).toBeVisible();
  await expect(attention.getByRole("link", { name: "Review" }).first()).toHaveAttribute(
    "href",
    `/payments/${payment.id}`,
  );
});

test("yesterday's book can be opened, and has its own address", async ({ page, signIn }) => {
  await signIn("/");
  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();

  await page.getByRole("button", { name: "The day before" }).click();

  await expect(page.getByRole("heading", { name: /^Book for / })).toBeVisible();
  await expect(page).toHaveURL(/\?day=\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByText("Nothing was recorded on this day")).toBeVisible();

  await page.getByRole("button", { name: "Back to today" }).click();
  await expect(page.getByRole("heading", { name: "Today's book" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("a storekeeper's front page is the stock that moved, with no money on it", async ({
  page,
  person,
  trading,
  signIn,
}) => {
  expect(trading.van.name).toBe("Van 1");
  await signIn("/", await person("Storekeeper"));

  const book = page.getByRole("table", { name: "The day's documents, newest first" });
  await expect(book.getByRole("row").filter({ hasText: "Main store to Van 1" })).toContainText("240 units");
  // Stock documents are numbered pages of the book too; only the column of stamps is left out.
  await expect(book.getByRole("columnheader")).toHaveText([
    "Time",
    "No.",
    "Document",
    "Store",
    "By",
    "Quantity",
  ]);
  await expect(book.getByRole("row").filter({ hasText: "Main store to Van 1" }).getByRole("link")).toHaveText(
    /^TR-\d{6}$/,
  );
  await expect(page.getByRole("region", { name: "The day's total" })).toHaveCount(0);

  // A van running low is the storekeeper's to act on, so they see every van's stock, but not its takings.
  const vans = page.getByRole("table", { name: "Vans, with the stock each has left" });
  await expect(vans.getByRole("columnheader")).toHaveText(["Van", "Rep and routes", "Stock left"]);
  // A van that has sold today shows how much of its load is left; one that has not shows since when
  // it has been loading. Which it is depends on whether this file's sale has happened yet.
  await expect(vans.getByRole("row").filter({ hasText: "Van 1" })).toContainText(
    /\d+%|Loading since \d\d:\d\d/,
  );
});
