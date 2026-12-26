// Adding a territory and changing one. The regions to choose from are the active ones, plus the one
// the territory is in now if it has since been switched off, so the field is never blank.

import type { UseQueryResult } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import {
  useCreateTerritory,
  useListRegions,
  useReadTerritory,
  useUpdateTerritory,
} from "@/api/generated/endpoints/geography/geography";
import type { PageRegionRead, TerritoryRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { isId, only, useCan } from "@/lib";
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
  Select,
  Skeleton,
  TextInput,
} from "@/ui";
import { CHOICES } from "./words";

interface Values {
  region_id: string;
  name: string;
  is_active: boolean;
}

export function TerritoryFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const { search } = useLocation();
  const [params] = useSearchParams();
  const allowed = can("geography.manage");

  const territory = useReadTerritory(id ?? "", { query: { enabled: allowed && editing } });
  const regions = useListRegions({ is_active: true, limit: CHOICES }, { query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const back = { to: `/geography${search}`, label: "Regions and routes" };
  if (editing && territory.error instanceof ApiError && territory.error.status === 404) {
    return <NotFoundPage title="Territory not found" back={{ to: "/geography", label: "Regions" }} />;
  }
  // The form waits for the territory, and for the regions (so a select never shows its first option
  // in place of the right one). A failed list of regions does not stop the form: the field says so.
  if ((editing && !territory.data) || regions.isPending) {
    const failed = editing && !territory.data ? territory.error : null;
    return (
      <Page title={editing ? "Edit territory" : "Add territory"} width="form" back={back}>
        <Panel>
          {failed ? (
            <Problem error={failed} onRetry={() => void territory.refetch()} />
          ) : (
            <div role="status" aria-label="Loading the form" className="flex flex-col gap-5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }

  const wanted = params.get("region");
  return (
    <TerritoryForm
      territory={territory.data}
      presetRegion={isId(wanted) ? wanted : ""}
      regions={regions}
      back={back}
    />
  );
}

function TerritoryForm({
  territory,
  presetRegion,
  regions,
  back,
}: {
  territory: TerritoryRead | undefined;
  presetRegion: string;
  regions: UseQueryResult<PageRegionRead>;
  back: { to: string; label: string };
}) {
  const navigate = useNavigate();
  const create = useCreateTerritory();
  const update = useUpdateTerritory();
  const form = useForm<Values>({
    defaultValues: {
      region_id: territory?.region_id ?? presetRegion,
      name: territory?.name ?? "",
      is_active: territory?.is_active ?? true,
    },
  });
  const chosen = form.watch("region_id");
  // Read while drawing, so the form keeps track of what has been changed.
  const { dirtyFields } = form.formState;

  const options = regions.data?.items ?? [];
  // The territory's own region stays offered even if it has been switched off.
  const withCurrent =
    territory && !options.some((one) => one.id === territory.region_id)
      ? [...options, territory.region]
      : options;

  function save(values: Values) {
    const request = { region_id: values.region_id, name: values.name.trim(), is_active: values.is_active };
    const saved = (done: string) => (record: TerritoryRead) => {
      notify.done(`${record.name} ${done}`);
      void navigate(`/geography?region=${record.region_id}&territory=${record.id}`);
    };
    // The region named does not exist (switched off or removed since the list was read): choose again.
    const refused = (error: Error) => {
      if (error instanceof ApiError && error.fields.some((one) => one.field === "region_id"))
        void regions.refetch();
    };
    if (territory) {
      const changed = Object.keys(dirtyFields);
      if (changed.length === 0) {
        void navigate(`/geography?region=${territory.region_id}&territory=${territory.id}`);
        return;
      }
      update.mutate(
        { itemId: territory.id, data: only(request, changed) },
        { onSuccess: saved("saved"), onError: refused },
      );
    } else {
      create.mutate(
        { data: { region_id: request.region_id, name: request.name } },
        { onSuccess: saved("added"), onError: refused },
      );
    }
  }

  return (
    <Page title={territory ? "Edit territory" : "Add territory"} width="form" back={back}>
      <Form error={territory ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <div className="flex flex-col gap-5">
            <Field
              label="Region"
              name="region_id"
              required
              error={regions.error ? "The regions could not be loaded." : undefined}
            >
              <Select {...form.register("region_id")}>
                <option value="">Choose a region</option>
                {withCurrent.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}
                  </option>
                ))}
              </Select>
            </Field>
            {regions.error ? (
              <div>
                <Button size="sm" onClick={() => void regions.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null}
            <Field label="Name" name="name" hint="For example Westlands" required>
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            {territory ? <Checkbox label="Active" {...form.register("is_active")} /> : null}
          </div>
        </Panel>
        <FormActions>
          <Button
            type="submit"
            variant="primary"
            disabled={regions.error !== null && chosen === ""}
            loading={create.isPending || update.isPending}
          >
            {territory ? "Save changes" : "Add territory"}
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
