from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from tandaza.core.crud import (
    Limit,
    Offset,
    Search,
    create_row,
    crud_routes,
    get_or_404,
    paginate,
    search_filter,
    update_row,
)
from tandaza.core.deps import TenantSession, require
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page
from tandaza.modules.geography import schemas as s
from tandaza.modules.geography.models import Region, Route, Territory

router = APIRouter(prefix="/geography", tags=["geography"])


crud_routes(
    router,
    "/regions",
    name="regions",
    singular="region",
    model=Region,
    read=s.RegionRead,
    create=s.RegionCreate,
    update=s.RegionUpdate,
    search=[Region.name],
    order_by=Region.name,
    filters=[Region.is_active],
    view=Permission.GEOGRAPHY_VIEW,
    manage=Permission.GEOGRAPHY_MANAGE,
)
crud_routes(
    router,
    "/territories",
    name="territories",
    singular="territory",
    model=Territory,
    read=s.TerritoryRead,
    create=s.TerritoryCreate,
    update=s.TerritoryUpdate,
    search=[Territory.name],
    order_by=Territory.name,
    filters=[Territory.region_id, Territory.is_active],
    load=[selectinload(Territory.region)],
    view=Permission.GEOGRAPHY_VIEW,
    manage=Permission.GEOGRAPHY_MANAGE,
)
# Routes are written by hand: the list filters by region and by whether a rep works the route, which
# `crud_routes` cannot express. The four operations keep the names it would have given them.
_ROUTE_LOAD = [
    selectinload(Route.territory).selectinload(Territory.region),
    selectinload(Route.assigned_user),
]


@router.get(
    "/routes",
    response_model=Page[s.RouteRead],
    dependencies=[require(Permission.GEOGRAPHY_VIEW)],
    operation_id="list_routes",
    summary="List routes",
)
def list_routes(
    session: TenantSession,
    q: Search = None,
    territory_id: UUID | None = None,
    region_id: UUID | None = None,
    assigned_user_id: UUID | None = None,
    unassigned: bool | None = None,
    is_active: bool | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    stmt = select(Route).options(*_ROUTE_LOAD).order_by(Route.name, Route.id)
    if q:
        stmt = stmt.where(search_filter([Route.name], q))
    if territory_id is not None:
        stmt = stmt.where(Route.territory_id == territory_id)
    if region_id is not None:
        stmt = stmt.where(
            Route.territory_id.in_(select(Territory.id).where(Territory.region_id == region_id))
        )
    if assigned_user_id is not None:
        stmt = stmt.where(Route.assigned_user_id == assigned_user_id)
    if unassigned is not None:
        stmt = stmt.where(
            Route.assigned_user_id.is_(None) if unassigned else Route.assigned_user_id.is_not(None)
        )
    if is_active is not None:
        stmt = stmt.where(Route.is_active == is_active)
    return paginate(session, stmt, limit, offset)


@router.post(
    "/routes",
    response_model=s.RouteRead,
    status_code=201,
    dependencies=[require(Permission.GEOGRAPHY_MANAGE)],
    operation_id="create_route",
    summary="Create a route",
)
def create_route(payload: s.RouteCreate, session: TenantSession) -> Any:
    return create_row(session, Route, payload)


@router.get(
    "/routes/{item_id}",
    response_model=s.RouteRead,
    dependencies=[require(Permission.GEOGRAPHY_VIEW)],
    operation_id="read_route",
    summary="Read a route",
)
def read_route(item_id: UUID, session: TenantSession) -> Any:
    return get_or_404(session, Route, item_id)


@router.patch(
    "/routes/{item_id}",
    response_model=s.RouteRead,
    dependencies=[require(Permission.GEOGRAPHY_MANAGE)],
    operation_id="update_route",
    summary="Update a route",
)
def update_route(item_id: UUID, payload: s.RouteUpdate, session: TenantSession) -> Any:
    return update_row(session, get_or_404(session, Route, item_id), payload)
