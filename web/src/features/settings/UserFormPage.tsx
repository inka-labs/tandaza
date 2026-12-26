// Adding a person and changing one: the same form at two addresses. The API says whether the signed-in
// person may give a role (`assignable`) or change a user (`editable`); the page only follows.

import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { useListRoles } from "@/api/generated/endpoints/roles/roles";
import { useCreateUser, useReadUser, useUpdateUser } from "@/api/generated/endpoints/users/users";
import type { RoleRead, UserRead } from "@/api/generated/model";
import { ApiError } from "@/api/http";
import { only, orNull, useCan, useCompany, useSession } from "@/lib";
import {
  Button,
  Dialog,
  Fact,
  Facts,
  Field,
  Form,
  FormActions,
  FormSection,
  InUse,
  LinkButton,
  NoAccessPage,
  NotFoundPage,
  notify,
  Page,
  Panel,
  PasswordInput,
  Problem,
  Select,
  Skeleton,
  TextInput,
} from "@/ui";

interface Values {
  full_name: string;
  email: string;
  phone: string;
  role_id: string;
  password: string;
}

const EMPTY: Values = { full_name: "", email: "", phone: "", role_id: "", password: "" };

const LIST = { to: "/settings/users", label: "Users" };

function fromRecord(user: UserRead): Values {
  return {
    full_name: user.full_name,
    email: user.email,
    phone: user.phone ?? "",
    role_id: user.role_id,
    password: "",
  };
}

/** The roles to offer: those the API says may be given, and the one the person already has. */
function offered(roles: RoleRead[], current?: string): RoleRead[] {
  return roles.filter((role) => role.assignable || role.id === current);
}

export function UserFormPage() {
  const { id } = useParams();
  const editing = id !== undefined;
  const can = useCan();
  const allowed = can("users.manage");

  const user = useReadUser(id ?? "", { query: { enabled: allowed && editing } });
  const roles = useListRoles({ query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;
  if (editing && user.error instanceof ApiError && user.error.status === 404) {
    return <NotFoundPage title="User not found" back={LIST} />;
  }

  const title = editing ? (user.data?.full_name ?? "Change user") : "Add user";
  const failed = (editing ? user.error : null) ?? roles.error;
  if (failed || !roles.data || (editing && user.isPending)) {
    return (
      <Page title={editing ? "Change user" : title} width="form" back={LIST}>
        <Panel>
          {failed ? (
            <Problem
              error={failed}
              onRetry={() => {
                void roles.refetch();
                if (editing) void user.refetch();
              }}
            />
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

  return <UserForm id={id} user={user.data} roles={roles.data} />;
}

function UserForm({
  id,
  user,
  roles,
}: {
  id: string | undefined;
  user: UserRead | undefined;
  roles: RoleRead[];
}) {
  const editing = id !== undefined;
  const navigate = useNavigate();
  const { tenant, user: me } = useSession();
  const { name: companyName } = useCompany();
  const own = editing && id === me.id;
  const [switching, setSwitching] = useState(false);

  const create = useCreateUser();
  const update = useUpdateUser();
  const toggle = useUpdateUser();

  const form = useForm<Values>({
    defaultValues: EMPTY,
    ...(user ? { values: fromRecord(user) } : {}),
    resetOptions: { keepDirtyValues: true },
  });

  // What the person has actually changed; a password field typed in and emptied again is no change.
  const dirty = form.formState.dirtyFields;
  const changed = Object.keys(dirty).filter(
    (name) => name !== "password" || form.getValues("password") !== "",
  );

  if (user && !user.editable) {
    return (
      <Page title={user.full_name} width="form" back={LIST} meta={<InUse active={user.is_active} />}>
        <Panel title="Details">
          <p role="note" className="mb-4 font-medium text-ink-red">
            You cannot change a user whose role allows more than your own.
          </p>
          <Facts>
            <Fact label="Email">
              <span className="num">{user.email}</span>
            </Fact>
            <Fact label="Phone">{user.phone ? <span className="num">{user.phone}</span> : null}</Fact>
            <Fact label="Role">{user.role.name}</Fact>
          </Facts>
        </Panel>
      </Page>
    );
  }

  function save(values: Values) {
    if (!editing) {
      create.mutate(
        {
          data: {
            full_name: values.full_name.trim(),
            email: values.email.trim(),
            ...(orNull(values.phone) === null ? {} : { phone: orNull(values.phone) }),
            password: values.password,
            role_id: values.role_id,
          },
        },
        {
          onSuccess: () => {
            notify.done("User added");
            void navigate(LIST.to);
          },
        },
      );
      return;
    }
    if (changed.length === 0) return;
    const request = {
      full_name: values.full_name.trim(),
      phone: orNull(values.phone),
      role_id: values.role_id,
      password: values.password,
    };
    update.mutate(
      { userId: id, data: only(request, changed) },
      {
        onSuccess: () => {
          notify.done("User saved");
          void navigate(LIST.to);
        },
      },
    );
  }

  function switchTo(active: boolean) {
    if (!user) return;
    toggle.mutate(
      { userId: user.id, data: { is_active: active } },
      {
        onSuccess: () => {
          setSwitching(false);
          notify.done(active ? "User switched on" : "User switched off");
        },
        onError: (error) => {
          // The dialog shows what the API said; a switch-on has no dialog, so it is a message.
          if (active) notify.problem(error);
        },
      },
    );
  }

  const roleChoices = offered(roles, user?.role_id);

  return (
    <Page
      title={user ? user.full_name : "Add user"}
      width="form"
      back={LIST}
      meta={
        user ? (
          <>
            <span className="num">{user.email}</span> · <InUse active={user.is_active} />
          </>
        ) : undefined
      }
    >
      <Form error={editing ? update.error : create.error} onSubmit={form.handleSubmit(save)}>
        {editing ? null : (
          <p className="max-w-[60ch] text-ink-2">
            They sign in with the company short name <span className="num">{tenant.slug}</span>, their email
            and this password{companyName ? ` at ${companyName}` : ""}.
          </p>
        )}
        <Panel>
          <FormSection title="Details" columns={2}>
            <Field label="Full name" name="full_name" required className="sm:col-span-2">
              <TextInput {...form.register("full_name")} autoComplete="off" />
            </Field>
            {editing ? null : (
              <Field label="Email" name="email" required hint="Used to sign in.">
                <TextInput {...form.register("email")} type="email" autoComplete="off" />
              </Field>
            )}
            <Field label="Phone" name="phone">
              <TextInput {...form.register("phone")} type="tel" autoComplete="off" />
            </Field>
            {own ? (
              <Fact label="Role">{user?.role.name}</Fact>
            ) : (
              <Field label="Role" name="role_id" required>
                <Select {...form.register("role_id")}>
                  <option value="">Choose a role</option>
                  {roleChoices.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </FormSection>

          <FormSection title="Sign-in">
            {own ? (
              <p>
                Change your own password under{" "}
                <Link
                  to="/settings/account"
                  className="font-semibold text-carbon underline underline-offset-4"
                >
                  Account
                </Link>
                .
              </p>
            ) : (
              <Field
                label={editing ? "New password" : "Password"}
                name="password"
                required={!editing}
                hint={
                  editing
                    ? "Leave empty to keep the current password. Setting one signs them out everywhere."
                    : "Tandaza does not send this to them. Give it to them yourself; they can change it under Account."
                }
              >
                <PasswordInput {...form.register("password")} autoComplete="new-password" />
              </Field>
            )}
            {user && !own ? (
              <div>
                {user.is_active ? (
                  <Button variant="danger" size="sm" onClick={() => setSwitching(true)}>
                    Switch off user
                  </Button>
                ) : (
                  <Button size="sm" loading={toggle.isPending} onClick={() => switchTo(true)}>
                    Switch on user
                  </Button>
                )}
              </div>
            ) : null}
          </FormSection>
        </Panel>

        <FormActions>
          <Button
            type="submit"
            variant="primary"
            loading={create.isPending || update.isPending}
            disabled={editing && changed.length === 0}
          >
            {editing ? "Save changes" : "Add user"}
          </Button>
          <LinkButton to={LIST.to} variant="quiet">
            Cancel
          </LinkButton>
        </FormActions>
      </Form>

      {user ? (
        <Dialog
          open={switching}
          onOpenChange={(open) => {
            setSwitching(open);
            if (!open) toggle.reset();
          }}
          title={`Switch off ${user.full_name}?`}
          description="They are signed out everywhere and cannot sign in until you switch them on again."
        >
          <Form error={toggle.error} onSubmit={() => switchTo(false)}>
            <FormActions>
              <Button type="submit" variant="danger" loading={toggle.isPending}>
                Switch off user
              </Button>
              <Button variant="quiet" onClick={() => setSwitching(false)}>
                Keep them on
              </Button>
            </FormActions>
          </Form>
        </Dialog>
      ) : null}
    </Page>
  );
}
