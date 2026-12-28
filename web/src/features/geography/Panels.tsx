// The three panels of the geography page. Each is given the query it shows, so each can be loading,
// empty or failed without the others knowing.

import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type {
  PageRegionRead,
  PageRouteRead,
  PageTerritoryRead,
  RegionRead,
  RouteRead,
  TerritoryRead,
} from "@/api/generated/model";
import { PAGE_SIZE } from "@/lib";
import { Button, type Column, DataTable, Empty, InUse, LinkButton, Pager, Panel } from "@/ui";
import { NameLink, RowActions } from "./parts";

/** What every panel is told about the page it sits in. */
export interface PanelContext {
  manage: boolean;
  /** The address of this page with changes made to what is chosen (see `geographyUrl`). */
  to: (changes: Record<string, string | null>) => string;
  /** The current query string, to carry to a form so its Cancel comes back to the same view. */
  search: string;
  /** The State filter: "active", "off" or "all". */
  state: string;
  /** The id of the record whose change is being saved, if any. */
  saving: string | undefined;
  onSwitch: (id: string, name: string, active: boolean) => void;
}

function loading(query: UseQueryResult): boolean {
  return query.isFetching && (query.isPending || query.isPlaceholderData);
}

function actionsColumn<Row extends { id: string; name: string; is_active: boolean }>(
  context: PanelContext,
  editPath: (row: Row) => string,
): Column<Row>[] {
  if (!context.manage) return [];
  return [
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "end",
      essential: true,
      cell: (row) => (
        <RowActions
          name={row.name}
          editTo={`${editPath(row)}${context.search}`}
          active={row.is_active}
          busy={context.saving === row.id}
          locked={context.saving !== undefined}
          onSwitch={(active) => context.onSwitch(row.id, row.name, active)}
        />
      ),
    },
  ];
}

function statusColumn<Row extends { is_active: boolean }>(under: string): Column<Row> {
  return {
    id: "status",
    header: <span className="sr-only">Status</span>,
    under,
    cell: (row) => <InUse active={row.is_active} />,
  };
}

export function RegionsPanel({
  query,
  context,
  selected,
  page,
  onPage,
}: {
  query: UseQueryResult<PageRegionRead>;
  context: PanelContext;
  selected: string;
  page: number;
  onPage: (page: number) => void;
}) {
  const columns: Column<RegionRead>[] = [
    {
      id: "name",
      header: "Region",
      essential: true,
      fill: true,
      cell: (region) => (
        <NameLink
          to={context.to({ region: region.id, territory: null, territory_page: null, page: null })}
          selected={region.id === selected}
        >
          {region.name}
        </NameLink>
      ),
    },
    statusColumn("name"),
    ...actionsColumn<RegionRead>(context, (region) => `/geography/regions/${region.id}/edit`),
  ];

  return (
    <Panel title="Regions" flush>
      <DataTable
        caption="Regions"
        columns={columns}
        rows={query.data?.items}
        rowKey={(region) => region.id}
        loading={loading(query)}
        error={query.error}
        onRetry={() => void query.refetch()}
        empty={
          context.state === "off" ? (
            <Empty title="Nothing switched off">Regions you switch off appear here.</Empty>
          ) : (
            <Empty title="No regions yet">
              {context.manage
                ? "A region is a large area you sell in, such as Nairobi. Add one, then the territories and routes inside it."
                : "No regions have been set up yet. An administrator can add them."}
            </Empty>
          )
        }
      />
      <Pager page={page} pageSize={PAGE_SIZE} total={query.data?.total} onPage={onPage} noun="regions" />
    </Panel>
  );
}

export function TerritoriesPanel({
  query,
  context,
  regionName,
  region,
  selected,
  page,
  onPage,
}: {
  query: UseQueryResult<PageTerritoryRead>;
  context: PanelContext;
  /** The selected region's name, once known. */
  regionName: string | undefined;
  /** The selected region's id, or "". */
  region: string;
  selected: string;
  page: number;
  onPage: (page: number) => void;
}) {
  const title = region && regionName ? `Territories in ${regionName}` : "Territories";
  const columns: Column<TerritoryRead>[] = [
    {
      id: "name",
      header: "Territory",
      essential: true,
      fill: true,
      cell: (territory) => (
        <NameLink
          to={context.to({
            region: territory.region.id,
            territory: territory.id,
            territory_page: null,
            page: null,
          })}
          selected={territory.id === selected}
        >
          {territory.name}
        </NameLink>
      ),
    },
    ...(region
      ? []
      : [
          {
            id: "region",
            header: "Region",
            // On a phone the region is a line under the territory, so two of the same name can be told apart.
            under: "name",
            cell: (territory) => territory.region.name,
          } satisfies Column<TerritoryRead>,
        ]),
    statusColumn("name"),
    ...actionsColumn<TerritoryRead>(context, (territory) => `/geography/territories/${territory.id}/edit`),
  ];

  const actions: ReactNode = (
    <>
      {region ? (
        <LinkButton
          to={context.to({ region: null, territory: null, territory_page: null, page: null })}
          size="sm"
          variant="quiet"
        >
          Show all
        </LinkButton>
      ) : null}
      {context.manage ? (
        <LinkButton to={`/geography/territories/new${context.search}`} size="sm">
          Add territory
        </LinkButton>
      ) : null}
    </>
  );

  return (
    <Panel title={title} actions={actions} flush>
      <DataTable
        caption={title}
        columns={columns}
        rows={query.data?.items}
        rowKey={(territory) => territory.id}
        loading={loading(query)}
        error={query.error}
        onRetry={() => void query.refetch()}
        empty={
          context.state === "off" ? (
            <Empty title="Nothing switched off">Territories you switch off appear here.</Empty>
          ) : (
            <Empty
              title={regionName && region ? `No territories in ${regionName} yet` : "No territories yet"}
            >
              {context.manage
                ? "A territory is an area inside a region, such as Westlands. Add one to start building routes."
                : "No territories have been set up here yet."}
            </Empty>
          )
        }
      />
      <Pager page={page} pageSize={PAGE_SIZE} total={query.data?.total} onPage={onPage} noun="territories" />
    </Panel>
  );
}

export function RoutesPanel({
  query,
  context,
  title,
  region,
  territory,
  filtered,
  onClear,
  filters,
  page,
  onPage,
}: {
  query: UseQueryResult<PageRouteRead>;
  context: PanelContext;
  title: string;
  region: string;
  territory: string;
  /** Whether the search or the Rep filter is set. */
  filtered: boolean;
  onClear: () => void;
  /** The search and Rep filter of the routes, drawn at the head of the panel. */
  filters: ReactNode;
  page: number;
  onPage: (page: number) => void;
}) {
  const columns: Column<RouteRead>[] = [
    {
      id: "name",
      header: "Route",
      essential: true,
      fill: true,
      cell: (route) => <span className="font-semibold">{route.name}</span>,
    },
    {
      id: "rep",
      header: "Rep",
      // On a phone the rep is the second line of the route, so a route's name has room to wrap.
      under: "name",
      cell: (route) =>
        route.assigned_user ? (
          <span>
            {route.assigned_user.full_name}
            {route.assigned_user.is_active ? null : <span className="text-ink-2"> (switched off)</span>}
          </span>
        ) : (
          <span className="text-ink-2">No rep</span>
        ),
    },
    ...(territory
      ? []
      : [
          {
            id: "territory",
            header: "Territory",
            under: "name",
            cell: (route) => (
              <NameLink
                to={context.to({
                  region: route.territory.region.id,
                  territory: route.territory_id,
                  territory_page: null,
                  page: null,
                })}
                selected={false}
              >
                {route.territory.name}
              </NameLink>
            ),
          } satisfies Column<RouteRead>,
        ]),
    ...(region
      ? []
      : [
          {
            id: "region",
            header: "Region",
            under: "name",
            cell: (route) => route.territory.region.name,
          } satisfies Column<RouteRead>,
        ]),
    statusColumn("name"),
    ...actionsColumn<RouteRead>(context, (route) => `/geography/routes/${route.id}/edit`),
  ];

  const actions: ReactNode = (
    <>
      {territory ? (
        <LinkButton to={context.to({ territory: null, page: null })} size="sm" variant="quiet">
          Show all
        </LinkButton>
      ) : null}
      {context.manage ? (
        <LinkButton to={`/geography/routes/new${context.search}`} size="sm">
          Add route
        </LinkButton>
      ) : null}
    </>
  );

  return (
    <Panel title={title} actions={actions} flush>
      {filters}
      <DataTable
        caption={title}
        columns={columns}
        rows={query.data?.items}
        rowKey={(route) => route.id}
        loading={loading(query)}
        error={query.error}
        onRetry={() => void query.refetch()}
        empty={
          filtered ? (
            <Empty
              title="No routes match"
              action={
                <Button size="sm" onClick={onClear}>
                  Clear filters
                </Button>
              }
            >
              Try another name or rep, or clear the filters.
            </Empty>
          ) : context.state === "off" ? (
            <Empty title="Nothing switched off">Routes you switch off appear here.</Empty>
          ) : (
            <Empty title="No routes yet">
              {context.manage
                ? "A route is the round a rep walks, such as Buruburu. Add one and say which rep works it."
                : "No routes have been set up here yet."}
            </Empty>
          )
        }
      />
      <Pager page={page} pageSize={PAGE_SIZE} total={query.data?.total} onPage={onPage} noun="routes" />
    </Panel>
  );
}
