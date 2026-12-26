// Adding a product with its packs. A product always has a base pack (the smallest amount it is sold
// in, which stock is counted in), so the form opens with one.

import { useFieldArray, useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { useCreateProduct, useListProductCategories } from "@/api/generated/endpoints/catalog/catalog";
import { orNull, useCan } from "@/lib";
import {
  Button,
  DecimalInput,
  Field,
  Form,
  FormActions,
  FormSection,
  LinkButton,
  NoAccessPage,
  notify,
  Page,
  Panel,
  Select,
  TextInput,
} from "@/ui";

const LIST = { to: "/catalog/products", label: "Products" };

interface Values {
  sku: string;
  name: string;
  category_id: string;
  tax_rate: string;
  units: { name: string; factor: string }[];
}

const EMPTY: Values = {
  sku: "",
  name: "",
  category_id: "",
  tax_rate: "16.00",
  units: [{ name: "Packet", factor: "1" }],
};

export function ProductFormPage() {
  const can = useCan();
  const navigate = useNavigate();
  const allowed = can("catalog.manage");

  const categories = useListProductCategories(
    { is_active: true, limit: 200 },
    { query: { enabled: allowed } },
  );
  const create = useCreateProduct();
  const form = useForm<Values>({ defaultValues: EMPTY });
  const units = useFieldArray({ control: form.control, name: "units" });

  if (!allowed) return <NoAccessPage />;

  function save(values: Values) {
    create.mutate(
      {
        data: {
          sku: values.sku.trim(),
          name: values.name.trim(),
          category_id: orNull(values.category_id ?? ""),
          tax_rate: values.tax_rate.trim(),
          units: values.units.map((unit) => ({ name: unit.name.trim(), factor: unit.factor.trim() })),
        },
      },
      {
        onSuccess: (created) => {
          notify.done("Product added");
          void navigate(`/catalog/products/${created.id}`);
        },
        // A category switched off or removed since the form opened: ask again for the choices.
        onError: (error) => {
          if (error.code === "unknown_reference") void categories.refetch();
        },
      },
    );
  }

  return (
    <Page title="Add product" width="form" back={LIST}>
      <Form error={create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <FormSection title="Details" columns={2}>
            <Field label="SKU" name="sku" hint="Your own code for this product" required>
              <TextInput {...form.register("sku")} autoComplete="off" autoCapitalize="characters" />
            </Field>
            <Field label="Name" name="name" required>
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            <Field
              label="Category"
              name="category_id"
              hint={categories.error ? "Categories did not load." : undefined}
            >
              <Select {...form.register("category_id")} disabled={categories.isPending}>
                <option value="">No category</option>
                {categories.data?.items.map((category) => (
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
            {categories.error ? (
              <div className="sm:col-span-2">
                <Button size="sm" variant="quiet" onClick={() => void categories.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null}
          </FormSection>

          <FormSection
            title="Packs"
            description="The base unit is the smallest amount the product is sold in; stock is counted in it."
          >
            <div className="flex flex-col gap-5">
              {units.fields.map((unit, index) => (
                <div key={unit.id} className="grid items-start gap-x-6 gap-y-3 sm:grid-cols-2">
                  <Field label="Pack name" name={`units.${index}.name`} required>
                    <TextInput {...form.register(`units.${index}.name`)} autoComplete="off" />
                  </Field>
                  <Field
                    label="Base units in pack"
                    name={`units.${index}.factor`}
                    hint={index === 0 ? "Exactly one pack must hold 1: the base unit." : undefined}
                    required
                  >
                    <DecimalInput {...form.register(`units.${index}.factor`)} />
                  </Field>
                  {index > 0 ? (
                    <Button
                      variant="quiet"
                      className="justify-self-start sm:col-span-2"
                      aria-label={`Remove pack ${index + 1}`}
                      onClick={() => units.remove(index)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </div>
              ))}
              <div>
                <Button variant="secondary" onClick={() => units.append({ name: "", factor: "" })}>
                  Add another pack
                </Button>
              </div>
            </div>
          </FormSection>
        </Panel>

        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Add product
          </Button>
          <LinkButton to={LIST.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
