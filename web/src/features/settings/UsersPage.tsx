// The people who can sign in to the company: who they are, their role, and whether they are switched on.

import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { useListRoles } from "@/api/generated/endpoints/roles/roles";
import { useListUsers } from "@/api/generated/endpoints/users/users";
import type { UserRead } from "@/api/generated/model";
import { isId, useCan, useListParams, useSession } from "@/lib";
import {
  Button,
  type Column,
  DataTable,
  Empty,
  Field,
  FilterBar,
  InUse,
  LinkButton,
  NoAccessPage,
  Page,
  Pager,
  Panel,
  SearchBox,
  Select,
} from "@/ui";

const FILTERS = { q: "", role: "", state: "active" };

/** What the "State" filter sends as `is_active`: only active, only switched off, or both. */
const IS_ACTIVE: Record<string, boolean | undefined> = { active: true, off: false, all: undefined };

export function UsersPage() {
  const can = useCan();
  const { user: me } = useSession();
  const [filters, setFilter, paging] = useListParams(FILTERS);
  const allowed = can("users.view");

  const users = useListUsers(
    {
      q: filters.q || undefined,
      role_id: isId(filters.role) ? filters.role : undefined,
      is_active: IS_ACTIVE[filters.state],
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const roles = useListRoles({ query: { enabled: allowed } });

  if (!allowed) return <NoAccessPage />;

  const filtered = Object.entries(filters).some(
    ([name, value]) => value !== FILTERS[name as keyof typeof FILTERS],
  );
  const manage = can("users.manage");

  const columns: Column<UserRead>[] = [
    {
      id: "name",
      header: "Name",
      essential: true,
      fill: true,
      cell: (user) => {
        const name = (
          <>
            {user.full_name}
            {user.id === me.id ? <span className="font-normal text-ink-2"> (you)</span> : null}
          </>
        );
        // The API says whether this person may be changed by the signed-in one.
        return manage && user.editable ? (
          <Link
            to={`/settings/users/${user.id}/edit`}
            title={user.full_name}
            className="font-semibold text-carbon underline decoration-carbon-soft underline-offset-4 hover:decoration-carbon"
          >
            {name}
          </Link>
        ) : (
          <span className="font-semibold" title={user.full_name}>
            {name}
          </span>
        );
      },
    },
    {
      id: "email",
      header: "Email",
      under: "name",
      cell: (user) => <span title={user.email}>{user.email}</span>,
    },
    {
      id: "phone",
      header: "Phone",
      cell: (user) =>
        user.phone ? <span className="num">{user.phone}</span> : <span className="text-ink-2">—</span>,
    },
    { id: "role", header: "Role", essential: true, cell: (user) => user.role.name },
    { id: "state", header: "State", under: "role", cell: (user) => <InUse active={user.is_active} /> },
  ];

  return (
    <Page
      title="Users"
      actions={
        manage ? (
          <LinkButton to="/settings/users/new" variant="primary">
            Add user
          </LinkButton>
        ) : null
      }
    >
      <FilterBar
        active={
          Object.entries(filters).filter(
            ([name, value]) => name !== "q" && value !== FILTERS[name as keyof typeof FILTERS],
          ).length
        }
        search={
          <SearchBox
            value={filters.q}
            onChange={(q) => setFilter("q", q)}
            label="Search users"
            placeholder="Name or email"
          />
        }
      >
        <Field label="Role">
          <Select value={filters.role} onChange={(event) => setFilter("role", event.target.value)}>
            <option value="">All roles</option>
            {roles.data?.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="State">
          <Select value={filters.state} onChange={(event) => setFilter("state", event.target.value)}>
            <option value="active">Active</option>
            <option value="off">Switched off</option>
            <option value="all">All</option>
          </Select>
        </Field>
        {filtered ? (
          <Button variant="quiet" onClick={() => setFilter(FILTERS)}>
            Clear filters
          </Button>
        ) : null}
      </FilterBar>

      <Panel flush>
        <DataTable
          caption="Users"
          columns={columns}
          rows={users.data?.items}
          rowKey={(user) => user.id}
          loading={users.isFetching && (users.isPending || users.isPlaceholderData)}
          error={users.error}
          onRetry={() => void users.refetch()}
          empty={
            <Empty
              title="No users found"
              action={
                filtered ? (
                  <Button size="sm" onClick={() => setFilter(FILTERS)}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            >
              Change the search or filters to see more people.
            </Empty>
          }
        />
        <Pager
          page={paging.page}
          pageSize={paging.limit}
          total={users.data?.total}
          onPage={paging.setPage}
          noun="users"
        />
      </Panel>
    </Page>
  );
}
