// The price lists, and which one is the default: the one an order uses when its customer has none.

import { Link } from "react-router";
import { useListPriceLists, useUpdatePriceList } from "@/api/generated/endpoints/catalog/catalog";
import type { PriceListRead } from "@/api/generated/model";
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
  notify,
  Page,
  Panel,
  SearchBox,
  Select,
} from "@/ui";
import { IS_ACTIVE, TABLE_LINK } from "./words";

// A short list that is not paged, so it opens showing every list: which one is the default matters
// even when that one has been switched off.
const FILTERS = { q: "", state: "all" };

export function PriceListsPage() {
  const can = useCan();
  const [filters, setFilter] = useListParams(FILTERS);
  const allowed = can("catalog.view");
  const manage = can("catalog.manage");

  const lists = useListPriceLists(
    { q: filters.q || undefined, is_active: IS_ACTIVE[filters.state] },
    { query: { enabled: allowed } },
  );
  const update = useUpdatePriceList();

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  function makeDefault(list: PriceListRead) {
    update.mutate(
      { priceListId: list.id, data: { is_default: true } },
      {
        onSuccess: () => notify.done(`${list.name} is now the default price list`),
        onError: (error) => notify.problem(error),
      },
    );
  }

  const columns: Column<PriceListRead>[] = [
    {
      id: "name",
      header: "Price list",
      essential: true,
      fill: true,
      cell: (list) => (
        <Link to={`/catalog/price-lists/${list.id}`} title={list.name} className={TABLE_LINK}>
          {list.name}
        </Link>
      ),
    },
    { id: "currency", header: "Currency", cell: (list) => <span className="num">{list.currency}</span> },
    {
      id: "default",
      header: "Default",
      essential: true,
      cell: (list) =>
        list.is_default ? (
          <span className="font-bold">Default</span>
        ) : manage && list.is_active ? (
          <Button
            size="sm"
            loading={update.isPending && update.variables?.priceListId === list.id}
            disabled={update.isPending}
            aria-label={`Make default ${list.name}`}
            onClick={() => makeDefault(list)}
          >
            Make default
          </Button>
        ) : null,
    },
    { id: "state", header: "State", essential: true, cell: (list) => <InUse active={list.is_active} /> },
  ];

  // Said only when the whole set is in view and none of it is the default.
  const noDefault =
    manage && !filtered && lists.data && lists.data.length > 0 && !lists.data.some((list) => list.is_default);

  return (
    <Page
      title="Price lists"
      width="form"
      actions={
        manage ? (
          <LinkButton to="/catalog/price-lists/new" variant="primary">
            Add price list
          </LinkButton>
        ) : null
      }
    >
      {noDefault ? (
        <p className="mb-5 rounded-md border border-rule bg-page px-4 py-3">
          No list is the default, so orders without a price list are refused. Choose one with Make default.
        </p>
      ) : null}
      <FilterBar
        active={filters.state === FILTERS.state ? 0 : 1}
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search price lists"
            placeholder="Name"
          />
        }
      >
        <Field label="State">
          <Select value={filters.state} onChange={(event) => setFilter("state", event.target.value)}>
            <option value="all">All</option>
            <option value="active">Active</option>
            <option value="off">Switched off</option>
          </Select>
        </Field>
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Price lists"
          columns={columns}
          rows={lists.data}
          rowKey={(list) => list.id}
          loading={lists.isPending}
          error={lists.error}
          onRetry={() => void lists.refetch()}
          empty={
            filtered ? (
              <Empty
                title="No price lists match"
                action={
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                }
              >
                Try a different search, or show every state.
              </Empty>
            ) : (
              <Empty
                title="No price lists yet"
                action={
                  manage ? (
                    <LinkButton to="/catalog/price-lists/new" variant="primary">
                      Add price list
                    </LinkButton>
                  ) : undefined
                }
              >
                {manage
                  ? "A price list holds the price of each pack. Add one, then fill in its prices."
                  : "No price list has been set up yet. Ask an administrator."}
              </Empty>
            )
          }
        />
      </Panel>
    </Page>
  );
}
