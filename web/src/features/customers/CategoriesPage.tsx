// Customer categories: the company's own way of grouping outlets (kiosk, mini mart, supermarket).

import { Link } from "react-router";
import {
  useListCustomerCategories,
  useUpdateCustomerCategory,
} from "@/api/generated/endpoints/customers/customers";
import type { CustomerCategoryRead } from "@/api/generated/model";
import { useCan, useListParams } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Empty,
  InUse,
  LinkButton,
  NoAccessPage,
  notify,
  Page,
  Pager,
  Panel,
} from "@/ui";

export function CategoriesPage() {
  const can = useCan();
  const [, , paging] = useListParams({});
  const allowed = can("customers.view");
  const manage = can("customers.manage");

  const categories = useListCustomerCategories(
    { limit: paging.limit, offset: paging.offset },
    { query: { enabled: allowed } },
  );
  const update = useUpdateCustomerCategory();

  if (!allowed) return <NoAccessPage />;

  function switchTo(category: CustomerCategoryRead, active: boolean) {
    update.mutate(
      { itemId: category.id, data: { is_active: active } },
      {
        onSuccess: () => notify.done(`${category.name} switched ${active ? "on" : "off"}`),
        onError: (error) => notify.problem(error),
      },
    );
  }

  const columns: Column<CustomerCategoryRead>[] = [
    {
      id: "name",
      header: "Name",
      essential: true,
      fill: true,
      cell: (category) =>
        manage ? (
          <Link
            to={`/customers/categories/${category.id}/edit`}
            className="font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
          >
            {category.name}
          </Link>
        ) : (
          <span className="font-semibold">{category.name}</span>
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
                // One save at a time: the button that was pressed shows it is working.
                loading={update.isPending && update.variables?.itemId === category.id}
                disabled={update.isPending}
                onClick={() => switchTo(category, !category.is_active)}
              >
                {category.is_active ? "Switch off" : "Switch on"}
                <span className="sr-only"> {category.name}</span>
              </Button>
            ),
          } satisfies Column<CustomerCategoryRead>,
        ]
      : []),
  ];

  return (
    <Page
      title="Customer categories"
      back={{ to: "/customers", label: "Customers" }}
      width="form"
      actions={
        manage ? (
          <LinkButton to="/customers/categories/new" variant="primary">
            Add category
          </LinkButton>
        ) : null
      }
    >
      <Panel flush>
        <DataTable
          caption="Customer categories"
          columns={columns}
          rows={categories.data?.items}
          rowKey={(category) => category.id}
          loading={categories.isPending}
          error={categories.error}
          onRetry={() => void categories.refetch()}
          empty={
            <Empty title="No categories yet">
              Categories group your customers by the kind of outlet they are, such as kiosk or supermarket.
            </Empty>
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
