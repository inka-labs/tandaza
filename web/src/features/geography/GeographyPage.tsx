// Regions, territories and routes on one page, side by side, with who works each route. Selecting a
// region or a territory is a link, so the view can be shared and the back button steps through it.

import { keepPreviousData } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import {
  useListRegions,
  useListRoutes,
  useListTerritories,
  useReadRegion,
  useReadTerritory,
  useUpdateRegion,
  useUpdateRoute,
  useUpdateTerritory,
} from "@/api/generated/endpoints/geography/geography";
import { useListPeople } from "@/api/generated/endpoints/users/users";
import { ApiError } from "@/api/http";
import { isId, oneOf, PAGE_SIZE, pageFromParam, useCan, useListParams } from "@/lib";
import {
  Button,
  Field,
  FilterBar,
  LinkButton,
  NoAccessPage,
  notify,
  Page,
  Panel,
  Problem,
  SearchBox,
  Select,
} from "@/ui";
import { type PanelContext, RegionsPanel, RoutesPanel, TerritoriesPanel } from "./Panels";
import { CHOICES, geographyUrl, IS_ACTIVE, NO_REP } from "./words";

// Every filter the page has, with what it holds when nothing is chosen. `region` and `territory` are
// the selection; the three page numbers belong to the three panels (the plain `page` is the routes').
const FILTERS = {
  region: "",
  territory: "",
  rep: "",
  q: "",
  state: "active",
  region_page: "",
  territory_page: "",
};

// What each filter must look like to be taken from the address; one that does not is not set.
const SHAPES = {
  region: isId,
  territory: isId,
  rep: (text: string) => text === NO_REP || isId(text),
  state: oneOf(Object.keys(IS_ACTIVE)),
};

function isMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

export function GeographyPage() {
  const can = useCan();
  const [filters, setFilter, paging] = useListParams(FILTERS, { shapes: SHAPES });
  const [searchParams, setSearchParams] = useSearchParams();
  const allowed = can("geography.view");
  const manage = can("geography.manage");

  const { region, territory, rep } = filters;
  const regionPage = pageFromParam(filters.region_page);
  const territoryPage = pageFromParam(filters.territory_page);
  const isActive = IS_ACTIVE[filters.state];

  const regions = useListRegions(
    { is_active: isActive, limit: PAGE_SIZE, offset: (regionPage - 1) * PAGE_SIZE },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const territories = useListTerritories(
    {
      region_id: region || undefined,
      is_active: isActive,
      limit: PAGE_SIZE,
      offset: (territoryPage - 1) * PAGE_SIZE,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  const routes = useListRoutes(
    {
      // With a territory chosen, its routes; with only a region, the routes of all its territories.
      territory_id: territory || undefined,
      region_id: territory ? undefined : region || undefined,
      assigned_user_id: rep && rep !== NO_REP ? rep : undefined,
      unassigned: rep === NO_REP ? true : undefined,
      q: filters.q || undefined,
      is_active: isActive,
      limit: paging.limit,
      offset: paging.offset,
    },
    { query: { enabled: allowed, placeholderData: keepPreviousData } },
  );
  // The chosen region's and territory's own names, for the panel titles, even when the one chosen
  // is switched off or on another page of its list.
  const regionRead = useReadRegion(region, { query: { enabled: allowed && region !== "" } });
  const territoryRead = useReadTerritory(territory, { query: { enabled: allowed && territory !== "" } });
  // Anyone who may see routes may see who works them. A switched-off person can still hold routes.
  const people = useListPeople({ limit: CHOICES, include_inactive: true }, { query: { enabled: allowed } });

  const updateRegion = useUpdateRegion();
  const updateTerritory = useUpdateTerritory();
  const updateRoute = useUpdateRoute();

  if (!allowed) return <NoAccessPage />;

  const search = searchParams.toString();
  const to = (changes: Record<string, string | null>) => geographyUrl(searchParams, changes);
  const setSide = (name: "region_page" | "territory_page") => (next: number) =>
    setSearchParams((current) => {
      const params = new URLSearchParams(current);
      if (next <= 1) params.delete(name);
      else params.set(name, String(next));
      return params;
    });

  // The first load was refused: the role changed after the menu was made. Nothing else is drawn.
  const refused = [regions, territories, routes].find(
    (query) => query.error instanceof ApiError && query.error.status === 403,
  );
  if (refused && !refused.data) {
    return (
      <Page title="Regions and routes">
        <Panel>
          <Problem error={refused.error} />
        </Panel>
      </Page>
    );
  }

  function switcher(
    mutate: (
      variables: { itemId: string; data: { is_active: boolean } },
      options: { onSuccess: () => void; onError: (error: unknown) => void },
    ) => void,
  ) {
    return (id: string, name: string, active: boolean) =>
      mutate(
        { itemId: id, data: { is_active: active } },
        {
          onSuccess: () => notify.done(`${name} switched ${active ? "on" : "off"}`),
          // Whatever the API said is shown. The lists are asked for again by the app, as after any save.
          onError: (error) => notify.problem(error),
        },
      );
  }
  const pending = (mutation: { isPending: boolean; variables?: { itemId: string } | undefined }) =>
    mutation.isPending ? mutation.variables?.itemId : undefined;

  const context = (
    mutation: Parameters<typeof pending>[0],
    mutate: Parameters<typeof switcher>[0],
  ): PanelContext => ({
    manage,
    to,
    search: search ? `?${search}` : "",
    state: filters.state,
    saving: pending(mutation),
    onSwitch: switcher(mutate),
  });

  const filtered = rep !== "" || filters.q !== "";
  const clear = () => setFilter({ rep: "", q: "" });
  const regionName = regionRead.data?.name;
  const territoryName = territoryRead.data?.name;
  const routesTitle = territory
    ? territoryName
      ? `Routes in ${territoryName}`
      : "Routes"
    : region && regionName
      ? `Routes in ${regionName}`
      : "Routes";

  // A bookmarked or stale id: say so, in place of the panels that depend on it.
  const regionMissing = region !== "" && isMissing(regionRead.error);
  const territoryMissing = territory !== "" && !regionMissing && isMissing(territoryRead.error);

  return (
    <Page
      title="Regions and routes"
      actions={
        manage ? (
          <LinkButton to={`/geography/regions/new${search ? `?${search}` : ""}`} variant="primary">
            Add region
          </LinkButton>
        ) : null
      }
    >
      {/* Whether switched-off records show applies to all three lists; the search and rep are the routes'. */}
      <div className="mb-4 flex">
        <Field label="Show">
          <Select
            value={filters.state}
            onChange={(event) =>
              setFilter({ state: event.target.value, region_page: "", territory_page: "" })
            }
          >
            <option value="active">Active</option>
            <option value="off">Switched off</option>
            <option value="all">All</option>
          </Select>
        </Field>
      </div>

      <div className="flex flex-col gap-6">
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <RegionsPanel
            query={regions}
            context={context(updateRegion, updateRegion.mutate)}
            selected={region}
            page={regionPage}
            onPage={setSide("region_page")}
          />
          {regionMissing ? (
            <Missing error={regionRead.error} />
          ) : (
            <TerritoriesPanel
              query={territories}
              context={context(updateTerritory, updateTerritory.mutate)}
              regionName={regionName}
              region={region}
              selected={territory}
              page={territoryPage}
              onPage={setSide("territory_page")}
            />
          )}
        </div>
        {regionMissing ? null : territoryMissing ? (
          <Missing error={territoryRead.error} />
        ) : (
          <RoutesPanel
            query={routes}
            context={context(updateRoute, updateRoute.mutate)}
            title={routesTitle}
            region={region}
            territory={territory}
            filtered={filtered}
            onClear={clear}
            filters={
              <FilterBar
                className="mb-0 border-b border-rule px-4 py-3"
                active={rep !== "" ? 1 : 0}
                search={
                  <SearchBox
                    value={filters.q}
                    onChange={(q) => setFilter("q", q)}
                    label="Search routes"
                    placeholder="Route name"
                  />
                }
              >
                <Field label="Rep">
                  <Select value={rep} onChange={(event) => setFilter("rep", event.target.value)}>
                    <option value="">All reps</option>
                    <option value={NO_REP}>No rep</option>
                    {people.data?.items.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.full_name}
                        {person.is_active ? "" : " (switched off)"}
                      </option>
                    ))}
                  </Select>
                </Field>
                {filtered ? (
                  <Button variant="quiet" onClick={clear}>
                    Clear filters
                  </Button>
                ) : null}
              </FilterBar>
            }
            page={paging.page}
            onPage={paging.setPage}
          />
        )}
      </div>
    </Page>
  );
}

/** The chosen region or territory is not there: what the API said, and the way back to the whole list. */
function Missing({ error }: { error: unknown }) {
  return (
    <Panel>
      <Problem error={error} />
      <div className="flex justify-center pb-6">
        <LinkButton to="/geography">Show all regions</LinkButton>
      </div>
    </Panel>
  );
}
