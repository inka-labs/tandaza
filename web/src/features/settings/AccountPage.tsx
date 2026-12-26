// The signed-in person's own account: their name and phone, what their role allows, and their password.
// Any signed-in person may open it; it is not in the menu, it is reached from the person's block in the bar.

import { useForm } from "react-hook-form";
import { useChangePassword, useUpdateMe } from "@/api/generated/endpoints/auth/auth";
import { useListPermissions } from "@/api/generated/endpoints/roles/roles";
import { only, orNull, useSession, useSessionContext } from "@/lib";
import {
  Button,
  Fact,
  Facts,
  Field,
  Form,
  FormActions,
  FormSection,
  notify,
  Page,
  Panel,
  PasswordInput,
  Problem,
  Skeleton,
  TextInput,
} from "@/ui";
import { groupPermissions } from "./words";

interface DetailsValues {
  full_name: string;
  phone: string;
}

interface PasswordValues {
  current_password: string;
  new_password: string;
}

export function AccountPage() {
  const { user, role, tenant } = useSession();
  const { reload, signOut } = useSessionContext();
  const permissions = useListPermissions();

  const updateMe = useUpdateMe();
  const changePassword = useChangePassword();

  const details = useForm<DetailsValues>({
    defaultValues: { full_name: user.full_name, phone: user.phone ?? "" },
  });
  const password = useForm<PasswordValues>({ defaultValues: { current_password: "", new_password: "" } });

  function saveDetails(values: DetailsValues) {
    const changed = Object.keys(details.formState.dirtyFields);
    if (changed.length === 0) return;
    const request = { full_name: values.full_name.trim(), phone: orNull(values.phone) };
    updateMe.mutate(
      { data: only(request, changed) },
      {
        onSuccess: async () => {
          // The bar shows the name, so it asks for the person again.
          await reload();
          details.reset(values);
          notify.done("Details saved");
        },
      },
    );
  }

  function savePassword(values: PasswordValues) {
    changePassword.mutate(
      { data: values },
      {
        onSuccess: async () => {
          // Every sign-in of theirs has ended, this one too: say so, then go to the sign-in page.
          notify.done("Password changed. Sign in with the new one.");
          try {
            await signOut();
          } catch (error) {
            notify.problem(error);
          }
        },
        onError: (error) => {
          if (error.code === "wrong_password") {
            password.setValue("current_password", "");
            password.setFocus("current_password");
          }
        },
      },
    );
  }

  const held = new Set<string>(role.permissions);

  return (
    <Page title="Account" width="form" back={{ to: "/", label: "Today" }}>
      <div className="flex flex-col gap-5">
        <Form error={updateMe.error} onSubmit={details.handleSubmit(saveDetails)}>
          <Panel>
            <FormSection title="Your details" columns={2}>
              <Field label="Name" name="full_name" required>
                <TextInput {...details.register("full_name")} autoComplete="name" />
              </Field>
              <Field label="Phone" name="phone">
                <TextInput {...details.register("phone")} type="tel" autoComplete="tel" />
              </Field>
            </FormSection>
            <div className="mt-5">
              <Facts>
                <Fact label="Email">
                  <span className="num">{user.email}</span>
                </Fact>
                <Fact label="Role">{role.name}</Fact>
                <Fact label="Company">{tenant.name}</Fact>
                <Fact label="Company short name">
                  <span className="num">{tenant.slug}</span>
                </Fact>
              </Facts>
            </div>
          </Panel>
          <FormActions>
            <Button type="submit" loading={updateMe.isPending} disabled={!details.formState.isDirty}>
              Save details
            </Button>
          </FormActions>
        </Form>

        <Panel title="What your role allows">
          {permissions.error ? (
            <Problem error={permissions.error} onRetry={() => void permissions.refetch()} />
          ) : permissions.data ? (
            <dl className="flex flex-col gap-3">
              {groupPermissions(permissions.data)
                .filter(([, items]) => items.some((one) => held.has(one.code)))
                .map(([group, items]) => (
                  <Fact key={group} label={group}>
                    {items
                      .filter((one) => held.has(one.code))
                      .map((one) => one.label)
                      .join(", ")}
                  </Fact>
                ))}
            </dl>
          ) : (
            <Skeleton className="h-10 w-full" />
          )}
        </Panel>

        <Form error={changePassword.error} onSubmit={password.handleSubmit(savePassword)}>
          <Panel>
            <FormSection title="Change password">
              <Field label="Current password" name="current_password" required>
                <PasswordInput {...password.register("current_password")} autoComplete="current-password" />
              </Field>
              <Field
                label="New password"
                name="new_password"
                required
                hint="You will be signed out everywhere and sign in again with the new password."
              >
                <PasswordInput {...password.register("new_password")} autoComplete="new-password" />
              </Field>
            </FormSection>
          </Panel>
          <FormActions>
            <Button type="submit" variant="primary" loading={changePassword.isPending}>
              Change password
            </Button>
          </FormActions>
        </Form>
      </div>
    </Page>
  );
}
