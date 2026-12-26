// The list of products: what the company sells, in which packs, at what tax rate.

import { keepPreviousData } from "@tanstack/react-query";
import { useListProductCategories, useListProducts } from "@/api/generated/endpoints/catalog/catalog";
import type { ProductRead } from "@/api/generated/model";
import { isId, useCan, useListParams } from "@/lib";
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
  Quantity,
  SearchBox,
  Select,
  TextLink,
} from "@/ui";
import { IS_ACTIVE, STATE_SHAPE } from "./words";

const FILTERS = { q: "", category: "", state: "active" };

// What each filter must look like to be taken from the address; one that does not fit is not set.
const SHAPES = { category: isId, state: STATE_SHAPE };

export function ProductsPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const allowed = can("catalog.view");
  const manage = can("catalog.manage");

  const products = useListProducts(
    {
      q: filters.q || undefined,
      category_id: filters.category || undefined,
      is_active: IS_ACTIVE[filters.state],
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const categories = useListProductCategories({ limit: 200 }, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );

  const columns: Column<ProductRead>[] = [
    {
      id: "name",
      header: "Product",
      essential: true,
      fill: true,
      cell: (product) => <TextLink to={`/catalog/products/${product.id}`}>{product.name}</TextLink>,
    },
    {
      id: "sku",
      header: "SKU",
      under: "name",
      cell: (product) => <span className="num">{product.sku}</span>,
    },
    {
      id: "category",
      header: "Category",
      cell: (product) => product.category?.name ?? <span className="text-ink-2">None</span>,
    },
    {
      id: "packs",
      header: "Packs",
      cell: (product) => product.units.map((unit) => unit.name).join(", "),
    },
    {
      id: "tax",
      header: "Tax rate (%)",
      align: "end",
      cell: (product) => <Quantity value={product.tax_rate} />,
    },
    {
      id: "state",
      header: "State",
      essential: true,
      cell: (product) => <InUse active={product.is_active} />,
    },
  ];

  return (
    <Page
      title="Products"
      actions={
        <>
          <LinkButton to="/catalog/categories" variant="quiet">
            Categories
          </LinkButton>
          {manage ? (
            <LinkButton to="/catalog/products/new" variant="primary">
              Add product
            </LinkButton>
          ) : null}
        </>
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
            label="Search products"
            placeholder="Name or SKU"
          />
        }
      >
        <Field label="Category">
          <Select value={filters.category} onChange={(event) => setFilter("category", event.target.value)}>
            <option value="">All categories</option>
            {categories.data?.items.map((category) => (
              <option key={category.id} value={category.id}>
                {category.is_active ? category.name : `${category.name} (switched off)`}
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
          <Button variant="quiet" onClick={() => setFilter(FILTERS)}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Products"
          columns={columns}
          rows={products.data?.items}
          rowKey={(product) => product.id}
          loading={products.isFetching && (products.isPending || products.isPlaceholderData)}
          error={products.error}
          onRetry={() => void products.refetch()}
          empty={
            filtered ? (
              <Empty
                title="No products match"
                action={
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                }
              >
                Try a different search, or show switched-off products too.
              </Empty>
            ) : (
              <Empty
                title="No products yet"
                action={
                  manage ? (
                    <LinkButton to="/catalog/products/new" variant="primary">
                      Add product
                    </LinkButton>
                  ) : undefined
                }
              >
                {manage
                  ? "Products you sell appear here. Add the first one with Add product."
                  : "Products you sell appear here. Ask an administrator to add them."}
              </Empty>
            )
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={products.data?.total}
          onPage={paging.setPage}
          noun="products"
        />
      </Panel>
    </Page>
  );
}
