// A new sale: a customer, a van, and lines. The server prices every change as it is typed
// (quote_order) and says whether the van can cover it; this page shows what comes back and never
// works out a price, a tax, a total or a stock level itself.

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { listCustomers, useReadCustomer } from "@/api/generated/endpoints/customers/customers";
import { useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import { quoteOrder, useCreateOrder } from "@/api/generated/endpoints/orders/orders";
import { useListPeople } from "@/api/generated/endpoints/users/users";
import type { OrderDraft, OrderQuote, QuoteLine, SellableItem } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { isId, orNull, useCan, useCompany, useSession } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  DecimalInput,
  Empty,
  Field,
  Form,
  FormActions,
  FormSection,
  LinkButton,
  Money,
  NoAccessPage,
  Notice,
  notify,
  Page,
  Panel,
  Picker,
  type PickerOption,
  Problem,
  Quantity,
  Refusal,
  Select,
  Skeleton,
  Sums,
  Textarea,
} from "@/ui";
import { AddProducts } from "./AddProducts";
import { placeName } from "./words";

/** How long typing must pause before the sale is priced again. */
const QUOTE_WAIT_MS = 400;

interface Line {
  /** The pack's id: a pack is on a sale once. */
  key: string;
  product_unit_id: string;
  product_id: string;
  product_name: string;
  unit_name: string;
  /** As typed. */
  quantity: string;
}

async function findCustomers(query: string): Promise<PickerOption[]> {
  const found = await listCustomers({ q: query || undefined, is_active: true, limit: 20 });
  return found.items.map((customer) => ({ id: customer.id, label: customer.name, hint: customer.code }));
}

/** What the server said about each line of a quote, by line key, and about everything else. */
function quoteProblems(error: unknown, sent: Line[]) {
  const rows = new Map<string, string>();
  const named = new Map<string, string>();
  const loose: string[] = [];
  if (error instanceof ApiError && error.refused) {
    if (error.fields.length === 0) loose.push(error.detail);
    for (const problem of error.fields) {
      const match = /^lines\.(\d+)\./.exec(problem.field);
      const line = match ? sent[Number(match[1])] : undefined;
      if (line) {
        if (!rows.has(line.key)) rows.set(line.key, problem.message);
      } else if (problem.field === "customer_id" || problem.field === "warehouse_id") {
        named.set(problem.field, problem.message);
      } else {
        loose.push(problem.message);
      }
    }
  }
  return { rows, named, loose };
}

const DASH = <span className="num text-ink-2">{"\u2014"}</span>;

export function NewSalePage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const { user } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const allowed = can("orders.create");
  const seesEveryone = can("orders.view_all");

  // One id for this form's whole life: a save sent twice is stored once.
  const [orderId, setOrderId] = useState(() => crypto.randomUUID());

  const places = useListWarehouses({ is_active: true, limit: 200 }, { query: { enabled: allowed } });
  const people = useListPeople(
    { can: "orders.create", limit: 200 },
    { query: { enabled: allowed && seesEveryone } },
  );
  const fromAddress = params.get("customer");
  const preset = useReadCustomer(isId(fromAddress) ? fromAddress : "", {
    query: { enabled: allowed && isId(fromAddress) },
  });

  // What the person has chosen. Until they choose, the form offers what it can work out: the customer
  // in the address, the one van the person is in charge of, and the rep of that van.
  const [chosenCustomer, setChosenCustomer] = useState<PickerOption | null | undefined>(undefined);
  const [chosenPlace, setChosenPlace] = useState<string | undefined>(undefined);
  const [chosenRep, setChosenRep] = useState<string | undefined>(undefined);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [adding, setAdding] = useState(false);
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const presetCustomer: PickerOption | null =
    preset.data?.is_active && preset.data.id === fromAddress
      ? { id: preset.data.id, label: preset.data.name, hint: preset.data.code }
      : null;
  const customer = chosenCustomer === undefined ? presetCustomer : chosenCustomer;

  const myVans = places.data?.items.filter((one) => one.kind === "van" && one.assigned_user_id === user.id);
  const ownVan = myVans?.length === 1 ? myVans[0] : undefined;
  const placeId = chosenPlace ?? ownVan?.id ?? "";
  const place = places.data?.items.find((one) => one.id === placeId);

  const reps = people.data?.items;
  const vanRep = place?.assigned_user_id;
  const repId = chosenRep ?? (vanRep && reps?.some((one) => one.id === vanRep) ? vanRep : user.id);

  // --- Pricing: ask the server whenever what is being sold changes, once typing pauses. ---
  const sent = lines.filter((line) => line.quantity.trim() !== "");
  const key =
    customer && placeId && sent.length > 0
      ? JSON.stringify({
          customer_id: customer?.id ?? "",
          warehouse_id: placeId,
          lines: sent.map((line) => ({
            product_unit_id: line.product_unit_id,
            quantity: line.quantity.trim(),
          })),
        } satisfies OrderDraft)
      : "";
  // Asking again after a failure is a new request even when the sale is the same.
  const [retry, setRetry] = useState(0);
  const request = key === "" ? "" : `${retry}|${key}`;
  const [answer, setAnswer] = useState<{ key: string; quote?: OrderQuote; error?: unknown } | null>(null);
  const [lastQuote, setLastQuote] = useState<OrderQuote | null>(null);

  useEffect(() => {
    if (request === "") {
      setLastQuote(null);
      setAnswer(null);
      return;
    }
    const key = request.slice(request.indexOf("|") + 1);
    // The newest question's answer wins: an older one arriving late is dropped.
    let current = true;
    const timer = window.setTimeout(() => {
      quoteOrder(JSON.parse(key) as OrderDraft).then(
        (quote) => {
          if (!current) return;
          setLastQuote(quote);
          setAnswer({ key, quote });
        },
        (error: unknown) => {
          if (current) setAnswer({ key, error });
        },
      );
    }, QUOTE_WAIT_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [request]);

  const fresh = answer !== null && answer.key === key;
  // Refused: the API said no, in a sentence to show, and asking again would get the same answer.
  // Failed: the price check did not get through, and "Try again" might.
  const refused = fresh && answer.error instanceof ApiError && answer.error.refused;
  const failed = fresh && answer.error !== undefined && !refused;
  const waiting = key !== "" && !fresh;
  const problems = quoteProblems(refused ? answer.error : null, sent);
  // What is shown: the last good answer, dimmed while a newer one is awaited, and nothing once refused.
  const quote = refused || failed ? null : lastQuote;
  const stale = waiting && quote !== null;
  const quoteLines = new Map<string, QuoteLine>(quote?.lines.map((line) => [line.product_unit_id, line]));
  const short = new Set(quote?.stock.filter((one) => !one.enough).map((one) => one.product_id));
  const stockShort = quote !== null && !quote.can_confirm;

  const create = useCreateOrder();
  const intent = useRef<"draft" | "sell">("draft");

  // The browser's own prompt when leaving a sale that has lines.
  useEffect(() => {
    if (lines.length === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [lines.length]);

  // After a pack is added, its quantity takes the keyboard.
  useEffect(() => {
    if (focusKey === null || !lines.some((line) => line.key === focusKey)) return;
    document.querySelector<HTMLInputElement>(`[data-quantity="${CSS.escape(focusKey)}"]`)?.focus();
    setFocusKey(null);
  }, [focusKey, lines]);

  if (!allowed) return <NoAccessPage />;

  const waitingForChoices =
    places.isPending || (isId(fromAddress) && preset.isPending) || (seesEveryone && people.isPending);
  const loadFailed = places.error ?? (seesEveryone ? people.error : null);
  // The form needs customers and places to choose from; a role that cannot see them is told so.
  const limited = !can("customers.view") || !can("inventory.view");
  const limitedNote = limited ? (
    <Notice>
      Your role can make sales but not see all customers and vans. Ask an administrator to change the role.
    </Notice>
  ) : null;
  if (waitingForChoices || loadFailed) {
    return (
      <Page title="New sale" back={{ to: "/orders", label: "Orders" }}>
        {limitedNote}
        <Panel>
          {loadFailed ? (
            <Problem
              error={loadFailed}
              onRetry={() => {
                void places.refetch();
                void people.refetch();
              }}
            />
          ) : (
            <div className="flex flex-col gap-5" role="status" aria-label="Loading the form">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-10 w-full" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }

  function addLine(item: SellableItem) {
    setLines((now) =>
      now.some((line) => line.key === item.product_unit_id)
        ? now
        : [
            ...now,
            {
              key: item.product_unit_id,
              product_unit_id: item.product_unit_id,
              product_id: item.product_id,
              product_name: item.product_name,
              unit_name: item.unit_name,
              quantity: "1",
            },
          ],
    );
    setFocusKey(item.product_unit_id);
  }

  function save(confirm: boolean) {
    // Nothing is checked here: a missing customer or van is the API's to refuse, beside its field.
    create.mutate(
      {
        data: {
          id: orderId,
          customer_id: customer?.id ?? "",
          warehouse_id: placeId,
          lines: lines.map((line) => ({
            product_unit_id: line.product_unit_id,
            quantity: line.quantity.trim(),
          })),
          note: orNull(note),
          confirm,
          ...(seesEveryone ? { rep_id: repId } : {}),
        },
      },
      {
        onSuccess: (order) => {
          notify.done(confirm ? `${order.number} sold` : `${order.number} saved as a draft`);
          void navigate(`/orders/${order.id}`, { state: confirm ? { landed: order.status } : null });
        },
        onError: (error) => {
          // Another order holds this id: the next try is a new document.
          if (error instanceof ApiError && error.status === 409) setOrderId(crypto.randomUUID());
          // The van's stock moved since the last price: look again.
          if (error instanceof ApiError && error.code === "insufficient_stock") {
            setAnswer(null);
            setRetry((now) => now + 1);
          }
        },
      },
    );
  }

  const refusal = create.error instanceof ApiError ? create.error : null;
  const sellDisabled = lines.length === 0 || waiting || failed || stockShort;
  // Said beside the buttons whenever Sell now cannot be pressed, so the person is never left guessing.
  const whyNotSell =
    lines.length === 0
      ? "Add a product to sell."
      : stockShort
        ? "Not enough stock. Save as a draft or change the quantities."
        : failed
          ? "The prices could not be checked. Try again above."
          : waiting
            ? "Checking the stock"
            : "";
  const lineColumns: Column<Line>[] = [
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (line) => {
        const priced = quoteLines.get(line.product_unit_id);
        const name = priced?.product_name ?? line.product_name;
        return (
          <>
            {name}
            {short.has(line.product_id) ? (
              <span className="text-sm font-semibold text-ink-red max-md:block md:ml-2">
                Not enough stock
              </span>
            ) : null}
          </>
        );
      },
    },
    {
      id: "pack",
      header: "Pack",
      under: "product",
      cell: (line) => quoteLines.get(line.product_unit_id)?.unit_name ?? line.unit_name,
    },
    {
      id: "price",
      header: `Price (${currencyLabel})`,
      align: "end",
      cell: (line) => {
        const priced = quoteLines.get(line.product_unit_id);
        return priced ? <Money value={priced.unit_price} /> : DASH;
      },
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "end",
      essential: true,
      // Room for six figures in the box: a quantity is never hidden behind its own edge.
      width: "7.5rem",
      cell: (line) => (
        <Field
          label={`Quantity of ${line.product_name}, ${line.unit_name}`}
          labelHidden
          name={[`lines.${lines.indexOf(line)}.quantity`, `lines.${lines.indexOf(line)}.product_unit_id`]}
          error={problems.rows.get(line.key)}
        >
          <DecimalInput
            data-quantity={line.key}
            value={line.quantity}
            onChange={(event) => {
              const quantity = event.target.value;
              setLines((now) => now.map((one) => (one.key === line.key ? { ...one, quantity } : one)));
            }}
          />
        </Field>
      ),
    },
    {
      id: "rate",
      header: "Tax (%)",
      align: "end",
      cell: (line) => {
        const priced = quoteLines.get(line.product_unit_id);
        return priced ? <Quantity value={priced.tax_rate} /> : DASH;
      },
    },
    {
      id: "total",
      header: `Total (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (line) => {
        const priced = quoteLines.get(line.product_unit_id);
        return priced ? <Money value={priced.total} className={stale ? "opacity-60" : undefined} /> : DASH;
      },
    },
    {
      id: "remove",
      header: <span className="sr-only">Remove</span>,
      align: "end",
      essential: true,
      cell: (line) => (
        <Button
          size="sm"
          variant="quiet"
          aria-label={`Remove ${line.product_name}, ${line.unit_name}`}
          onClick={() => {
            // The keyboard goes on to the line that takes this one's place (or the one above, for the
            // last), so a person working down the lines keeps their place. With none left, the page's
            // heading takes it.
            const at = lines.indexOf(line);
            const next = lines[at + 1] ?? lines[at - 1];
            setLines((now) => now.filter((one) => one.key !== line.key));
            if (next) {
              window.setTimeout(() =>
                document.querySelector<HTMLElement>(`[data-quantity="${CSS.escape(next.key)}"]`)?.focus(),
              );
            }
          }}
        >
          <X aria-hidden="true" className="size-4 md:hidden" />
          <span className="max-md:sr-only">Remove</span>
        </Button>
      ),
    },
  ];

  return (
    <Page title="New sale" width="form" back={{ to: "/orders", label: "Orders" }}>
      {limitedNote}
      <Form
        error={create.error}
        // Enter in a field must not save the sale: there are two ways to save and the person picks one.
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
        }}
        onSubmit={() => save(intent.current === "sell")}
      >
        <Panel title="Sale">
          <FormSection columns={2}>
            <Field label="Customer" name="customer_id" required error={problems.named.get("customer_id")}>
              <Picker
                value={customer}
                onChange={setChosenCustomer}
                search={findCustomers}
                placeholder="Choose a customer"
                searchPlaceholder="Type a name or code"
              />
            </Field>
            <Field
              label="Sold from"
              name="warehouse_id"
              required
              error={problems.named.get("warehouse_id")}
              hint={
                places.data?.items.length === 0 && can("inventory.manage")
                  ? "No active vans or warehouses. Add one under Inventory."
                  : undefined
              }
            >
              <Select value={placeId} onChange={(event) => setChosenPlace(event.target.value)}>
                <option value="">Choose a van or warehouse</option>
                {places.data?.items.map((one) => (
                  <option key={one.id} value={one.id}>
                    {placeName(one)}
                  </option>
                ))}
              </Select>
            </Field>
            {seesEveryone && reps ? (
              <Field label="Sold by" name="rep_id" required>
                <Select value={repId} onChange={(event) => setChosenRep(event.target.value)}>
                  {reps.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.full_name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label="Note" name="note" hint="Shown on the order." className="sm:col-span-2">
              <Textarea value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
          </FormSection>
        </Panel>

        <Panel title="Products on this sale" flush>
          <DataTable
            caption="Products on this sale"
            columns={lineColumns}
            rows={lines}
            rowKey={(line) => line.key}
            empty={<Empty title="No products yet">Use Add products below.</Empty>}
          />
          {adding ? null : (
            <div className="border-t border-rule px-4 py-3">
              <Button onClick={() => setAdding(true)}>Add products</Button>
            </div>
          )}
        </Panel>

        {adding ? (
          <AddProducts
            key={`${customer?.id ?? ""} ${placeId}`}
            customerId={customer?.id}
            warehouseId={placeId || undefined}
            added={new Set(lines.map((line) => line.key))}
            onAdd={addLine}
            onFind={(item) => setFocusKey(item.product_unit_id)}
            onClose={() => setAdding(false)}
          />
        ) : null}

        <Panel title="Totals">
          <div aria-busy={waiting || undefined} className="flex flex-col gap-3">
            <Sums
              className={stale ? "opacity-60" : undefined}
              items={[
                {
                  label: `Subtotal (${currencyLabel})`,
                  value: quote ? <Money value={quote.subtotal} /> : undefined,
                },
                {
                  label: `Tax (${currencyLabel})`,
                  value: quote ? <Money value={quote.tax_total} /> : undefined,
                },
                {
                  label: `Total (${currencyLabel})`,
                  value: quote ? <Money value={quote.total} /> : undefined,
                  total: true,
                },
              ]}
            />
            {quote ? <p className="text-sm text-ink-2">Prices from {quote.price_list.name}</p> : null}
            {problems.loose.map((message) => (
              <Refusal key={message} small>
                {message}
              </Refusal>
            ))}
            {failed ? (
              <Problem
                error={answer?.error}
                onRetry={() => {
                  setAnswer(null);
                  setRetry((now) => now + 1);
                }}
              />
            ) : null}
            {quote ? (
              <div className={stale ? "opacity-60" : undefined}>
                {quote.can_confirm ? (
                  <p>Stock is there for every product.</p>
                ) : (
                  <div className="flex flex-col gap-1">
                    <h3 className="font-bold">Not enough stock</h3>
                    {quote.stock
                      .filter((one) => !one.enough)
                      .map((one) => (
                        <Refusal key={one.product_id} small>
                          {one.product_name}: on hand <Quantity value={one.on_hand} unit={one.base_unit} />,
                          needed <Quantity value={one.needed} unit={one.base_unit} />
                        </Refusal>
                      ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </Panel>

        {refusal?.code === "insufficient_stock" ? (
          <Notice className="mb-0">
            Nothing was saved. Save as a draft instead, or change the quantities.
          </Notice>
        ) : null}
        {refusal?.code === "offline" ? (
          <Notice className="mb-0">
            The sale may not have reached the server. Try again: it will not be recorded twice.
          </Notice>
        ) : null}

        <FormActions>
          <Button
            type="submit"
            variant="primary"
            disabled={sellDisabled}
            loading={create.isPending && intent.current === "sell"}
            onClick={() => {
              intent.current = "sell";
            }}
          >
            Sell now
          </Button>
          <Button
            type="submit"
            disabled={lines.length === 0}
            loading={create.isPending && intent.current === "draft"}
            onClick={() => {
              intent.current = "draft";
            }}
          >
            Save as draft
          </Button>
          <LinkButton to="/orders" variant="quiet">
            Cancel
          </LinkButton>
          <span role="status" className="text-sm font-medium text-ink-2">
            {whyNotSell}
          </span>
        </FormActions>
      </Form>
    </Page>
  );
}
