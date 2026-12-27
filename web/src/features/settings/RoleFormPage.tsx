// Adding a role, changing one, and looking at one. A role is its name and the permissions ticked.
// The API says why the signed-in person may not change a role (`locked`), may not remove it
// (`cannot_remove`) or may not give a permission (`locked` on the permission); a role they may not
// change opens as a read-only list of what it allows, which is how someone who may only look sees it.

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
import { groupPermissions, useCan } from "@/lib";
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
  Notice,
  notify,
  Page,
  Panel,
  Problem,
  Refusal,
  Skeleton,
  TextInput,
} from "@/ui";
import { tick } from "./words";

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
  const [typedName, setTypedName] = useState<string | null>(null);
  const [typedPermissions, setTypedPermissions] = useState<Set<Permission> | null>(null);
  const [removing, setRemoving] = useState(false);
  // What the last tick moved besides the one the person clicked, so the form can say why.
  const [moved, setMoved] = useState<{ code: Permission; text: string }[]>([]);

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

  // The API says why this person may not change the role; the form is read-only when it does, or when
  // the person may not manage roles at all.
  const locked = role?.locked ?? null;
  const removable = role?.cannot_remove === null;
  const readOnly = editing && (!can("roles.manage") || locked !== null);

  // Drawn on the form and on the read-only page alike. Someone else can change this role while the
  // dialog is open (give it a permission this person lacks): the API then refuses, the role is read
  // again, and the page turns read-only under the dialog, which must stay, with what the API said
  // and only Close.
  const removeDialog = role ? (
    <Dialog
      open={removing}
      onOpenChange={(open) => {
        setRemoving(open);
        if (!open) remove.reset();
      }}
      title={`Remove ${role.name}?`}
      // The test that shows the Remove role button.
      possible={removable && !readOnly}
      description="It is removed for good; you can add it again later."
      footer={
        <>
          <Button variant="danger" loading={remove.isPending} onClick={removeRole}>
            Remove role
          </Button>
          <Button variant="quiet" onClick={() => setRemoving(false)}>
            Keep it
          </Button>
        </>
      }
    >
      <Refusal error={remove.error} />
    </Dialog>
  ) : null;

  if (role && readOnly) {
    const held = new Set<Permission>(role.permissions);
    return (
      <Page title={role.name} width="form" back={LIST}>
        {locked ? <Notice>{locked}</Notice> : null}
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
        {removeDialog}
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
    remove.reset();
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

  /** Ticking or unticking a permission carries others with it: say which, and why. */
  function change(info: PermissionInfo, on: boolean) {
    const next = tick(chosen, permissions, info.code, on);
    setTypedPermissions(next);
    const others = permissions.filter(
      (one) => one.code !== info.code && chosen.has(one.code) !== next.has(one.code),
    );
    setMoved(
      others.map((one) => ({
        code: one.code,
        text: on ? `Ticked too: ${info.label} needs it.` : `Unticked too: it needs ${info.label}.`,
      })),
    );
  }

  function hintFor(info: PermissionInfo) {
    const why = moved.find((one) => one.code === info.code);
    return (
      <>
        {info.description}
        {info.requires.length > 0 ? (
          <span className="block">Also needs: {info.requires.map(label).join(", ")}</span>
        ) : null}
        {why ? (
          <span className="block font-medium text-ink" role="status">
            {why.text}
          </span>
        ) : null}
        {info.locked ? <span className="block">{info.locked}</span> : null}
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

        <Refusal field="permissions" />
        {groups.map(([group, items]) => (
          <Panel key={group} title={group}>
            <div className="flex flex-col gap-4">
              {items.map((info) => (
                <Checkbox
                  key={info.code}
                  label={info.label}
                  hint={hintFor(info)}
                  checked={chosen.has(info.code)}
                  disabled={info.locked !== null}
                  onChange={(event) => change(info, event.target.checked)}
                />
              ))}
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
          {role ? (
            removable ? (
              <Button
                variant="danger"
                onClick={() => {
                  // A refusal from an earlier try is about then, not now.
                  remove.reset();
                  setRemoving(true);
                }}
              >
                Remove role
              </Button>
            ) : (
              <p className="max-w-[60ch] text-ink-2">{role.cannot_remove}</p>
            )
          ) : null}
        </FormActions>
      </Form>

      {removeDialog}
    </Page>
  );
}
