// Results for one piece of text, from orders, customers and products: up to five of each, for the
// kinds the role may see, each with a link to the full list filtered the same way. The page changes
// nothing, so it has no actions of its own.

import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useListProducts } from "@/api/generated/endpoints/catalog/catalog";
import { useListCustomers } from "@/api/generated/endpoints/customers/customers";
import { useListOrders } from "@/api/generated/endpoints/orders/orders";
import type { CustomerRead, OrderSummary, ProductRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { useCan, useCompany } from "@/lib";
import {
  type Column,
  DataTable,
  Empty,
  InUse,
  Money,
  orderStamp,
  Page,
  Panel,
  Problem,
  SearchBox,
  SerialLink,
  Stamp,
  TextLink,
  When,
} from "@/ui";
import { KINDS, type Kind, listAddress, PANEL_ROWS } from "./words";

/** What a panel needs of its call; every list hook answers with this much. */
interface Result<Row> {
  data: { items: Row[]; total: number } | undefined;
  isFetching: boolean;
  isPending: boolean;
  isSuccess: boolean;
  error: unknown;
  refetch: () => unknown;
}

export function SearchPage() {
  const can = useCan();
  const { currencyLabel } = useCompany();
  const [params, setParams] = useSearchParams();
  const q = (params.get("q") ?? "").trim();

  const allowed = {
    orders: can(KINDS.orders.permission),
    customers: can(KINDS.customers.permission),
    products: can(KINDS.products.permission),
  };
  const searchable = allowed.orders || allowed.customers || allowed.products;
  const asking = q !== "";
  // The field names only the kinds this role may look through.
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => allowed[kind]);
  const fieldLabel = `Search ${kinds.map((kind) => KINDS[kind].noun).join(", ")}`;
  const fieldHint = kinds.length === 1 && allowed.products ? "Name or SKU" : "Number, name, code or phone";

  // One call a kind, made together, and only for a kind the role may see and only with something to find.
  const ask = { q, limit: PANEL_ROWS, offset: 0 };
  const orders = useListOrders(ask, { query: { enabled: asking && allowed.orders } });
  const customers = useListCustomers(ask, { query: { enabled: asking && allowed.customers } });
  const products = useListProducts(ask, { query: { enabled: asking && allowed.products } });

  // The field names its text in the address, so Back returns to the search before this one.
  function search(text: string) {
    setParams(text ? { q: text } : {});
  }

  const shown = [
    allowed.orders ? orders : null,
    allowed.customers ? customers : null,
    allowed.products ? products : null,
  ].filter((one) => one !== null);

  const refused = shown.map((one) => one.error).find((e) => e instanceof ApiError && e.status === 422);
  const nothingAnywhere =
    asking && shown.length > 0 && shown.every((one) => one.isSuccess && one.data?.total === 0);

  let body: ReactNode;
  if (!searchable) {
    body = (
      <Panel>
        <Empty title="Nothing to search">
          Your role cannot see orders, customers or products. Ask an administrator if you need access.
        </Empty>
      </Panel>
    );
  } else if (!asking) {
    body = (
      <Panel>
        <Empty title="Search Tandaza">{invitation(allowed)}</Empty>
      </Panel>
    );
  } else if (refused) {
    body = (
      <Panel>
        <Problem error={refused} />
      </Panel>
    );
  } else if (nothingAnywhere) {
    body = (
      <Panel>
        <Empty title={`No results for "${q}"`}>
          Check the spelling, or try part of a name, a code or an order number.
        </Empty>
      </Panel>
    );
  } else {
    const orderColumns: Column<OrderSummary>[] = [
      {
        id: "number",
        header: "No.",
        essential: true,
        cell: (order) => <SerialLink to={`/orders/${order.id}`}>{order.number}</SerialLink>,
      },
      {
        id: "customer",
        header: "Customer",
        fill: true,
        under: "number",
        cell: (order) => (
          <span className="block">
            {allowed.customers ? (
              <TextLink to={`/customers/${order.customer.id}`}>{order.customer.name}</TextLink>
            ) : (
              order.customer.name
            )}
            <span className="num block text-sm text-ink-2">{order.customer.code}</span>
          </span>
        ),
      },
      {
        id: "total",
        header: `Total (${currencyLabel})`,
        align: "end",
        essential: true,
        cell: (order) => <Money value={order.total} />,
      },
      {
        id: "status",
        header: "Status",
        under: "total",
        cell: (order) => {
          const stamp = orderStamp(order.status);
          return <Stamp tone={stamp.tone}>{stamp.label}</Stamp>;
        },
      },
      { id: "ordered", header: "Ordered", cell: (order) => <When value={order.ordered_at} show="both" /> },
      { id: "rep", header: "Sold by", cell: (order) => order.rep.full_name },
    ];

    const customerColumns: Column<CustomerRead>[] = [
      {
        id: "name",
        header: "Name",
        essential: true,
        fill: true,
        cell: (customer) => (
          <span className="block">
            <TextLink to={`/customers/${customer.id}`}>{customer.name}</TextLink>
            <Off active={customer.is_active} />
          </span>
        ),
      },
      {
        id: "code",
        header: "Code",
        essential: true,
        cell: (customer) => <span className="num">{customer.code}</span>,
      },
      { id: "route", header: "Route", cell: (customer) => customer.route?.name ?? null },
      {
        id: "phone",
        header: "Phone",
        cell: (customer) => (customer.phone ? <span className="num">{customer.phone}</span> : null),
      },
    ];

    const productColumns: Column<ProductRead>[] = [
      {
        id: "name",
        header: "Name",
        essential: true,
        fill: true,
        cell: (product) => (
          <span className="block">
            <TextLink to={`/catalog/products/${product.id}`}>{product.name}</TextLink>
            <Off active={product.is_active} />
          </span>
        ),
      },
      {
        id: "sku",
        header: "SKU",
        essential: true,
        cell: (product) => <span className="num">{product.sku}</span>,
      },
      { id: "category", header: "Category", cell: (product) => product.category?.name ?? null },
      { id: "packs", header: "Packs", cell: (product) => product.units.map((unit) => unit.name).join(", ") },
    ];

    body = (
      <div className="flex flex-col gap-6">
        {allowed.orders ? (
          <ResultPanel
            kind="orders"
            q={q}
            result={orders}
            columns={orderColumns}
            rowKey={(order) => order.id}
          />
        ) : null}
        {allowed.customers ? (
          <ResultPanel
            kind="customers"
            q={q}
            result={customers}
            columns={customerColumns}
            rowKey={(customer) => customer.id}
          />
        ) : null}
        {allowed.products ? (
          <ResultPanel
            kind="products"
            q={q}
            result={products}
            columns={productColumns}
            rowKey={(product) => product.id}
          />
        ) : null}
      </div>
    );
  }

  return (
    <Page title={asking ? `Results for "${q}"` : "Search"}>
      <div className="flex flex-col gap-6">
        {searchable ? (
          <SearchBox value={q} onChange={search} label={fieldLabel} placeholder={fieldHint} focusOnOpen />
        ) : null}
        {body}
      </div>
    </Page>
  );
}

interface ResultPanelProps<Row> {
  kind: Kind;
  q: string;
  result: Result<Row>;
  columns: Column<Row>[];
  rowKey: (row: Row) => string;
}

/** One kind's few rows, and the way on to the whole list. Each panel has its own loading and failure. */
function ResultPanel<Row>({ kind, q, result, columns, rowKey }: ResultPanelProps<Row>) {
  const { title, noun } = KINDS[kind];
  const rows = result.data?.items;
  const total = result.data?.total ?? 0;
  // A refusal cannot be cured by asking again, so it has no button.
  const refusedForRole = result.error instanceof ApiError && result.error.status === 403;

  return (
    <Panel title={title} flush>
      <DataTable
        caption={`${title} matching "${q}"`}
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        loadingRows={3}
        loading={result.isFetching && result.isPending}
        error={result.error}
        onRetry={refusedForRole ? undefined : () => void result.refetch()}
        empty={<Empty title={`No ${noun} match "${q}"`} />}
      />
      {rows && total > 0 ? (
        <div className="border-t border-rule px-4 py-3 text-sm">
          <TextLink to={listAddress(kind, q)}>
            {total > rows.length ? `See all ${total} ${noun}` : `Open in ${title}`}
          </TextLink>
        </div>
      ) : null}
    </Panel>
  );
}

/** After a name: says in words that the record is switched off, and nothing for one in use. */
function Off({ active }: { active: boolean }) {
  return active ? null : (
    <span className="ml-3 text-sm">
      <InUse active={false} />
    </span>
  );
}

/** What can be typed, for the kinds the role may look through. */
function invitation(allowed: Record<Kind, boolean>): string {
  const parts = [
    allowed.orders ? "an order number" : null,
    allowed.customers ? "a customer's name, code or phone" : null,
    allowed.products ? "a product's name or SKU" : null,
  ].filter((one) => one !== null);
  const last = parts.pop();
  return `Type ${parts.length > 0 ? `${parts.join(", ")}, or ` : ""}${last}.`;
}
