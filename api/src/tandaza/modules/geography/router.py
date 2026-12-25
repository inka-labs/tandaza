from fastapi import APIRouter

from tandaza.core.crud import crud_routes
from tandaza.core.permissions import Permission
from tandaza.modules.geography import schemas as s
from tandaza.modules.geography.models import Region, Route, Territory

router = APIRouter(prefix="/geography", tags=["geography"])

_access = {"view": Permission.GEOGRAPHY_VIEW, "manage": Permission.GEOGRAPHY_MANAGE}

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
    **_access,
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
    **_access,
)
crud_routes(
    router,
    "/routes",
    name="routes",
    singular="route",
    model=Route,
    read=s.RouteRead,
    create=s.RouteCreate,
    update=s.RouteUpdate,
    search=[Route.name],
    order_by=Route.name,
    filters=[Route.territory_id, Route.assigned_user_id, Route.is_active],
    **_access,
)
