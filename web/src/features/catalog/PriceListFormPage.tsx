// Adding a price list. Its prices are filled in on its own page, which is where this goes next.

import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { useCreatePriceList } from "@/api/generated/endpoints/catalog/catalog";
import { useCan, useCompany } from "@/lib";
import {
  Button,
  Checkbox,
  Field,
  Form,
  FormActions,
  LinkButton,
  NoAccessPage,
  notify,
  Page,
  Panel,
  TextInput,
} from "@/ui";

const LIST = { to: "/catalog/price-lists", label: "Price lists" };

interface Values {
  name: string;
  currency: string;
  is_default: boolean;
}

export function PriceListFormPage() {
  const can = useCan();
  const navigate = useNavigate();
  const create = useCreatePriceList();
  // A new list is in the company's own currency until the person writes another.
  const { currency } = useCompany();
  const form = useForm<Values>({ defaultValues: { name: "", currency, is_default: false } });

  if (!can("catalog.manage")) return <NoAccessPage />;

  return (
    <Page title="Add price list" width="form" back={LIST}>
      <Form
        error={create.error}
        onSubmit={form.handleSubmit((values) =>
          create.mutate(
            {
              data: {
                name: values.name.trim(),
                currency: values.currency.trim(),
                is_default: values.is_default,
              },
            },
            {
              onSuccess: (created) => {
                notify.done("Price list added");
                void navigate(`/catalog/price-lists/${created.id}`);
              },
            },
          ),
        )}
      >
        <Panel>
          <div className="flex flex-col gap-5">
            <Field label="Name" name="name" required>
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            <Field label="Currency" name="currency" hint="The three-letter code, for example KES" required>
              <TextInput {...form.register("currency")} autoComplete="off" autoCapitalize="characters" />
            </Field>
            <Checkbox label="Make this the default list" {...form.register("is_default")} />
          </div>
        </Panel>
        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Add price list
          </Button>
          <LinkButton to={LIST.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
