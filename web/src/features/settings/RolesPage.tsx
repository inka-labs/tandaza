// What each role allows. Anyone who may see users may look; changing roles is for those who manage them.

import { useListPermissions, useListRoles } from "@/api/generated/endpoints/roles/roles";
import type { RoleRead } from "@/api/generated/model";
import { useCan, useSession } from "@/lib";
import { type Column, DataTable, Empty, LinkButton, NoAccessPage, Page, Panel, TextLink } from "@/ui";
import { allowsText } from "./words";

export function RolesPage() {
  const can = useCan();
  const { role: mine } = useSession();
  const allowed = can("users.view");
  const manage = can("roles.manage");

  const roles = useListRoles({ query: { enabled: allowed } });
  const permissions = useListPermissions({ query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const columns: Column<RoleRead>[] = [
    {
      id: "name",
      header: "Role",
      essential: true,
      // The long list beside it is what takes the space that is left. The name wraps only between
      // words, so its narrowest is its longest word and it is never broken inside one (Accountan/t).
      cell: (role) => (
        <span className="whitespace-normal">
          <TextLink to={`/settings/roles/${role.id}/edit`}>
            {role.name}
            {role.id === mine.id ? <span className="font-normal text-ink-2"> (yours)</span> : null}
          </TextLink>
        </span>
      ),
    },
    {
      id: "allows",
      header: "Allows",
      under: "name",
      fill: true,
      cell: (role) => (permissions.data ? allowsText(role, permissions.data) : ""),
    },
    {
      id: "users",
      header: "People",
      align: "end",
      essential: true,
      cell: (role) => <span className="num">{role.users}</span>,
    },
    {
      id: "count",
      header: "Permissions",
      align: "end",
      cell: (role) => <span className="num">{role.permissions.length}</span>,
    },
  ];

  return (
    <Page
      title="Roles"
      actions={
        manage ? (
          <LinkButton to="/settings/roles/new" variant="primary">
            Add role
          </LinkButton>
        ) : null
      }
    >
      <Panel flush>
        <DataTable
          caption="Roles"
          columns={columns}
          rows={roles.data}
          rowKey={(role) => role.id}
          loading={roles.isPending}
          error={roles.error}
          onRetry={() => void roles.refetch()}
          empty={
            <Empty
              title="No roles yet"
              action={
                manage ? (
                  <LinkButton to="/settings/roles/new" variant="primary">
                    Add role
                  </LinkButton>
                ) : undefined
              }
            >
              Add a role to choose what a group of people can do.
            </Empty>
          }
        />
      </Panel>
    </Page>
  );
}
