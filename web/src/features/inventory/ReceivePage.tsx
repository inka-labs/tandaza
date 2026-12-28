// Record stock by hand: a delivery, an opening count, or a correction after a count. A delivery goes
// to the API as one document. An opening count or a correction is one entry a line, each under its
// own id, so a line that was recorded is never recorded twice.

import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  useCreateStockEntry,
  useListWarehouses,
  useReceiveStock,
} from "@/api/generated/endpoints/inventory/inventory";
import { ApiError, type FieldProblem } from "@/api/http";
import { isId, momentFromInput, orNull, useCan, useCompany } from "@/lib";
import {
  Button,
  DateTimeInput,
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
  Select,
  Skeleton,
  Textarea,
} from "@/ui";
import { blankLine, type Line, ProductLines } from "./ProductLines";
import { isRecording, newId, packToSend, RECORDINGS, type Recording } from "./words";

/** The API's words for what went wrong with one line, put under the name of that line's values. */
function lineProblems(error: unknown, index: number): FieldProblem[] {
  if (!(error instanceof ApiError)) return [];
  if (error.fields.length === 0)
    return [{ field: `lines.${index}`, message: error.detail, type: error.code }];
  return error.fields.map((one) =>
    ["quantity", "product_id", "product_unit_id"].includes(one.field)
      ? { ...one, field: `lines.${index}.${one.field}` }
      : one,
  );
}

export function ReceivePage() {
  const can = useCan();
  const { timezone } = useCompany();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const allowed = can("inventory.manage");

  const warehouses = useListWarehouses({ is_active: true, limit: 200 }, { query: { enabled: allowed } });
  const receive = useReceiveStock();
  const record = useCreateStockEntry();

  const [warehouse, setWarehouse] = useState(() => {
    const asked = params.get("warehouse");
    return isId(asked) ? asked : "";
  });
  const [kind, setKind] = useState<Recording>("receipt");
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(() => [blankLine()]);
  // The id a delivery is sent under. It is made once, and made again when anything is changed, so a
  // repeat of the same press records nothing twice and an edited one is a new record.
  const [documentId, setDocumentId] = useState(newId);
  // The refusals of a one-by-one recording, as one error the form can place beside the fields.
  const [problem, setProblem] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  // The numbers of the lines already recorded, kept for the message said when the last one is.
  const [recordedNumbers, setRecordedNumbers] = useState<string[]>([]);

  if (!allowed) return <NoAccessPage />;

  const recording = RECORDINGS.find((one) => one.value === kind) ?? RECORDINGS[0];
  const anyRecorded = lines.some((one) => one.recorded);
  const recordedCount = lines.filter((one) => one.recorded).length;

  /** A change to what is shared by every line: the lines not yet recorded must be sent under new ids. */
  function shared<Value>(set: (value: Value) => void) {
    return (value: Value) => {
      set(value);
      setDocumentId(newId());
      setLines((now) => now.map((one) => (one.recorded ? one : { ...one, entryId: newId(), note: null })));
    };
  }

  function changeLine(index: number, change: Partial<Line>) {
    setDocumentId(newId());
    setLines((now) =>
      now.map((one, at) => (at === index ? { ...one, ...change, entryId: newId(), note: null } : one)),
    );
  }

  function removeLine(index: number) {
    setDocumentId(newId());
    setLines((now) => now.filter((_, at) => at !== index));
  }

  /** Says the number of what was recorded ("GR-000012 recorded"), or the kind when the API sent none. */
  function leave(numbers: (string | null | undefined)[]) {
    const said = [...new Set(numbers.filter((one): one is string => !!one))];
    notify.done(said.length > 0 ? `${said.join(", ")} recorded` : (recording?.done ?? "Recorded"));
    void navigate(`/inventory/entries?warehouse=${warehouse}`);
  }

  const occurredAt = when ? momentFromInput(when, timezone) : undefined;

  function sendDelivery() {
    receive.mutate(
      {
        data: {
          id: documentId,
          warehouse_id: warehouse,
          ...(occurredAt ? { occurred_at: occurredAt } : {}),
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
      { onSuccess: (entries) => leave(entries.map((one) => one.document_number)) },
    );
  }

  async function sendOneByOne() {
    setBusy(true);
    setProblem(null);
    const found: FieldProblem[] = [];
    // The numbers of the lines recorded so far, on this press and on earlier ones.
    const numbers = [...recordedNumbers];
    let stopped = false;
    const next = [...lines];
    for (const [index, one] of lines.entries()) {
      if (one.recorded || stopped) continue;
      const pack = one.product ? packToSend(one.product, one.unitId) : undefined;
      try {
        const recorded = await record.mutateAsync({
          data: {
            id: one.entryId,
            warehouse_id: warehouse,
            product_id: one.product?.id ?? "",
            ...(pack ? { product_unit_id: pack } : {}),
            quantity: one.quantity.trim(),
            entry_type: kind,
            ...(kind === "adjustment" ? { direction: one.direction } : {}),
            ...(orNull(note) ? { note: orNull(note) } : {}),
            ...(occurredAt ? { occurred_at: occurredAt } : {}),
          },
        });
        next[index] = { ...one, recorded: true, note: null };
        if (recorded.document_number) numbers.push(recorded.document_number);
      } catch (error) {
        if (error instanceof ApiError && error.status !== 0 && error.status < 500) {
          found.push(...lineProblems(error, index));
          if (error.status === 403) notify.problem(error);
        } else {
          // Nothing came back, or the server was in trouble: say so on the line and stop. The line keeps
          // its id, so pressing the button again cannot record it twice.
          next[index] = { ...one, note: "Not recorded: try again." };
          stopped = true;
        }
      }
    }
    setLines(next);
    setRecordedNumbers(numbers);
    setBusy(false);
    if (found.length > 0)
      setProblem(new ApiError(422, "invalid_request", "Some lines were not recorded.", found, null));
    if (next.every((one) => one.recorded)) leave(numbers);
  }

  function submit() {
    if (kind === "receipt") sendDelivery();
    else void sendOneByOne();
  }

  const back = { to: "/inventory/balances", label: "Stock on hand" };

  if (warehouses.isPending || warehouses.error) {
    return (
      <Page title="Receive stock" width="form" back={back}>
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
  if (warehouses.data.items.length === 0) {
    return (
      <Page title="Receive stock" width="form" back={back}>
        <Panel>
          <Empty
            title="No warehouse to receive into"
            action={
              <LinkButton to="/inventory/warehouses/new" variant="primary">
                Add warehouse or van
              </LinkButton>
            }
          >
            Add a warehouse first.
          </Empty>
        </Panel>
      </Page>
    );
  }

  return (
    <Page title="Receive stock" width="form" back={back}>
      <Form error={kind === "receipt" ? receive.error : problem} onSubmit={submit}>
        <Panel>
          <FormSection columns={2}>
            <Field label="Warehouse" name="warehouse_id" required>
              <Select
                value={warehouse}
                onChange={(event) => shared(setWarehouse)(event.target.value)}
                disabled={anyRecorded}
                required
              >
                <option value="">Choose a warehouse</option>
                {warehouses.data.items.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="What are you recording?" name="entry_type" hint={recording?.hint} required>
              <Select
                value={kind}
                onChange={(event) => {
                  if (isRecording(event.target.value)) shared(setKind)(event.target.value);
                }}
                disabled={anyRecorded}
              >
                {RECORDINGS.map((one) => (
                  <option key={one.value} value={one.value}>
                    {one.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={recording?.when ?? "When"}
              name="occurred_at"
              hint="Leave empty for now. Pick an earlier time to catch up a record."
            >
              <DateTimeInput
                value={when}
                onChange={(event) => shared(setWhen)(event.target.value)}
                disabled={anyRecorded}
              />
            </Field>
            <Field label="Note" name="note" hint="For example the delivery note number">
              <Textarea rows={2} value={note} onChange={(event) => shared(setNote)(event.target.value)} />
            </Field>
          </FormSection>
        </Panel>

        <Panel title="Products">
          <ProductLines
            lines={lines}
            directions={kind === "adjustment"}
            onChange={changeLine}
            onAdd={() => {
              setDocumentId(newId());
              setLines((now) => [...now, blankLine()]);
            }}
            onRemove={removeLine}
          />
        </Panel>

        {anyRecorded && recordedCount < lines.length ? (
          <p role="status" className="font-medium">
            {recordedCount} of {lines.length} products recorded. Fix the others and press Record stock again.
          </p>
        ) : null}

        <FormActions>
          <Button type="submit" variant="primary" loading={receive.isPending || busy}>
            Record stock
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
