// Adding a product category and changing one: the same form at two addresses.

import { useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router";
import {
  useCreateProductCategory,
  useReadProductCategory,
  useUpdateProductCategory,
} from "@/api/generated/endpoints/catalog/catalog";
import { ApiError } from "@/api/http";
import { only, useCan } from "@/lib";
import {
  Button,
  Checkbox,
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

const LIST = { to: "/catalog/categories", label: "Categories" };

interface Values {
  name: string;
  is_active: boolean;
}

export function CategoryFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const navigate = useNavigate();
  const allowed = can("catalog.manage");

  const category = useReadProductCategory(id ?? "", { query: { enabled: allowed && editing } });
  const create = useCreateProductCategory();
  const update = useUpdateProductCategory();
  const form = useForm<Values>({
    defaultValues: { name: "", is_active: true },
    ...(category.data ? { values: { name: category.data.name, is_active: category.data.is_active } } : {}),
    resetOptions: { keepDirtyValues: true },
  });
  // Read while drawing, so the form keeps track of what has been changed.
  const { dirtyFields } = form.formState;

  if (!allowed) return <NoAccessPage />;
  if (editing && category.error instanceof ApiError && category.error.status === 404) {
    return <NotFoundPage title="Category not found" back={LIST} />;
  }

  const title = editing ? "Edit category" : "Add category";
  if (editing && !category.data) {
    return (
      <Page title={title} width="form" back={LIST}>
        <Panel>
          {category.error ? (
            <Problem error={category.error} onRetry={() => void category.refetch()} />
          ) : (
            <div role="status" aria-label="Loading the category">
              <Skeleton className="h-10 w-full" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }

  function save(values: Values) {
    const done = (message: string) => () => {
      notify.done(message);
      void navigate(LIST.to);
    };
    if (id !== undefined) {
      const changed = Object.keys(dirtyFields);
      if (changed.length === 0) {
        void navigate(LIST.to);
        return;
      }
      update.mutate(
        { itemId: id, data: only({ name: values.name.trim(), is_active: values.is_active }, changed) },
        { onSuccess: done("Category saved") },
      );
    } else {
      create.mutate({ data: { name: values.name.trim() } }, { onSuccess: done("Category added") });
    }
  }

  return (
    <Page title={title} width="form" back={LIST}>
      <Form error={editing ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <div className="flex flex-col gap-5">
            <Field label="Name" name="name" required>
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            {editing ? <Checkbox label="Active" {...form.register("is_active")} /> : null}
          </div>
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
