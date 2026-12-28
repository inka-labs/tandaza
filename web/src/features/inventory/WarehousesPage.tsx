// Warehouses and vans: the main store and every van, and who drives each one. Anyone who may see
// stock may see this list; changing it is for those who manage stock.

import { keepPreviousData } from "@tanstack/react-query";
import { useListWarehouses } from "@/api/generated/endpoints/inventory/inventory";
import { WarehouseKind, type WarehouseRead } from "@/api/generated/model";
import { oneOf, useCan, useListParams } from "@/lib";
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
  TextLink,
} from "@/ui";
import { KINDS, kindName } from "./words";

const FILTERS = { q: "", kind: "", state: "active" };

/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

// What each filter must look like to be taken from the address; one that does not fit is not set.
const SHAPES = { kind: oneOf(KINDS.map((one) => one.value)), state: oneOf(Object.keys(IS_ACTIVE)) };

export function WarehousesPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, { pageSize: 50, shapes: SHAPES });
  const allowed = can("inventory.view");
  const manage = can("inventory.manage");

  const warehouses = useListWarehouses(
    {
      q: filters.q || undefined,
      kind: (filters.kind || undefined) as WarehouseKind | undefined,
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
          <TextLink to={`/inventory/warehouses/${row.id}/edit`}>{row.name}</TextLink>
        ) : (
          <span className="font-semibold">{row.name}</span>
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
        <span className="flex items-center justify-end gap-1">
          {manage && row.is_active && row.kind === WarehouseKind.van ? (
            <LinkButton to={`/inventory/transfer?to=${row.id}`} variant="quiet" size="sm" about={row.name}>
              Load
            </LinkButton>
          ) : null}
          <LinkButton
            to={`/inventory/balances?warehouse=${row.id}`}
            variant="quiet"
            size="sm"
            about={row.name}
          >
            See stock
          </LinkButton>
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
