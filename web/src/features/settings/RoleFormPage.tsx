// Adding a role, changing one, and looking at one. A role is its name and the permissions ticked.
// The API says whether the signed-in person may give a role (`assignable`); a role they may not change
// opens as a read-only list of what it allows, which is how someone who may only look sees it.

import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  useCreateRole,
  useDeleteRole,
  useListPermissions,
  useReadRole,
  useUpdateRole,
} from "@/api/generated/endpoints/roles/roles";
import type { Permission, PermissionInfo, RoleRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { useCan, useSession } from "@/lib";
import {
  Button,
  Checkbox,
  Dialog,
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
  useFieldProblem,
} from "@/ui";
import { groupPermissions, tick } from "./words";

const LIST = { to: "/settings/roles", label: "Roles" };

export function RoleFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const allowed = editing ? can("users.view") : can("roles.manage");

  const role = useReadRole(id ?? "", { query: { enabled: allowed && editing } });
  const permissions = useListPermissions({ query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;
  if (editing && role.error instanceof ApiError && role.error.status === 404) {
    return <NotFoundPage title="Role not found" back={LIST} />;
  }

  const failed = (editing ? role.error : null) ?? permissions.error;
  if (failed || !permissions.data || (editing && role.isPending)) {
    return (
      <Page title={editing ? "Role" : "Add role"} width="form" back={LIST}>
        <Panel>
          {failed ? (
            <Problem
              error={failed}
              onRetry={() => {
                void permissions.refetch();
                if (editing) void role.refetch();
              }}
            />
          ) : (
            <div className="flex flex-col gap-5" role="status" aria-label="Loading the form">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          )}
        </Panel>
      </Page>
    );
  }

  return <RoleForm id={id} role={role.data} permissions={permissions.data} />;
}

/** Why a role cannot be changed, in the API's own sentence; null when it can. */
function lockedReason(role: RoleRead, own: boolean): string | null {
  if (role.name === "Administrator") {
    return "The Administrator role always has every permission and cannot be edited.";
  }
  if (own) return "You cannot change your own role.";
  if (!role.assignable) return "You cannot change a role that allows more than your own.";
  return null;
}

/** The API's message about the permissions as a whole, shown above the first group. */
function PermissionsProblem() {
  const message = useFieldProblem("permissions");
  if (!message) return null;
  return (
    <p
      role="alert"
      data-field="permissions"
      className="rounded-md border border-ink-red bg-ink-red-wash px-3 py-2 font-medium text-ink-red"
    >
      {message}
    </p>
  );
}

function RoleForm({
  id,
  role,
  permissions,
}: {
  id: string | undefined;
  role: RoleRead | undefined;
  permissions: PermissionInfo[];
}) {
  const editing = id !== undefined;
  const navigate = useNavigate();
  const can = useCan();
  const { role: mine } = useSession();
  const [typedName, setTypedName] = useState<string | null>(null);
  const [typedPermissions, setTypedPermissions] = useState<Set<Permission> | null>(null);
  const [removing, setRemoving] = useState(false);

  const create = useCreateRole();
  const update = useUpdateRole();
  const remove = useDeleteRole();

  const groups = groupPermissions(permissions);
  const label = (code: Permission) => permissions.find((one) => one.code === code)?.label ?? code;

  const name = typedName ?? role?.name ?? "";
  const chosen = typedPermissions ?? new Set<Permission>(role?.permissions ?? []);
  const nameChanged = typedName !== null && typedName.trim() !== role?.name;
  const permissionsChanged =
    typedPermissions !== null &&
    (typedPermissions.size !== role?.permissions.length ||
      role.permissions.some((code) => !typedPermissions.has(code)));

  const locked = role ? lockedReason(role, role.id === mine.id) : null;
  const readOnly = editing && (!can("roles.manage") || locked !== null);

  if (role && readOnly) {
    const held = new Set<Permission>(role.permissions);
    return (
      <Page title={role.name} width="form" back={LIST}>
        {locked ? (
          <p role="note" className="mb-5 font-medium text-ink-red">
            {locked}
          </p>
        ) : null}
        {groups
          .filter(([, group]) => group.some((one) => held.has(one.code)))
          .map(([group, items]) => (
            <Panel key={group} title={group} className="mb-5">
              <ul className="flex list-disc flex-col gap-1 pl-5">
                {items
                  .filter((one) => held.has(one.code))
                  .map((one) => (
                    <li key={one.code}>{one.label}</li>
                  ))}
              </ul>
            </Panel>
          ))}
        {role.permissions.length === 0 ? <Panel>This role allows nothing yet.</Panel> : null}
      </Page>
    );
  }

  function save() {
    if (!editing) {
      create.mutate(
        { data: { name: name.trim(), permissions: [...chosen] } },
        {
          onSuccess: () => {
            notify.done("Role added");
            void navigate(LIST.to);
          },
        },
      );
      return;
    }
    update.mutate(
      {
        roleId: id,
        data: {
          ...(nameChanged ? { name: name.trim() } : {}),
          ...(permissionsChanged ? { permissions: [...chosen] } : {}),
        },
      },
      {
        onSuccess: () => {
          notify.done("Role saved");
          void navigate(LIST.to);
        },
      },
    );
  }

  function removeRole() {
    if (!role) return;
    remove.mutate(
      { roleId: role.id },
      {
        onSuccess: () => {
          notify.done("Role removed");
          void navigate(LIST.to);
        },
      },
    );
  }

  function hintFor(info: PermissionInfo, disabled: boolean) {
    return (
      <>
        {info.description}
        {info.requires.length > 0 ? (
          <span className="block">Also needs: {info.requires.map(label).join(", ")}</span>
        ) : null}
        {disabled ? <span className="block">Your role does not include this.</span> : null}
      </>
    );
  }

  return (
    <Page title={editing ? (role?.name ?? "Change role") : "Add role"} width="form" back={LIST}>
      <Form error={editing ? update.error : create.error} onSubmit={save}>
        <Panel title="Name">
          <Field label="Role name" name="name" required hint="For example Depot manager">
            <TextInput
              value={name}
              onChange={(event) => setTypedName(event.target.value)}
              autoComplete="off"
            />
          </Field>
        </Panel>

        <PermissionsProblem />
        {groups.map(([group, items]) => (
          <Panel key={group} title={group}>
            <div className="flex flex-col gap-4">
              {items.map((info) => {
                const disabled = !can(info.code);
                return (
                  <Checkbox
                    key={info.code}
                    label={info.label}
                    hint={hintFor(info, disabled)}
                    checked={chosen.has(info.code)}
                    disabled={disabled}
                    onChange={(event) =>
                      setTypedPermissions(tick(chosen, permissions, info.code, event.target.checked))
                    }
                  />
                );
              })}
            </div>
          </Panel>
        ))}

        <FormActions>
          <Button
            type="submit"
            variant="primary"
            loading={create.isPending || update.isPending}
            disabled={editing && !nameChanged && !permissionsChanged}
          >
            {editing ? "Save changes" : "Add role"}
          </Button>
          <LinkButton to={LIST.to} variant="quiet">
            Cancel
          </LinkButton>
          {role && role.users === 0 ? (
            <Button variant="danger" onClick={() => setRemoving(true)}>
              Remove role
            </Button>
          ) : null}
        </FormActions>
      </Form>

      {role ? (
        <Dialog
          open={removing}
          onOpenChange={(open) => {
            setRemoving(open);
            if (!open) remove.reset();
          }}
          title={`Remove ${role.name}?`}
          description="Nobody holds this role. It is removed for good; you can add it again later."
        >
          <Form error={remove.error} onSubmit={removeRole}>
            <FormActions>
              <Button type="submit" variant="danger" loading={remove.isPending}>
                Remove role
              </Button>
              <Button variant="quiet" onClick={() => setRemoving(false)}>
                Keep it
              </Button>
            </FormActions>
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}
