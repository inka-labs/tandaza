// Warehouses and vans: the main store and every van, and who drives each one. Anyone who may see
// stock may see this list; changing it is for those who manage stock.

import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import { WarehouseKind, type WarehouseRead } from "@/api/generated/model";
import { useCan, useListParams } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Empty,
  Field,
  FilterBar,
  InUse,
  LinkButton,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  SearchBox,
  Select,
} from "@/ui";
import { isKind, KINDS, kindName } from "./words";

const FILTERS = { q: "", kind: "", state: "active" };

/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

export function WarehousesPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, 50);
  const allowed = can("inventory.view");
  const manage = can("inventory.manage");

  const warehouses = useListWarehouses(
    {
      q: filters.q || undefined,
      kind: isKind(filters.kind) ? filters.kind : undefined,
      is_active: IS_ACTIVE[filters.state],
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  const columns: Column<WarehouseRead>[] = [
    {
      id: "name",
      header: "Name",
      essential: true,
      fill: true,
      cell: (row) =>
        manage ? (
          <Link
            to={`/inventory/warehouses/${row.id}/edit`}
            title={row.name}
            className="font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
          >
            {row.name}
          </Link>
        ) : (
          <span className="font-semibold" title={row.name}>
            {row.name}
          </span>
        ),
    },
    { id: "code", header: "Code", cell: (row) => <span className="num">{row.code}</span> },
    { id: "kind", header: "Type", under: "name", cell: (row) => kindName(row.kind) },
    {
      id: "rep",
      header: "Rep",
      cell: (row) => row.assigned_user?.full_name ?? <span className="text-ink-2">No rep</span>,
    },
    { id: "state", header: "State", essential: true, cell: (row) => <InUse active={row.is_active} /> },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "end",
      essential: true,
      cell: (row) => (
        <span className="flex items-center justify-end gap-3">
          {manage && row.is_active && row.kind === WarehouseKind.van ? (
            <Link to={`/inventory/transfer?to=${row.id}`} aria-label={`Load ${row.name}`}>
              Load
            </Link>
          ) : null}
          <Link to={`/inventory/balances?warehouse=${row.id}`} aria-label={`See stock of ${row.name}`}>
            See stock
          </Link>
        </span>
      ),
    },
  ];

  return (
    <Page
      title="Warehouses and vans"
      actions={
        manage ? (
          <LinkButton to="/inventory/warehouses/new" variant="primary">
            Add warehouse or van
          </LinkButton>
        ) : null
      }
    >
      <FilterBar
        active={
          Object.entries(filters).filter(
            ([name, value]) => name !== "q" && value !== FILTERS[name as keyof typeof FILTERS],
          ).length
        }
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search warehouses"
            placeholder="Name or code"
          />
        }
      >
        <Field label="Type">
          <Select value={filters.kind} onChange={(event) => setFilter("kind", event.target.value)}>
            <option value="">All types</option>
            {KINDS.map((one) => (
              <option key={one.value} value={one.value}>
                {one.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="State">
          <Select value={filters.state} onChange={(event) => setFilter("state", event.target.value)}>
            <option value="active">Active</option>
            <option value="off">Switched off</option>
            <option value="all">All</option>
          </Select>
        </Field>
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter({ ...FILTERS })}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Warehouses and vans"
          columns={columns}
          rows={warehouses.data?.items}
          rowKey={(row) => row.id}
          loading={warehouses.isFetching && (warehouses.isPending || warehouses.isPlaceholderData)}
          error={warehouses.error}
          onRetry={() => void warehouses.refetch()}
          empty={
            filtered ? (
              <Empty title="Nothing matches">Try another search or choose State All.</Empty>
            ) : (
              <Empty
                title="No warehouses yet"
                action={
                  manage ? (
                    <LinkButton to="/inventory/warehouses/new" variant="primary">
                      Add warehouse or van
                    </LinkButton>
                  ) : undefined
                }
              >
                Add the main store first, then a van for each rep.
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={warehouses.data?.total}
          onPage={paging.setPage}
          noun="warehouses"
        />
      </Panel>
    </Page>
  );
}
