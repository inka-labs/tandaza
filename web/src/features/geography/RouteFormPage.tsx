// Adding a route and changing one, and saying who works it. The territory and the rep are chosen
// from lists too long to load whole, so each is a picker that asks the API as the person types.

import { type Control, useController, useForm } from "react-hook-form";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import {
  listTerritories,
  useCreateRoute,
  useReadRoute,
  useReadTerritory,
  useUpdateRoute,
} from "@/api/generated/endpoints/geography/geography";
import { listPeople } from "@/api/generated/endpoints/users/users";
import type { RouteRead } from "@/api/generated/model";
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
  Picker,
  type PickerOption,
  Problem,
  Skeleton,
  TextInput,
} from "@/ui";

interface Values {
  territory: PickerOption | null;
  name: string;
  rep: PickerOption | null;
  is_active: boolean;
}

const SEARCH_LIMIT = 20;

async function searchTerritories(q: string): Promise<PickerOption[]> {
  const found = await listTerritories({ q: q || undefined, is_active: true, limit: SEARCH_LIMIT });
  return found.items.map((one) => ({ id: one.id, label: `${one.name}, ${one.region.name}` }));
}

/** Colleagues who can sell, with their role beneath the name. */
async function searchReps(q: string): Promise<PickerOption[]> {
  const found = await listPeople({ q: q || undefined, can: "orders.create", limit: SEARCH_LIMIT });
  return found.items.map((one) => ({ id: one.id, label: one.full_name, hint: one.role }));
}

/**
 * A picker held by the form. <Field> hands its id and its messages to the control it wraps, so the
 * control must be this and not the <Controller>: they are passed on to the picker.
 */
function ChosenPicker({
  control,
  name,
  ...picker
}: {
  control: Control<Values>;
  name: "territory" | "rep";
  search: (query: string) => Promise<PickerOption[]>;
  placeholder: string;
  searchPlaceholder: string;
  id?: string;
  required?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  const { field } = useController({ control, name });
  return <Picker {...picker} value={field.value} onChange={field.onChange} />;
}

export function RouteFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const { search } = useLocation();
  const [params] = useSearchParams();
  const allowed = can("geography.manage");

  const wanted = params.get("territory");
  const preset = !editing && isId(wanted) ? wanted : "";
  const route = useReadRoute(id ?? "", { query: { enabled: allowed && editing } });
  // A territory chosen on the page before "Add route" is already filled in, under its own name.
  const presetTerritory = useReadTerritory(preset, { query: { enabled: allowed && preset !== "" } });

  if (!allowed) return <NoAccessPage />;

  const back = { to: `/geography${search}`, label: "Regions and routes" };
  if (editing && route.error instanceof ApiError && route.error.status === 404) {
    return <NotFoundPage title="Route not found" back={{ to: "/geography", label: "Regions" }} />;
  }
  const waiting = editing ? !route.data : preset !== "" && presetTerritory.isPending;
  if (waiting) {
    const failed = editing ? route.error : null;
    return (
      <Page title={editing ? "Edit route" : "Add route"} width="form" back={back}>
        <Panel>
          {failed ? (
            <Problem error={failed} onRetry={() => void route.refetch()} />
          ) : (
            <div role="status" aria-label="Loading the form" className="flex flex-col gap-5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }

  const territory = route.data
    ? {
        id: route.data.territory_id,
        label: `${route.data.territory.name}, ${route.data.territory.region.name}`,
      }
    : presetTerritory.data
      ? {
          id: presetTerritory.data.id,
          label: `${presetTerritory.data.name}, ${presetTerritory.data.region.name}`,
        }
      : null;
  return <RouteForm route={route.data} territory={territory} back={back} />;
}

function RouteForm({
  route,
  territory,
  back,
}: {
  route: RouteRead | undefined;
  territory: PickerOption | null;
  back: { to: string; label: string };
}) {
  const navigate = useNavigate();
  const create = useCreateRoute();
  const update = useUpdateRoute();
  const form = useForm<Values>({
    defaultValues: { territory, name: "", rep: null, is_active: true },
    // When the route is read again (after a refusal, for one) the fields follow it, except where the
    // person has typed.
    ...(route
      ? {
          values: {
            territory,
            name: route.name,
            rep: route.assigned_user
              ? { id: route.assigned_user.id, label: route.assigned_user.full_name }
              : null,
            is_active: route.is_active,
          },
        }
      : {}),
    resetOptions: { keepDirtyValues: true },
  });

  // Read while drawing, so the form keeps track of what has been changed.
  const { dirtyFields } = form.formState;
  const rep = form.watch("rep");

  function save(values: Values) {
    const saved = (done: string) => (record: RouteRead) => {
      notify.done(`${record.name} ${done}`);
      void navigate(`/geography?region=${record.territory.region.id}&territory=${record.territory_id}`);
    };
    const name = values.name.trim();
    if (route) {
      // Only what was changed is sent. Sending no rep is "leave it"; sending null takes the rep off.
      const request = {
        territory_id: values.territory?.id,
        name,
        assigned_user_id: values.rep?.id ?? null,
        is_active: values.is_active,
      };
      const names: Record<string, string> = {
        territory: "territory_id",
        rep: "assigned_user_id",
        name: "name",
        is_active: "is_active",
      };
      const changed = Object.keys(dirtyFields).map((field) => names[field] ?? field);
      if (changed.length === 0) {
        void navigate(`/geography?region=${route.territory.region.id}&territory=${route.territory_id}`);
        return;
      }
      update.mutate({ itemId: route.id, data: only(request, changed) }, { onSuccess: saved("saved") });
    } else {
      create.mutate(
        {
          data: {
            // A territory not chosen goes as it is, so the API's own sentence about it comes back.
            territory_id: values.territory?.id ?? "",
            name,
            ...(values.rep ? { assigned_user_id: values.rep.id } : {}),
          },
        },
        { onSuccess: saved("added") },
      );
    }
  }

  return (
    <Page title={route ? "Edit route" : "Add route"} width="form" back={back}>
      <Form error={route ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <div className="flex flex-col gap-5">
            <Field label="Territory" name="territory_id" hint="Type a territory name" required>
              <ChosenPicker
                control={form.control}
                name="territory"
                search={searchTerritories}
                placeholder="Choose a territory"
                searchPlaceholder="Type a territory name"
              />
            </Field>
            <Field label="Name" name="name" hint="For example Buruburu" required>
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            <div className="flex flex-col gap-2">
              <Field
                label="Rep"
                name="assigned_user_id"
                hint="The rep who works this route. Leave empty for none."
              >
                <ChosenPicker
                  control={form.control}
                  name="rep"
                  search={searchReps}
                  placeholder="No rep"
                  searchPlaceholder="Type a name"
                />
              </Field>
              {rep ? (
                <div>
                  <Button
                    size="sm"
                    variant="quiet"
                    onClick={() => form.setValue("rep", null, { shouldDirty: true })}
                  >
                    Remove rep
                  </Button>
                </div>
              ) : null}
            </div>
            {route ? <Checkbox label="Active" {...form.register("is_active")} /> : null}
          </div>
        </Panel>
        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending || update.isPending}>
            {route ? "Save changes" : "Add route"}
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
