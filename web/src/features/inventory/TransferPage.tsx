// Move stock between two warehouses: typically loading a van from the main store. The API takes the
// stock out of one and puts it into the other in one step, or moves nothing at all.

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  getListStockBalancesQueryKey,
  useCreateTransfer,
  useListStockBalances,
  useListWarehouses,
} from "@/api/generated/endpoints/inventory/inventory";
import { isId, orNull, useCan } from "@/lib";
import {
  Button,
  Empty,
  Field,
  Form,
  FormActions,
  FormSection,
  LinkButton,
  NoAccessPage,
  notify,
  Page,
  Panel,
  Problem,
  Quantity,
  Select,
  Skeleton,
  Textarea,
} from "@/ui";
import { blankLine, type Line, ProductLines } from "./ProductLines";
import { newId, packToSend } from "./words";

/** How much of a product is in the warehouse the stock is leaving, as the API counts it. */
function OnHand({ warehouseId, line }: { warehouseId: string; line: Line }) {
  const productId = line.product?.id;
  const balance = useListStockBalances(
    { warehouse_id: warehouseId, product_id: productId ?? "", limit: 1 },
    { query: { enabled: isId(warehouseId) && !!productId } },
  );
  if (!isId(warehouseId) || !productId || !balance.data) return null;
  const row = balance.data.items[0];
  if (!row) return <span className="mt-0.5 block">None on hand here</span>;
  return (
    <span className="mt-0.5 block">
      On hand here: <Quantity value={row.quantity} unit={row.base_unit} />
      {row.pack_unit && row.whole_packs !== null && row.loose !== null ? (
        <>
          {" ("}
          <Quantity value={String(row.whole_packs)} unit={row.pack_unit} />
          {", "}
          <Quantity value={row.loose} unit={row.base_unit} />
          {")"}
        </>
      ) : null}
    </span>
  );
}

export function TransferPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const allowed = can("inventory.manage");

  const warehouses = useListWarehouses({ is_active: true, limit: 200 }, { query: { enabled: allowed } });
  const transfer = useCreateTransfer();
  const queryClient = useQueryClient();

  const [from, setFrom] = useState(() => (isId(params.get("from")) ? (params.get("from") ?? "") : ""));
  const [to, setTo] = useState(() => (isId(params.get("to")) ? (params.get("to") ?? "") : ""));
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [blankLine()]);
  // Made once, and again whenever anything is changed: repeating the same press cannot move stock
  // twice, and an edited move is a new one.
  const [id, setId] = useState(newId);

  if (!allowed) return <NoAccessPage />;

  const back = { to: "/inventory/balances", label: "Stock on hand" };

  if (warehouses.isPending || warehouses.error) {
    return (
      <Page title="Move stock" width="form" back={back}>
        <Panel>
          {warehouses.error ? (
            <Problem error={warehouses.error} onRetry={() => void warehouses.refetch()} />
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
  const choices = warehouses.data.items;
  if (choices.length < 2) {
    return (
      <Page title="Move stock" width="form" back={back}>
        <Panel>
          <Empty
            title="Two warehouses are needed"
            action={
              <LinkButton to="/inventory/warehouses/new" variant="primary">
                Add warehouse or van
              </LinkButton>
            }
          >
            Add the main store and a van to move stock between them.
          </Empty>
        </Panel>
      </Page>
    );
  }

  function edited() {
    setId(newId());
  }

  function submit() {
    transfer.mutate(
      {
        data: {
          id,
          from_warehouse_id: from,
          to_warehouse_id: to,
          ...(orNull(note) ? { note: orNull(note) } : {}),
          lines: lines.map((one) => {
            const pack = one.product ? packToSend(one.product, one.unitId) : undefined;
            return {
              product_id: one.product?.id ?? "",
              ...(pack ? { product_unit_id: pack } : {}),
              quantity: one.quantity.trim(),
            };
          }),
        },
      },
      {
        // A refused move says what the stock was; look at what is there now.
        onError: () => void queryClient.invalidateQueries({ queryKey: getListStockBalancesQueryKey() }),
        onSuccess: () => {
          notify.done(`Moved to ${choices.find((one) => one.id === to)?.name ?? "the other warehouse"}`);
          void navigate(`/inventory/balances?warehouse=${to}`);
        },
      },
    );
  }

  return (
    <Page title="Move stock" width="form" back={back}>
      <Form error={transfer.error} onSubmit={submit}>
        <Panel>
          <FormSection columns={2}>
            <Field label="From" name="from_warehouse_id" required>
              <Select
                value={from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  edited();
                }}
                required
              >
                <option value="">Choose where the stock is now</option>
                {choices
                  .filter((one) => one.id !== to)
                  .map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="To" name="to_warehouse_id" hint="For a van, choose the van to load." required>
              <Select
                value={to}
                onChange={(event) => {
                  setTo(event.target.value);
                  edited();
                }}
                required
              >
                <option value="">Choose where it is going</option>
                {choices
                  .filter((one) => one.id !== from)
                  .map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field
              label="Note"
              name="note"
              hint="For example the route or the load sheet number"
              className="sm:col-span-2"
            >
              <Textarea
                rows={2}
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  edited();
                }}
              />
            </Field>
          </FormSection>
        </Panel>

        <Panel title="Products">
          <ProductLines
            lines={lines}
            onChange={(index, change) => {
              edited();
              setLines((now) => now.map((one, at) => (at === index ? { ...one, ...change } : one)));
            }}
            onAdd={() => {
              edited();
              setLines((now) => [...now, blankLine()]);
            }}
            onRemove={(index) => {
              edited();
              setLines((now) => now.filter((_, at) => at !== index));
            }}
            beside={(line) => <OnHand warehouseId={from} line={line} />}
          />
        </Panel>

        <FormActions>
          <Button type="submit" variant="primary" loading={transfer.isPending}>
            Move stock
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
