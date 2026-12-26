// Adding a warehouse or a van, and changing one: the same form at two addresses. A van is a
// warehouse a rep sells from. Its type is chosen once and cannot be changed afterwards.

import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router";
import {
  useCreateWarehouse,
  useReadWarehouse,
  useUpdateWarehouse,
} from "@/api/generated/endpoints/inventory/inventory";
import { listPeople } from "@/api/generated/endpoints/users/users";
import { WarehouseKind as Kind, type WarehouseKind, type WarehouseRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { only, orNull, useCan } from "@/lib";
import {
  Button,
  Checkbox,
  Fact,
  Facts,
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
  Picker,
  type PickerOption,
  Problem,
  Select,
  Skeleton,
  TextInput,
} from "@/ui";
import { isKind, KINDS, kindName } from "./words";

interface Values {
  name: string;
  code: string;
  kind: WarehouseKind;
  assigned_user_id: string;
  is_active: boolean;
}

const EMPTY: Values = { name: "", code: "", kind: Kind.warehouse, assigned_user_id: "", is_active: true };

function fromRecord(warehouse: WarehouseRead): Values {
  return {
    name: warehouse.name,
    code: warehouse.code,
    kind: warehouse.kind,
    assigned_user_id: warehouse.assigned_user_id ?? "",
    is_active: warehouse.is_active,
  };
}

/** The people a van can be given to: those who sell. Open to every signed-in person. */
async function findReps(q: string): Promise<PickerOption[]> {
  const found = await listPeople({ q: q || undefined, can: "orders.create", limit: 20 });
  return found.items.map((one) => ({ id: one.id, label: one.full_name, hint: one.role }));
}

export function WarehouseFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const navigate = useNavigate();
  const allowed = can("inventory.manage");

  const warehouse = useReadWarehouse(id ?? "", { query: { enabled: allowed && editing } });
  const create = useCreateWarehouse();
  const update = useUpdateWarehouse();

  const form = useForm<Values>({
    defaultValues: EMPTY,
    ...(warehouse.data ? { values: fromRecord(warehouse.data) } : {}),
    resetOptions: { keepDirtyValues: true },
  });
  // The rep as the person chose them. `undefined` until they do, so the loaded rep is shown.
  const [chosenRep, setChosenRep] = useState<PickerOption | null | undefined>(undefined);

  if (!allowed) return <NoAccessPage />;
  if (editing && warehouse.error instanceof ApiError && warehouse.error.status === 404) {
    return (
      <NotFoundPage
        title="Warehouse not found"
        back={{ to: "/inventory/warehouses", label: "Warehouses and vans" }}
      >
        {warehouse.error.detail}
      </NotFoundPage>
    );
  }

  const back = { to: "/inventory/warehouses", label: "Warehouses and vans" };
  const title = editing ? `Edit ${warehouse.data?.name ?? "warehouse"}` : "Add warehouse or van";

  if (editing && (warehouse.isPending || warehouse.error)) {
    return (
      <Page title={title} width="form" back={back}>
        <Panel>
          {warehouse.error ? (
            <Problem error={warehouse.error} onRetry={() => void warehouse.refetch()} />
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

  const current = warehouse.data;
  const kind = editing ? (current?.kind ?? Kind.warehouse) : form.watch("kind");
  const isVan = kind === Kind.van;
  const rep: PickerOption | null =
    chosenRep !== undefined
      ? chosenRep
      : current?.assigned_user
        ? { id: current.assigned_user.id, label: current.assigned_user.full_name }
        : null;

  function chooseRep(option: PickerOption | null) {
    setChosenRep(option);
    form.setValue("assigned_user_id", option?.id ?? "", { shouldDirty: true });
  }

  function save(values: Values) {
    if (id !== undefined) {
      // Only what was changed is sent, so two people changing different fields do not undo each other.
      const changed = Object.keys(form.formState.dirtyFields);
      if (changed.length === 0) {
        void navigate(back.to);
        return;
      }
      const request = {
        name: values.name.trim(),
        code: values.code.trim(),
        assigned_user_id: orNull(values.assigned_user_id),
        is_active: values.is_active,
      };
      update.mutate(
        { itemId: id, data: only(request, changed) },
        {
          onSuccess: (saved) => {
            notify.done(`${saved.name} saved`);
            void navigate(back.to);
          },
          onError: (error) => {
            // The record went while the form was open: say so and go back to the list.
            if (error instanceof ApiError && error.status === 404) {
              notify.problem(error);
              void navigate(back.to);
            }
          },
        },
      );
    } else {
      const assigned = values.kind === Kind.van ? orNull(values.assigned_user_id) : null;
      create.mutate(
        {
          data: {
            name: values.name.trim(),
            code: values.code.trim(),
            kind: values.kind,
            ...(assigned ? { assigned_user_id: assigned } : {}),
          },
        },
        {
          onSuccess: (created) => {
            notify.done(`${created.name} added`);
            void navigate(back.to);
          },
        },
      );
    }
  }

  return (
    <Page title={title} width="form" back={back}>
      <Form error={editing ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        <Panel>
          <FormSection columns={2}>
            <Field
              label="Name"
              name="name"
              hint="Shown on the stock lists, for example Van 3 or Main store"
              className="sm:col-span-2"
              required
            >
              <TextInput {...form.register("name")} autoComplete="off" />
            </Field>
            <Field
              label="Code"
              name="code"
              hint="A short code that is not used by another warehouse, for example VAN3"
              required
            >
              <TextInput {...form.register("code")} autoComplete="off" autoCapitalize="characters" />
            </Field>
            {editing ? (
              <Facts columns={1}>
                <Fact label="Type">{current ? kindName(current.kind) : null}</Fact>
              </Facts>
            ) : (
              <Field
                label="Type"
                name="kind"
                hint="A van is a warehouse a rep sells from. This cannot be changed later."
                required
              >
                <Select
                  {...form.register("kind", {
                    onChange: (event) => {
                      if (!isKind(event.target.value) || event.target.value !== Kind.van) chooseRep(null);
                    },
                  })}
                >
                  {KINDS.map((one) => (
                    <option key={one.value} value={one.value}>
                      {one.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {isVan ? (
              <Field
                label="Rep"
                name="assigned_user_id"
                hint="The rep who sells from this van"
                className="sm:col-span-2"
              >
                <Picker
                  value={rep}
                  onChange={chooseRep}
                  search={findReps}
                  placeholder="No rep"
                  searchPlaceholder="Type a name"
                />
              </Field>
            ) : null}
            {editing ? (
              <Checkbox
                {...form.register("is_active")}
                label="Active"
                hint="Untick to stop offering this warehouse on Receive and Transfer. Sales from it are refused. Its stock history stays."
                className="sm:col-span-2"
              />
            ) : null}
          </FormSection>
        </Panel>

        <FormActions>
          <Button type="submit" variant="primary" loading={create.isPending || update.isPending}>
            {editing ? "Save changes" : isVan ? "Add van" : "Add warehouse"}
          </Button>
          <LinkButton to={back.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>
    </Page>
  );
}
