// Adding a region and changing one: the same form at two addresses.

import { useForm } from "react-hook-form";
import { useLocation, useNavigate, useParams } from "react-router";
import {
  useCreateRegion,
  useReadRegion,
  useUpdateRegion,
} from "@/api/generated/endpoints/geography/geography";
import type { RegionRead } from "@/api/generated/model";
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

interface Values {
  name: string;
  is_active: boolean;
}

export function RegionFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const { search } = useLocation();
  const allowed = can("geography.manage");

  const region = useReadRegion(id ?? "", { query: { enabled: allowed && editing } });

  if (!allowed) return <NoAccessPage />;

  const back = { to: `/geography${search}`, label: "Regions and routes" };
  if (editing && region.error instanceof ApiError && region.error.status === 404) {
    return <NotFoundPage title="Region not found" back={{ to: "/geography", label: "Regions" }} />;
  }
  if (editing && !region.data) {
    return (
      <Page title="Edit region" width="form" back={back}>
        <Panel>
          {region.error ? (
            <Problem error={region.error} onRetry={() => void region.refetch()} />
          ) : (
            <div role="status" aria-label="Loading the form" className="flex flex-col gap-5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-6 w-1/3" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }
  return <RegionForm region={region.data} back={back} />;
}

function RegionForm({
  region,
  back,
}: {
  region: RegionRead | undefined;
  back: { to: string; label: string };
}) {
  const navigate = useNavigate();
  const create = useCreateRegion();
  const update = useUpdateRegion();
  const form = useForm<Values>({
    defaultValues: { name: "", is_active: true },
    // When the region is read again (after a refusal, for one) the fields follow it, except where the
    // person has typed.
    ...(region ? { values: { name: region.name, is_active: region.is_active } } : {}),
    resetOptions: { keepDirtyValues: true },
  });
  // Read while drawing, so the form keeps track of what has been changed.
  const { dirtyFields } = form.formState;

  function save(values: Values) {
    const name = values.name.trim();
    const saved = (done: string) => (record: RegionRead) => {
      notify.done(`${record.name} ${done}`);
      void navigate(`/geography?region=${record.id}`);
    };
    if (region) {
      // Only what was changed is sent, so a change made elsewhere to another field is not undone.
      const changed = Object.keys(dirtyFields);
      if (changed.length === 0) {
        void navigate(`/geography?region=${region.id}`);
        return;
      }
      update.mutate(
        { itemId: region.id, data: only({ name, is_active: values.is_active }, changed) },
        { onSuccess: saved("saved") },
      );
    } else {
      create.mutate({ data: { name } }, { onSuccess: saved("added") });
    }
  }

  return (
    <Page title={region ? "Edit region" : "Add region"} width="form" back={back}>
      <Form error={region ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <div className="flex flex-col gap-5">
            <Field label="Name" name="name" hint="For example Nairobi" required>
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            {region ? <Checkbox label="Active" {...form.register("is_active")} /> : null}
          </div>
        </Panel>
        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending || update.isPending}>
            {region ? "Save changes" : "Add region"}
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
