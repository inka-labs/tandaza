// One payment as a document: the stamp that says where it stands, what was paid and by whom, the
// invoices it was set against, and, for accounts, the decision. Everything shown is from one read.

import { useId, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import {
  useConfirmPayment,
  useReadPayment,
  useRejectPayment,
} from "@/api/generated/endpoints/payments/payments";
import type { AllocationRead, PaymentRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { formatDay, stampDetail, useCan, useCompany } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Dialog,
  Empty,
  Fact,
  Facts,
  Field,
  Form,
  LinkButton,
  Money,
  NoAccessPage,
  NotFoundPage,
  notify,
  Page,
  Panel,
  Problem,
  paymentStamp,
  Serial,
  Skeleton,
  Stamp,
  Textarea,
  When,
} from "@/ui";
import { methodName, referenceLabel } from "./words";

type Decision = "confirm" | "reject";

export function PaymentPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const { currencyLabel, timezone } = useCompany();
  const location = useLocation();
  const allowed = can("payments.view");
  const [deciding, setDeciding] = useState<Decision | null>(null);
  // Set when the person has just made the decision on this page, so the stamp presses in once.
  const [justDecided, setJustDecided] = useState(false);

  const payment = useReadPayment(id, { query: { enabled: allowed } });

  // Back to the list as it was left, filters and page kept, when that is where the person came from.
  const from = (location.state as { from?: unknown } | null)?.from;
  const list = {
    to: typeof from === "string" && from.startsWith("/payments") ? from : "/payments",
    label: "Payments",
  };

  if (!allowed) return <NoAccessPage />;
  if (payment.error instanceof ApiError && payment.error.status === 404) {
    return <NotFoundPage title="Payment not found" back={list} />;
  }
  if (payment.error) {
    return (
      <Page title="Payment" back={list}>
        <Panel>
          <Problem error={payment.error} onRetry={() => void payment.refetch()} />
        </Panel>
      </Page>
    );
  }
  if (!payment.data) {
    return (
      <Page title="Payment" back={list}>
        <div className="flex flex-col gap-6" role="status" aria-label="Loading the payment">
          <Skeleton className="h-16 w-48" />
          <Panel>
            <div className="flex flex-col gap-4">
              <Skeleton className="w-1/3" />
              <Skeleton className="w-1/2" />
              <Skeleton className="w-1/4" />
            </div>
          </Panel>
        </div>
      </Page>
    );
  }

  const record = payment.data;
  const stamp = paymentStamp(record.status);
  const decided = record.status !== "pending";
  const detail = decided
    ? stampDetail(record.reviewed_at, record.reviewed_by?.full_name, timezone)
    : stampDetail(record.received_at, record.received_by.full_name, timezone);
  const decidable = can("payments.confirm") && record.status === "pending";

  const columns: Column<AllocationRead>[] = [
    {
      id: "invoice",
      header: "Invoice",
      essential: true,
      fill: true,
      cell: (row) =>
        can("orders.view_all") ? (
          <Link
            to={`/orders/${row.order_id}`}
            className="rounded-sm underline decoration-serial/35 underline-offset-4 hover:decoration-serial"
          >
            <Serial>{row.order.number}</Serial>
          </Link>
        ) : (
          <Serial>{row.order.number}</Serial>
        ),
    },
    {
      id: "amount",
      header: `Amount (${currencyLabel})`,
      align: "end",
      essential: true,
      cell: (row) => <Money value={row.amount} />,
    },
  ];

  return (
    <Page
      title={`Payment ${record.number}`}
      back={list}
      actions={
        decidable ? (
          <>
            <Button variant="primary" onClick={() => setDeciding("confirm")}>
              Confirm payment
            </Button>
            <Button variant="danger" onClick={() => setDeciding("reject")}>
              Reject payment
            </Button>
          </>
        ) : null
      }
    >
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Panel title="Payment">
          <div className="mb-6 flex flex-col items-start gap-5 sm:flex-row sm:justify-between">
            <Stamp tone={stamp.tone} size="lg" landing={justDecided} detail={detail} className="sm:order-2">
              {stamp.label}
            </Stamp>
            <div className="sm:order-1">
              <p className="text-sm text-ink-2">Amount ({currencyLabel})</p>
              <Money value={record.amount} className="text-3xl font-bold" />
            </div>
          </div>
          <Facts columns={2}>
            <Fact label="Customer">
              {can("customers.view") ? (
                <Link
                  to={`/customers/${record.customer_id}`}
                  className="font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
                >
                  {record.customer.name}
                </Link>
              ) : (
                record.customer.name
              )}{" "}
              <span className="num text-ink-2">{record.customer.code}</span>
            </Fact>
            <Fact label="Method">{methodName(record.method)}</Fact>
            {record.reference ? (
              <Fact label={referenceLabel(record.method)}>
                <span className="num">{record.reference}</span>
              </Fact>
            ) : null}
            {record.maturity_date ? (
              <Fact label="Can be banked from">{formatDay(record.maturity_date, "date")}</Fact>
            ) : null}
            <Fact label="Collected">
              <When value={record.received_at} show="both" /> by {record.received_by.full_name}
            </Fact>
            {decided && record.reviewed_at ? (
              <Fact label="Checked">
                <When value={record.reviewed_at} show="both" />
                {record.reviewed_by ? ` by ${record.reviewed_by.full_name}` : ""}
              </Fact>
            ) : null}
            {record.review_note ? (
              <Fact label={record.status === "rejected" ? "Reason" : "Accounts' note"}>
                <span className="whitespace-pre-line">{record.review_note}</span>
              </Fact>
            ) : null}
            {record.note ? (
              <Fact label="Note from collector">
                <span className="whitespace-pre-line">{record.note}</span>
              </Fact>
            ) : null}
          </Facts>
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Set against" flush>
            {record.status === "rejected" ? (
              <p className="border-b border-rule px-4 py-3 text-ink-2">
                This payment was rejected, so these amounts no longer count against the invoices.
              </p>
            ) : null}
            <DataTable
              caption="Invoices this payment was set against"
              columns={columns}
              rows={record.allocations}
              rowKey={(row) => row.order_id}
              empty={
                <Empty title="No invoice">
                  {record.status === "rejected"
                    ? "Nothing was set against an invoice."
                    : "Nothing was set against an invoice. The whole amount is on the customer's account as paid ahead."}
                </Empty>
              }
            />
            {record.status !== "rejected" && record.allocations.length > 0 ? (
              <p className="border-t border-rule px-4 py-3">
                <span className="text-ink-2">Left on the customer's account as paid ahead: </span>
                <Money value={record.unallocated} className="font-semibold" /> {currencyLabel}
              </p>
            ) : null}
          </Panel>
          <div className="flex flex-wrap items-center gap-3">
            {can("balances.view") ? (
              <LinkButton to={`/balances/customers/${record.customer_id}`}>Customer statement</LinkButton>
            ) : null}
            {can("payments.create") ? (
              <LinkButton to={`/payments/new?customer=${record.customer_id}`}>Record payment</LinkButton>
            ) : null}
          </div>
        </div>
      </div>

      {/* Stays up while the person reads what went wrong, even if the refetch has since ended the decision. */}
      {deciding ? (
        <DecisionDialog
          kind={deciding}
          payment={record}
          onClose={() => setDeciding(null)}
          onDecided={() => {
            setJustDecided(true);
            setDeciding(null);
          }}
          onStale={() => void payment.refetch()}
        />
      ) : null}
    </Page>
  );
}

interface DecisionDialogProps {
  kind: Decision;
  payment: PaymentRead;
  onClose: () => void;
  onDecided: () => void;
  /** The payment is not as the page thought it was: ask for it again. */
  onStale: () => void;
}

/** Confirming (a note, if any) or rejecting (a reason, needed). Mounted only while it is open. */
function DecisionDialog({ kind, payment, onClose, onDecided, onStale }: DecisionDialogProps) {
  const { currencyLabel } = useCompany();
  const formId = useId();
  const [text, setText] = useState("");
  const confirm = useConfirmPayment();
  const reject = useRejectPayment();
  const rejecting = kind === "reject";
  const action = rejecting ? reject : confirm;

  function send() {
    const note = text.trim();
    const options = {
      onSuccess: () => {
        notify.done(`Payment ${payment.number} ${rejecting ? "rejected" : "confirmed"}`);
        onDecided();
      },
      onError: (error: unknown) => {
        // Someone else decided first, or the payment is gone: what is behind this dialog is out of date.
        if (error instanceof ApiError && (error.code === "wrong_status" || error.code === "not_found")) {
          onStale();
        }
      },
    };
    if (rejecting) reject.mutate({ paymentId: payment.id, data: { note: text } }, options);
    else confirm.mutate({ paymentId: payment.id, data: note ? { note } : {} }, options);
  }

  return (
    <Dialog
      open
      // Not while the request is under way: the answer would have nowhere to land.
      onOpenChange={(open) => {
        if (!open && !action.isPending) onClose();
      }}
      title={rejecting ? "Reject this payment" : "Confirm this payment"}
      description={
        <>
          {payment.number}, {payment.customer.name}, <Money value={payment.amount} /> {currencyLabel}
        </>
      }
      footer={
        <>
          <Button
            type="submit"
            form={formId}
            variant={rejecting ? "danger" : "primary"}
            loading={action.isPending}
            autoFocus={!rejecting}
          >
            {rejecting ? "Reject payment" : "Confirm payment"}
          </Button>
          <Button variant="quiet" disabled={action.isPending} onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <Form id={formId} error={action.error} onSubmit={send}>
        {rejecting ? (
          <Field
            label="Reason"
            name="note"
            required
            hint="Say what accounts found, for example: the M-Pesa code is not on the statement. The amount goes back on the customer's account."
          >
            <Textarea value={text} onChange={(event) => setText(event.target.value)} />
          </Field>
        ) : (
          <Field label="Note (optional)" name="note">
            <Textarea value={text} maxLength={500} onChange={(event) => setText(event.target.value)} />
          </Field>
        )}
      </Form>
    </Dialog>
  );
}
