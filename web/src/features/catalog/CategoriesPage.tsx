// Product categories: how the company groups what it sells. Reached from the products page.

import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import {
  useListProductCategories,
  useUpdateProductCategory,
} from "@/api/generated/endpoints/catalog/catalog";
import type { ProductCategoryRead } from "@/api/generated/model";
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
  Pager,
  Panel,
  SearchBox,
  Select,
} from "@/ui";
import { IS_ACTIVE, TABLE_LINK } from "./words";

const FILTERS = { q: "", state: "active" };

export function CategoriesPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS);
  const allowed = can("catalog.view");
  const manage = can("catalog.manage");

  const categories = useListProductCategories(
    {
      q: filters.q || undefined,
      is_active: IS_ACTIVE[filters.state],
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const update = useUpdateProductCategory();

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  function switchTo(category: ProductCategoryRead, active: boolean) {
    update.mutate(
      { itemId: category.id, data: { is_active: active } },
      {
        onSuccess: () => notify.done(`${category.name} switched ${active ? "on" : "off"}`),
        onError: (error) => notify.problem(error),
      },
    );
  }

  const columns: Column<ProductCategoryRead>[] = [
    {
      id: "name",
      header: "Name",
      essential: true,
      fill: true,
      cell: (category) =>
        manage ? (
          <Link to={`/catalog/categories/${category.id}/edit`} title={category.name} className={TABLE_LINK}>
            {category.name}
          </Link>
        ) : (
          <span className="font-semibold" title={category.name}>
            {category.name}
          </span>
        ),
    },
    {
      id: "state",
      header: "State",
      essential: true,
      cell: (category) => <InUse active={category.is_active} />,
    },
    ...(manage
      ? [
          {
            id: "switch",
            header: <span className="sr-only">Switch on or off</span>,
            align: "end",
            essential: true,
            cell: (category) => (
              <Button
                size="sm"
                loading={update.isPending && update.variables?.itemId === category.id}
                disabled={update.isPending}
                aria-label={`${category.is_active ? "Switch off" : "Switch on"} ${category.name}`}
                onClick={() => switchTo(category, !category.is_active)}
              >
                {category.is_active ? "Switch off" : "Switch on"}
              </Button>
            ),
          } satisfies Column<ProductCategoryRead>,
        ]
      : []),
  ];

  return (
    <Page
      title="Categories"
      back={{ to: "/catalog/products", label: "Products" }}
      width="form"
      actions={
        manage ? (
          <LinkButton to="/catalog/categories/new" variant="primary">
            Add category
          </LinkButton>
        ) : null
      }
    >
      <FilterBar
        active={filters.state === FILTERS.state ? 0 : 1}
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search categories"
            placeholder="Name"
          />
        }
      >
        <Field label="State">
          <Select value={filters.state} onChange={(event) => setFilter("state", event.target.value)}>
            <option value="active">Active</option>
            <option value="off">Switched off</option>
            <option value="all">All</option>
          </Select>
        </Field>
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Product categories"
          columns={columns}
          rows={categories.data?.items}
          rowKey={(category) => category.id}
          loading={categories.isFetching && (categories.isPending || categories.isPlaceholderData)}
          error={categories.error}
          onRetry={() => void categories.refetch()}
          empty={
            filtered ? (
              <Empty
                title="No categories match"
                action={
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                }
              >
                Try a different search, or show switched-off categories too.
              </Empty>
            ) : (
              <Empty
                title="No categories yet"
                action={
                  manage ? (
                    <LinkButton to="/catalog/categories/new" variant="primary">
                      Add category
                    </LinkButton>
                  ) : undefined
                }
              >
                {manage
                  ? "Categories group your products. Add the first one with Add category."
                  : "Categories group your products. Ask an administrator to add them."}
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={categories.data?.total}
          onPage={paging.setPage}
          noun="categories"
        />
      </Panel>
    </Page>
  );
}
