// One product: its details, its packs, and its price on every list. Read-only for a role that may
// only look; editable for one that manages the catalog.

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import {
  useAddProductUnit,
  useListProductCategories,
  useListProductPrices,
  useReadProduct,
  useRemoveProductUnit,
  useUpdateProduct,
  useUpdateProductUnit,
} from "@/api/generated/endpoints/catalog/catalog";
import type { ProductPriceRead, ProductRead, ProductUnitRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { currencyLabel, only, orNull, useCan } from "@/lib";
import {
  Button,
  Checkbox,
  type Column,
  DataTable,
  DecimalInput,
  Dialog,
  Empty,
  Fact,
  Facts,
  Field,
  Form,
  FormActions,
  InUse,
  Money,
  NoAccessPage,
  NotFoundPage,
  notify,
  Page,
  Panel,
  Problem,
  Quantity,
  Select,
  Skeleton,
  TextInput,
  TextLink,
} from "@/ui";

const LIST = { to: "/catalog/products", label: "Products" };

export function ProductPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const allowed = can("catalog.view");
  const manage = can("catalog.manage");

  const product = useReadProduct(id, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;
  if (product.error instanceof ApiError && product.error.status === 404) {
    return <NotFoundPage title="Product not found" back={LIST} />;
  }
  if (product.error) {
    return (
      <Page title="Product" back={LIST}>
        <Panel>
          <Problem error={product.error} onRetry={() => void product.refetch()} />
        </Panel>
      </Page>
    );
  }
  if (!product.data) {
    return (
      <Page title="Product" back={LIST}>
        <Panel>
          <div className="flex flex-col gap-4" role="status" aria-label="Loading the product">
            <Skeleton className="w-1/3" />
            <Skeleton className="w-1/2" />
            <Skeleton className="w-1/4" />
          </div>
        </Panel>
      </Page>
    );
  }

  const record = product.data;
  return (
    <Page
      title={record.name}
      meta={
        <>
          <span className="num">{record.sku}</span>
          {record.is_active ? null : (
            <>
              {" · "}
              <InUse active={false} />
            </>
          )}
        </>
      }
      back={LIST}
    >
      <div className="flex flex-col gap-6">
        {manage ? <DetailsForm product={record} /> : <Details product={record} />}
        <Packs product={record} manage={manage} />
        <Prices product={record} manage={manage} />
      </div>
    </Page>
  );
}

function Details({ product }: { product: ProductRead }) {
  return (
    <Panel title="Details">
      <Facts columns={2}>
        <Fact label="SKU">
          <span className="num">{product.sku}</span>
        </Fact>
        <Fact label="Name">{product.name}</Fact>
        <Fact label="Category">{product.category?.name ?? "None"}</Fact>
        <Fact label="Tax rate (%)">
          <Quantity value={product.tax_rate} />
        </Fact>
        <Fact label="State">
          <InUse active={product.is_active} />
        </Fact>
      </Facts>
    </Panel>
  );
}

interface DetailsValues {
  sku: string;
  name: string;
  category_id: string;
  tax_rate: string;
  is_active: boolean;
}

function fromProduct(product: ProductRead): DetailsValues {
  return {
    sku: product.sku,
    name: product.name,
    category_id: product.category_id ?? "",
    tax_rate: product.tax_rate,
    is_active: product.is_active,
  };
}

function DetailsForm({ product }: { product: ProductRead }) {
  const categories = useListProductCategories({ is_active: true, limit: 200 });
  const update = useUpdateProduct();
  const form = useForm<DetailsValues>({
    defaultValues: fromProduct(product),
    values: fromProduct(product),
    resetOptions: { keepDirtyValues: true },
  });

  // Offer what is in use, and what this product already has even if it has since been switched off.
  const choices = categories.data?.items;
  const own = product.category;
  const hasOwn = own && choices?.some((one) => one.id === own.id);

  function save(values: DetailsValues) {
    const request = {
      sku: values.sku.trim(),
      name: values.name.trim(),
      category_id: orNull(values.category_id ?? ""),
      tax_rate: values.tax_rate.trim(),
      is_active: values.is_active,
    };
    update.mutate(
      { productId: product.id, data: only(request, Object.keys(form.formState.dirtyFields)) },
      {
        onSuccess: (saved) => {
          form.reset(fromProduct(saved));
          notify.done("Product saved");
        },
      },
    );
  }

  return (
    <Form error={update.error} onSubmit={form.handleSubmit(save)}>
      <Panel title="Details">
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <Field label="SKU" name="sku" required>
            <TextInput {...form.register("sku")} autoComplete="off" autoCapitalize="characters" />
          </Field>
          <Field label="Name" name="name" required>
            <TextInput {...form.register("name")} autoComplete="off" />
          </Field>
          <Field label="Category" name="category_id">
            <Select {...form.register("category_id")} disabled={categories.isPending}>
              <option value="">No category</option>
              {own ? (
                <option value={own.id}>{choices && !hasOwn ? `${own.name} (switched off)` : own.name}</option>
              ) : null}
              {choices
                ?.filter((category) => category.id !== own?.id)
                .map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field
            label="Tax rate (%)"
            name="tax_rate"
            hint="Percent. Prices on price lists are before tax."
            required
          >
            <DecimalInput {...form.register("tax_rate")} />
          </Field>
          <Checkbox
            label="Active"
            hint="A product that is switched off cannot be sold."
            className="sm:col-span-2"
            {...form.register("is_active")}
          />
        </div>
      </Panel>
      <FormActions>
        <Button
          type="submit"
          variant="primary"
          loading={update.isPending}
          disabled={Object.keys(form.formState.dirtyFields).length === 0}
        >
          Save changes
        </Button>
      </FormActions>
    </Form>
  );
}

function Packs({ product, manage }: { product: ProductRead; manage: boolean }) {
  // The pack being changed, or null when the form below is for adding one.
  const [changing, setChanging] = useState<ProductUnitRead | null>(null);
  const [removing, setRemoving] = useState<ProductUnitRead | null>(null);
  const remove = useRemoveProductUnit();
  // The pack stock is counted in is the one the API marks, wherever it is in the list.
  const base = product.units.find((unit) => unit.is_base);

  function confirmRemove(unit: ProductUnitRead) {
    remove.mutate(
      { productId: product.id, unitId: unit.id },
      {
        onSuccess: () => {
          notify.done(`${unit.name} pack removed`);
          setRemoving(null);
        },
        onError: (error) => {
          notify.problem(error);
          setRemoving(null);
        },
      },
    );
  }

  const columns: Column<ProductUnitRead>[] = [
    {
      id: "name",
      header: "Pack",
      essential: true,
      fill: true,
      cell: (unit) =>
        manage && unit.sold ? (
          <span className="flex flex-col leading-tight">
            <span>{unit.name}</span>
            <span className="text-sm text-ink-2">Sold, so its size is fixed</span>
          </span>
        ) : (
          unit.name
        ),
    },
    {
      id: "factor",
      header: "Holds",
      align: "end",
      essential: true,
      cell: (unit) => <Quantity value={unit.factor} unit={base?.name} />,
    },
    ...(manage
      ? [
          {
            id: "actions",
            header: <span className="sr-only">Change or remove</span>,
            align: "end",
            essential: true,
            cell: (unit) => (
              <span className="inline-flex gap-2">
                {/* A sold pack keeps its size, so all that can change is its name. */}
                <Button size="sm" about={`${unit.name} pack`} onClick={() => setChanging(unit)}>
                  {unit.sold ? "Rename" : "Change"}
                </Button>
                {!unit.is_base && !unit.sold ? (
                  <Button
                    size="sm"
                    variant="danger"
                    about={`${unit.name} pack`}
                    onClick={() => setRemoving(unit)}
                  >
                    Remove
                  </Button>
                ) : null}
              </span>
            ),
          } satisfies Column<ProductUnitRead>,
        ]
      : []),
  ];

  return (
    <>
      <Panel title="Packs" flush>
        <DataTable
          caption="Packs of this product"
          columns={columns}
          rows={product.units}
          rowKey={(unit) => unit.id}
          empty={<Empty title="No packs" />}
        />
      </Panel>
      {manage ? (
        <PackForm
          key={changing?.id ?? "new"}
          product={product}
          changing={changing}
          isBase={changing?.is_base ?? false}
          onDone={() => setChanging(null)}
        />
      ) : null}
      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={removing ? `Remove the ${removing.name} pack?` : "Remove pack"}
        description="Its prices on every list go with it."
        footer={
          <>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => removing && confirmRemove(removing)}
            >
              Remove pack
            </Button>
            <Button variant="quiet" onClick={() => setRemoving(null)}>
              Keep it
            </Button>
          </>
        }
      />
    </>
  );
}

interface PackValues {
  name: string;
  factor: string;
}

/** Adds a pack, or, when one has been chosen in the table, changes it. */
function PackForm({
  product,
  changing,
  isBase,
  onDone,
}: {
  product: ProductRead;
  changing: ProductUnitRead | null;
  isBase: boolean;
  onDone: () => void;
}) {
  const add = useAddProductUnit();
  const change = useUpdateProductUnit();
  const start: PackValues = changing
    ? { name: changing.name, factor: changing.factor }
    : { name: "", factor: "" };
  const form = useForm<PackValues>({ defaultValues: start });
  // Read while drawing, so the form keeps track of what has been changed.
  const { dirtyFields } = form.formState;

  function save(values: PackValues) {
    const request = { name: values.name.trim(), factor: values.factor.trim() };
    if (changing) {
      const changed = Object.keys(dirtyFields);
      if (changed.length === 0) return onDone();
      change.mutate(
        { productId: product.id, unitId: changing.id, data: only(request, changed) },
        {
          onSuccess: () => {
            notify.done("Pack saved");
            onDone();
          },
        },
      );
    } else {
      add.mutate(
        { productId: product.id, data: request },
        {
          onSuccess: () => {
            notify.done("Pack added");
            form.reset({ name: "", factor: "" });
          },
        },
      );
    }
  }

  return (
    <Form error={changing ? change.error : add.error} onSubmit={form.handleSubmit(save)}>
      <Panel title={changing ? `Change the ${changing.name} pack` : "Add a pack"}>
        <div className="grid items-start gap-x-6 gap-y-5 sm:grid-cols-2">
          <Field label="Pack name" name="name" required>
            <TextInput {...form.register("name")} autoComplete="off" />
          </Field>
          {changing?.sold ? (
            <p className="text-ink-2 sm:pt-8">Sold, so its size is fixed.</p>
          ) : isBase ? null : (
            <Field
              label="Holds"
              name="factor"
              hint={
                changing
                  ? "How many of the smallest pack this pack holds. The size can change only while no order has sold the pack."
                  : "How many of the smallest pack this pack holds. A pack's size cannot be changed once it has been sold."
              }
              required
            >
              <DecimalInput {...form.register("factor")} />
            </Field>
          )}
        </div>
      </Panel>
      <FormActions>
        <Button
          type="submit"
          variant={changing ? "primary" : "secondary"}
          loading={add.isPending || change.isPending}
        >
          {changing ? "Save pack" : "Add pack"}
        </Button>
        {changing ? (
          <Button variant="quiet" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </FormActions>
    </Form>
  );
}

function Prices({ product, manage }: { product: ProductRead; manage: boolean }) {
  const prices = useListProductPrices(product.id);
  const base = product.units.find((unit) => unit.is_base);

  const columns: Column<ProductPriceRead>[] = [
    {
      id: "list",
      header: "Price list",
      essential: true,
      fill: true,
      cell: (row) => (
        <TextLink
          to={`/catalog/price-lists/${row.price_list.id}${manage ? `?q=${encodeURIComponent(product.sku)}` : ""}`}
        >
          {row.price_list.name}
        </TextLink>
      ),
    },
    {
      id: "currency",
      header: "Currency",
      under: "list",
      cell: (row) => <span className="num">{currencyLabel(row.price_list.currency)}</span>,
    },
    { id: "pack", header: "Pack", essential: true, cell: (row) => row.unit_name },
    {
      id: "factor",
      header: "Holds",
      align: "end",
      cell: (row) => <Quantity value={row.factor} unit={base?.name} />,
    },
    {
      id: "price",
      header: "Price (before tax)",
      align: "end",
      essential: true,
      cell: (row) =>
        row.price === null ? <span className="text-ink-2">No price yet</span> : <Money value={row.price} />,
    },
  ];

  return (
    <Panel title="Prices on every list" flush>
      <DataTable
        caption="Prices of this product on every price list"
        columns={columns}
        rows={prices.data}
        rowKey={(row) => `${row.price_list.id} ${row.product_unit_id}`}
        loading={prices.isPending}
        error={prices.error}
        onRetry={() => void prices.refetch()}
        empty={
          <Empty title="No price lists yet">
            {manage
              ? "Add a price list, then set a price for each pack on it."
              : "Prices appear here once a price list has been set up."}
          </Empty>
        }
      />
      {manage && prices.data && prices.data.length > 0 ? (
        <p className="border-t border-rule px-3 py-3 text-ink-2">
          To set or change a price, open the price list and find this product.
        </p>
      ) : null}
    </Panel>
  );
}
