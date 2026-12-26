// Adding a customer and changing one: the same form at two addresses. The shape every form follows:
// a page of its own, the browser's own checks only, and whatever the API says about a value shown
// beside the field of that name (which <Form> and <Field name> do between them).

import { useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router";
import { useListPriceLists } from "@/api/generated/endpoints/catalog/catalog";
import {
  useCreateCustomer,
  useListCustomerCategories,
  useReadCustomer,
  useUpdateCustomer,
} from "@/api/generated/endpoints/customers/customers";
import { useListRoutes } from "@/api/generated/endpoints/geography/geography";
import type { Channel, CustomerRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { only, orNull, useCan, useCompany } from "@/lib";
import {
  Button,
  DecimalInput,
  Field,
  Form,
  FormActions,
  FormSection,
  LinkButton,
  NoAccessPage,
  NotFoundPage,
  notify,
  Page,
  Panel,
  Problem,
  Select,
  Skeleton,
  TextInput,
} from "@/ui";
import { CHANNELS } from "./words";

// What the form holds. Every value is text, as it is in the fields; money and coordinates are never
// turned into numbers on their way to the API.
interface Values {
  name: string;
  code: string;
  channel: Channel;
  category_id: string;
  contact_name: string;
  phone: string;
  route_id: string;
  latitude: string;
  longitude: string;
  price_list_id: string;
  credit_limit: string;
}

const EMPTY: Values = {
  name: "",
  code: "",
  channel: "general_trade",
  category_id: "",
  contact_name: "",
  phone: "",
  route_id: "",
  latitude: "",
  longitude: "",
  price_list_id: "",
  credit_limit: "",
};

function fromRecord(customer: CustomerRead): Values {
  return {
    name: customer.name,
    code: customer.code,
    channel: customer.channel,
    category_id: customer.category_id ?? "",
    contact_name: customer.contact_name ?? "",
    phone: customer.phone ?? "",
    route_id: customer.route_id ?? "",
    latitude: customer.latitude ?? "",
    longitude: customer.longitude ?? "",
    price_list_id: customer.price_list_id ?? "",
    credit_limit: customer.credit_limit,
  };
}

/**
 * What the API takes for every field: text as typed (trimmed), and null for an optional field left
 * empty. A needed field left empty goes as it is, so the API's own sentence about it comes back.
 */
function toRequest(values: Values) {
  return {
    name: values.name.trim(),
    code: values.code.trim(),
    channel: values.channel,
    category_id: orNull(values.category_id),
    contact_name: orNull(values.contact_name),
    phone: orNull(values.phone),
    route_id: orNull(values.route_id),
    latitude: orNull(values.latitude),
    longitude: orNull(values.longitude),
    price_list_id: orNull(values.price_list_id),
    credit_limit: orNull(values.credit_limit),
  };
}

export function CustomerFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const { currencyLabel } = useCompany();
  const navigate = useNavigate();
  const allowed = can("customers.manage");

  const customer = useReadCustomer(id ?? "", { query: { enabled: allowed && editing } });
  const categories = useListCustomerCategories({ limit: 200 }, { query: { enabled: allowed } });
  // Routes and price lists belong to other areas. A role that may not see them does not get the field,
  // and what the customer already has there is left untouched.
  const seesRoutes = can("geography.view");
  const seesPriceLists = can("catalog.view");
  const routes = useListRoutes({ limit: 200 }, { query: { enabled: allowed && seesRoutes } });
  const priceLists = useListPriceLists(undefined, { query: { enabled: allowed && seesPriceLists } });

  const create = useCreateCustomer();
  const update = useUpdateCustomer();

  const form = useForm<Values>({
    defaultValues: EMPTY,
    // When the customer arrives (and if it is fetched again while the form is open), fill the fields
    // from it, but never write over something the person has typed.
    ...(customer.data ? { values: fromRecord(customer.data) } : {}),
    resetOptions: { keepDirtyValues: true },
  });

  if (!allowed) return <NoAccessPage />;
  if (editing && customer.error instanceof ApiError && customer.error.status === 404) {
    return <NotFoundPage title="Customer not found" back={{ to: "/customers", label: "Customers" }} />;
  }

  const back = editing
    ? { to: `/customers/${id}`, label: customer.data?.name ?? "Customer" }
    : { to: "/customers", label: "Customers" };
  const title = editing ? "Edit customer" : "Add customer";

  // The choices must be on screen before the form is, or a select would show its first option in
  // place of the customer's own. Only the lists this role is asked for: the others never arrive.
  const lists = [categories, ...(seesRoutes ? [routes] : []), ...(seesPriceLists ? [priceLists] : [])];
  const waiting = (editing && customer.isPending) || lists.some((query) => query.isPending);
  const failed = (editing ? customer.error : null) ?? lists.find((query) => query.error)?.error;
  if (failed || waiting) {
    return (
      <Page title={title} width="form" back={back}>
        <Panel>
          {failed ? (
            <Problem
              error={failed}
              onRetry={() => {
                for (const query of editing ? [customer, ...lists] : lists) {
                  if (query.error) void query.refetch();
                }
              }}
            />
          ) : (
            <div className="flex flex-col gap-5" role="status" aria-label="Loading the form">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-10 w-full" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }

  function save(values: Values) {
    const request = toRequest(values);
    if (id !== undefined) {
      // Send only what was changed, so two people editing different fields do not undo each other.
      const changed = Object.keys(form.formState.dirtyFields);
      if (changed.length === 0) {
        void navigate(`/customers/${id}`);
        return;
      }
      update.mutate(
        { itemId: id, data: only(request, changed) },
        {
          onSuccess: () => {
            notify.done("Changes saved");
            void navigate(`/customers/${id}`);
          },
        },
      );
    } else {
      // An empty credit limit is left out, so the API gives the customer its own starting value.
      const { credit_limit, ...rest } = request;
      create.mutate(
        { data: credit_limit === null ? rest : { ...rest, credit_limit } },
        {
          onSuccess: (created) => {
            notify.done("Customer added");
            void navigate(`/customers/${created.id}`);
          },
        },
      );
    }
  }

  const current = customer.data;
  // Offer what is in use, and what this customer already has even if it has since been switched off.
  const categoryChoices = categories.data?.items.filter(
    (one) => one.is_active || one.id === current?.category_id,
  );
  const routeChoices = routes.data?.items.filter((one) => one.is_active || one.id === current?.route_id);
  const priceListChoices = priceLists.data?.filter(
    (one) => one.is_active || one.id === current?.price_list_id,
  );

  return (
    <Page title={title} width="form" back={back}>
      <Form error={editing ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <FormSection title="The outlet" columns={2}>
            <Field
              label="Name"
              name="name"
              hint="As it is written on the shop front"
              className="sm:col-span-2"
              required
            >
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            <Field label="Code" name="code" hint="Your own short code for this customer" required>
              <TextInput {...form.register("code")} autoComplete="off" autoCapitalize="characters" />
            </Field>
            <Field label="Channel" name="channel" required>
              <Select {...form.register("channel")}>
                {CHANNELS.map((channel) => (
                  <option key={channel.value} value={channel.value}>
                    {channel.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Category" name="category_id">
              <Select {...form.register("category_id")}>
                <option value="">None</option>
                {categoryChoices?.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Phone" name="phone">
              <TextInput {...form.register("phone")} type="tel" autoComplete="off" />
            </Field>
            <Field label="Contact person" name="contact_name" className="sm:col-span-2">
              <TextInput {...form.register("contact_name")} autoComplete="off" />
            </Field>
          </FormSection>

          <FormSection title="Where it is" columns={2}>
            {routeChoices ? (
              <Field
                label="Route"
                name="route_id"
                hint="The round this customer is visited on"
                className="sm:col-span-2"
              >
                <Select {...form.register("route_id")}>
                  <option value="">None</option>
                  {routeChoices.map((route) => (
                    <option key={route.id} value={route.id}>
                      {route.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label="Latitude" name="latitude" hint="For example -1.2630">
              <DecimalInput {...form.register("latitude")} />
            </Field>
            <Field label="Longitude" name="longitude" hint="For example 36.8170">
              <DecimalInput {...form.register("longitude")} />
            </Field>
          </FormSection>

          <FormSection title="Terms" columns={2}>
            {priceListChoices ? (
              <Field
                label="Price list"
                name="price_list_id"
                hint="Left at None, the company's standard list is used"
              >
                <Select {...form.register("price_list_id")}>
                  <option value="">None</option>
                  {priceListChoices.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label={`Credit limit (${currencyLabel})`} name="credit_limit">
              <DecimalInput {...form.register("credit_limit")} />
            </Field>
          </FormSection>
        </Panel>

        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending || update.isPending}>
            {editing ? "Save changes" : "Add customer"}
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
