// Adding a customer category and renaming one. A one-field form is still a page of its own, so it
// has an address, a back link, and the same behaviour as every other form.

import { type FormEvent, useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  useCreateCustomerCategory,
  useReadCustomerCategory,
  useUpdateCustomerCategory,
} from "@/api/generated/endpoints/customers/customers";
import { ApiError } from "@/api/http";
import { useCan } from "@/lib";
import {
  Button,
  Field,
  Form,
  FormActions,
  LinkButton,
  NoAccessPage,
  NotFoundPage,
  notify,
  Page,
  Panel,
  Problem,
  Skeleton,
  TextInput,
} from "@/ui";

const LIST = { to: "/customers/categories", label: "Customer categories" };

export function CategoryFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const navigate = useNavigate();
  const allowed = can("customers.manage");

  const category = useReadCustomerCategory(id ?? "", { query: { enabled: allowed && editing } });
  const create = useCreateCustomerCategory();
  const update = useUpdateCustomerCategory();
  // What is typed, once something has been; until then the field shows the stored name.
  const [typed, setTyped] = useState<string | null>(null);

  if (!allowed) return <NoAccessPage />;
  if (editing && category.error instanceof ApiError && category.error.status === 404) {
    return <NotFoundPage title="Category not found" back={LIST} />;
  }

  const title = editing ? "Rename category" : "Add category";
  if (editing && !category.data) {
    return (
      <Page title={title} width="form" back={LIST}>
        <Panel>
          {category.error ? (
            <Problem error={category.error} onRetry={() => void category.refetch()} />
          ) : (
            <Skeleton className="h-10 w-full" />
          )}
        </Panel>
      </Page>
    );
  }

  const name = typed ?? category.data?.name ?? "";

  function save(_event: FormEvent) {
    const done = (message: string) => () => {
      notify.done(message);
      void navigate(LIST.to);
    };
    if (id !== undefined)
      update.mutate({ itemId: id, data: { name: name.trim() } }, { onSuccess: done("Category renamed") });
    else create.mutate({ data: { name: name.trim() } }, { onSuccess: done("Category added") });
  }

  return (
    <Page title={title} width="form" back={LIST}>
      <Form error={editing ? update.error : create.error} onSubmit={save}>
        <Panel>
          <Field label="Name" name="name" hint="For example Kiosk, Mini mart or Supermarket" required>
            <TextInput value={name} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
          </Field>
        </Panel>
        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending || update.isPending}>
            {editing ? "Save changes" : "Add category"}
          </Button>
          <LinkButton to={LIST.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
