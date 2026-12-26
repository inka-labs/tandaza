// One price list: a price for every pack of every product on sale, edited in place and saved
// together with set_prices. The page never works a price out; what is typed goes to the API as
// text and what the API holds comes back as text.

import { keepPreviousData } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import {
  useListPrices,
  useReadPriceList,
  useRemovePrice,
  useSetPrices,
  useUpdatePriceList,
} from "@/api/generated/endpoints/catalog/catalog";
import type { PriceListRead, PriceRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { currencyLabel, oneOf, only, useCan, useListParams } from "@/lib";
import {
  Button,
  Checkbox,
  type Column,
  DataTable,
  DecimalInput,
  Dialog,
  Empty,
  Field,
  FilterBar,
  Form,
  FormActions,
  InUse,
  Money,
  NoAccessPage,
  NotFoundPage,
  notify,
  Page,
  Pager,
  Panel,
  Problem,
  Refusal,
  SearchBox,
  Select,
  Skeleton,
  TextInput,
  TextLink,
} from "@/ui";

const LIST = { to: "/catalog/price-lists", label: "Price lists" };
const FILTERS = { q: "", show: "" };
const PAGE = 50;

/** What the "Show" filter sends as `priced`. */
const PRICED: Record<string, boolean | undefined> = { waiting: false, priced: true };

// What each filter must look like to be taken from the address; one that does not fit is not set.
const SHAPES = { show: oneOf(Object.keys(PRICED)) };

/** One price typed and not yet saved. `label` names its pack for a message about it. */
interface Edit {
  text: string;
  label: string;
}

/**
 * What a message about one price is filed under. The API counts prices by their place in the request;
 * the page names them by pack, so a message can sit beside its row, or be read at the top when the
 * row is on another page. No dots: a dot in a name would read as a path.
 */
function rowName(row: Pick<PriceRead, "product_name" | "unit_name">): string {
  // Spaces are non-breaking too: the form reads a field's name as words split at plain spaces.
  return `${row.product_name} (${row.unit_name})`.replace(/[. ]/g, "\u00a0");
}

export function PriceListPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const allowed = can("catalog.view");
  const manage = can("catalog.manage");

  const list = useReadPriceList(id, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;
  if (list.error instanceof ApiError && list.error.status === 404) {
    return <NotFoundPage title="Price list not found" back={LIST} />;
  }
  if (list.error) {
    return (
      <Page title="Price list" back={LIST}>
        <Panel>
          <Problem error={list.error} onRetry={() => void list.refetch()} />
        </Panel>
      </Page>
    );
  }
  if (!list.data) {
    return (
      <Page title="Price list" back={LIST}>
        <Panel>
          <div className="flex flex-col gap-4" role="status" aria-label="Loading the price list">
            <Skeleton className="w-1/3" />
            <Skeleton className="w-1/2" />
          </div>
        </Panel>
      </Page>
    );
  }
  return <Loaded list={list.data} manage={manage} />;
}

function Loaded({ list, manage }: { list: PriceListRead; manage: boolean }) {
  const currency = currencyLabel(list.currency);
  const [filters, setFilter, paging] = useListParams(FILTERS, { pageSize: PAGE, shapes: SHAPES });
  // Prices typed and not yet saved, by pack. They are kept while the person searches and pages.
  const [edits, setEdits] = useState<ReadonlyMap<string, Edit>>(new Map());
  const [removing, setRemoving] = useState<PriceRead | null>(null);

  const prices = useListPrices(
    list.id,
    {
      q: filters.q || undefined,
      priced: PRICED[filters.show],
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { placeholderData: keepPreviousData } },
  );
  const save = useSetPrices();
  const remove = useRemovePrice();

  const filtered = filters.q !== "" || filters.show !== "";
  // Those with something typed in them: a cell emptied while it is being edited is not a change.
  const changes = [...edits.entries()].filter(([, edit]) => edit.text.trim() !== "");

  // The API names a refused price by its place in what was sent. Name it by its pack instead.
  const refused = useMemo(() => {
    const error = save.error;
    const sent = save.variables?.data.prices;
    if (!(error instanceof ApiError) || !sent) return error;
    const fields = error.fields.map((problem) => {
      const place = /^prices\.(\d+)\.price$/.exec(problem.field);
      const unit = place ? sent[Number(place[1])]?.product_unit_id : undefined;
      const label = unit ? edits.get(unit)?.label : undefined;
      return label ? { ...problem, field: label } : problem;
    });
    return new ApiError(error.status, error.code, error.detail, fields, error.body);
  }, [save.error, save.variables, edits]);

  function type(row: PriceRead, text: string) {
    setEdits((current) => {
      const next = new Map(current);
      // The text typed against the text stored, not a comparison of amounts: 100 typed over 100.00 is
      // a change, and the API decides what it means. Typing back exactly what is stored is none.
      if (text === (row.price ?? "")) next.delete(row.product_unit_id);
      else next.set(row.product_unit_id, { text, label: rowName(row) });
      return next;
    });
  }

  /** Leaving a cell empty puts back what was there: a price is removed on purpose, with Remove price. */
  function settle(row: PriceRead) {
    if (edits.get(row.product_unit_id)?.text.trim() === "") {
      setEdits((current) => {
        const next = new Map(current);
        next.delete(row.product_unit_id);
        return next;
      });
    }
  }

  function submit() {
    save.mutate(
      {
        priceListId: list.id,
        data: { prices: changes.map(([unit, edit]) => ({ product_unit_id: unit, price: edit.text.trim() })) },
      },
      {
        onSuccess: () => {
          setEdits(new Map());
          notify.done("Prices saved");
        },
      },
    );
  }

  function confirmRemove(row: PriceRead) {
    remove.mutate(
      { priceListId: list.id, productUnitId: row.product_unit_id },
      {
        onSuccess: () => {
          notify.done(`Price removed from ${row.product_name}, ${row.unit_name}`);
          setRemoving(null);
        },
      },
    );
  }

  function askToRemove(row: PriceRead | null) {
    remove.reset();
    setRemoving(row);
  }

  // The price as it is now: the same test that offers the button that opened the dialog.
  const standing = removing
    ? prices.data?.items.find((row) => row.product_unit_id === removing.product_unit_id)
    : undefined;

  const columns: Column<PriceRead>[] = [
    {
      id: "product",
      header: "Product",
      essential: true,
      fill: true,
      cell: (row) => <TextLink to={`/catalog/products/${row.product_id}`}>{row.product_name}</TextLink>,
    },
    { id: "sku", header: "SKU", under: "product", cell: (row) => <span className="num">{row.sku}</span> },
    { id: "pack", header: "Pack", essential: true, cell: (row) => row.unit_name },
    {
      id: "price",
      header: `Price (${currency})`,
      align: "end",
      width: manage ? "11rem" : undefined,
      essential: true,
      cell: (row) => {
        if (!manage) {
          return row.price === null ? (
            <span className="text-ink-2">No price yet</span>
          ) : (
            <Money value={row.price} />
          );
        }
        const edit = edits.get(row.product_unit_id);
        const name = rowName(row);
        return (
          <div className="ml-auto flex w-36 flex-col items-end gap-1 py-1 md:w-44">
            <Field
              label={`Price for ${row.product_name}, ${row.unit_name}`}
              labelHidden
              name={name}
              className="w-full"
            >
              <DecimalInput
                className="px-2"
                value={edit?.text ?? row.price ?? ""}
                onChange={(event) => type(row, event.target.value)}
                onBlur={() => settle(row)}
              />
            </Field>
            {edit && edit.text.trim() !== "" ? (
              <span className="text-sm font-medium">Changed</span>
            ) : row.price === null ? (
              <span className="text-sm text-ink-2">No price yet</span>
            ) : (
              <Button
                variant="quiet"
                size="sm"
                about={`${row.product_name}, ${row.unit_name}`}
                onClick={() => askToRemove(row)}
              >
                Remove price
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const table = (
    <Panel flush>
      <DataTable
        caption={`Prices on ${list.name}`}
        columns={columns}
        rows={prices.data?.items}
        rowKey={(row) => row.product_unit_id}
        loading={prices.isFetching && (prices.isPending || prices.isPlaceholderData)}
        error={prices.error}
        onRetry={() => void prices.refetch()}
        empty={
          filters.show === "waiting" && filters.q === "" ? (
            <Empty title="Every pack has a price">Nothing is waiting for a price on this list.</Empty>
          ) : filtered ? (
            <Empty
              title="No prices match"
              action={
                <Button size="sm" onClick={() => setFilter(FILTERS)}>
                  Clear filters
                </Button>
              }
            >
              Try a different search, or show every pack.
            </Empty>
          ) : (
            <Empty title="No products on sale">
              {manage
                ? "Add a product first. Its packs then appear here, waiting for a price."
                : "Nothing is on sale yet."}
            </Empty>
          )
        }
      />
      <Pager
        page={paging.page}
        pageSize={paging.limit}
        total={prices.data?.total}
        onPage={paging.setPage}
        noun="packs"
      />
    </Panel>
  );

  return (
    <Page
      title={list.name}
      meta={
        <>
          {list.is_default ? <span className="font-bold text-ink">Default list · </span> : null}
          {list.is_active ? null : (
            <>
              <InUse active={false} /> ·{" "}
            </>
          )}
          Prices in {currency}, before tax
        </>
      }
      back={LIST}
    >
      <div className="flex flex-col gap-6">
        {manage ? <ListDetails list={list} /> : null}

        <FilterBar
          active={filters.show === "" ? 0 : 1}
          search={
            <SearchBox
              value={filters.q}
              onChange={(q) => setFilter("q", q)}
              label="Search prices"
              placeholder="Product name or SKU"
            />
          }
        >
          <Field label="Show">
            <Select value={filters.show} onChange={(event) => setFilter("show", event.target.value)}>
              <option value="">All packs</option>
              <option value="waiting">Waiting for a price</option>
              <option value="priced">With a price</option>
            </Select>
          </Field>
        </FilterBar>

        {manage ? (
          <Form error={refused} onSubmit={submit} className="gap-0">
            {table}
            {changes.length > 0 ? (
              <Panel className="sticky bottom-0 z-10 mt-4 shadow-float">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-semibold" role="status">
                    {changes.length === 1 ? "1 change not saved" : `${changes.length} changes not saved`}
                  </p>
                  <FormActions className="ml-auto">
                    <Button type="submit" variant="primary" loading={save.isPending}>
                      Save prices
                    </Button>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setEdits(new Map());
                        save.reset();
                      }}
                    >
                      Discard changes
                    </Button>
                  </FormActions>
                </div>
              </Panel>
            ) : null}
          </Form>
        ) : (
          table
        )}
      </div>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) askToRemove(null);
        }}
        possible={!!standing && standing.price !== null}
        title="Remove this price?"
        description={
          removing
            ? `${removing.product_name}, ${removing.unit_name} will have no price on ${list.name}, so it cannot be sold from this list.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="danger"
              loading={remove.isPending}
              onClick={() => removing && confirmRemove(removing)}
            >
              Remove price
            </Button>
            <Button variant="quiet" onClick={() => askToRemove(null)}>
              Keep it
            </Button>
          </>
        }
      >
        <Refusal error={remove.error} />
      </Dialog>
    </Page>
  );
}

interface DetailsValues {
  name: string;
  is_active: boolean;
}

/** The list's own details, for a role that manages the catalog. */
function ListDetails({ list }: { list: PriceListRead }) {
  const update = useUpdatePriceList();
  const makeDefault = useUpdatePriceList();
  const current: DetailsValues = { name: list.name, is_active: list.is_active };
  const form = useForm<DetailsValues>({
    defaultValues: current,
    values: current,
    resetOptions: { keepDirtyValues: true },
  });
  const dirty = Object.keys(form.formState.dirtyFields);

  return (
    <Form
      error={update.error}
      onSubmit={form.handleSubmit((values) =>
        update.mutate(
          {
            priceListId: list.id,
            data: only({ name: values.name.trim(), is_active: values.is_active }, dirty),
          },
          {
            onSuccess: (saved) => {
              form.reset({ name: saved.name, is_active: saved.is_active });
              notify.done("Price list saved");
            },
          },
        ),
      )}
    >
      <Panel title="Details">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <Field label="Name" name="name" required className="min-w-64 flex-1">
            <TextInput {...form.register("name")} autoComplete="off" />
          </Field>
          <Checkbox label="Active" className="h-10 items-center" {...form.register("is_active")} />
          <FormActions>
            <Button type="submit" loading={update.isPending} disabled={dirty.length === 0}>
              Save changes
            </Button>
            {/* A default that is switched off would refuse every sale that falls back on it. */}
            {list.is_default || !list.is_active ? null : (
              <Button
                loading={makeDefault.isPending}
                onClick={() =>
                  makeDefault.mutate(
                    { priceListId: list.id, data: { is_default: true } },
                    {
                      onSuccess: () => notify.done(`${list.name} is now the default price list`),
                      onError: (error) => notify.problem(error),
                    },
                  )
                }
              >
                Make default
              </Button>
            )}
          </FormActions>
        </div>
      </Panel>
    </Form>
  );
}
