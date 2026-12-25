from uuid import UUID

from tandaza.core.schemas import Name, ReadSchema, Schema
from tandaza.modules.org.schemas import UserRef


class RegionRef(ReadSchema):
    id: UUID
    name: str


class TerritoryRef(ReadSchema):
    id: UUID
    name: str
    region: RegionRef


class RouteRef(ReadSchema):
    id: UUID
    name: str


class RegionRead(ReadSchema):
    id: UUID
    name: str
    is_active: bool


class RegionCreate(Schema):
    name: Name


class RegionUpdate(Schema):
    name: Name | None = None
    is_active: bool | None = None


class TerritoryRead(ReadSchema):
    id: UUID
    region_id: UUID
    region: RegionRef
    name: str
    is_active: bool


class TerritoryCreate(Schema):
    region_id: UUID
    name: Name


class TerritoryUpdate(Schema):
    region_id: UUID | None = None
    name: Name | None = None
    is_active: bool | None = None


class RouteRead(ReadSchema):
    id: UUID
    territory_id: UUID
    territory: TerritoryRef
    name: str
    assigned_user_id: UUID | None
    assigned_user: UserRef | None
    is_active: bool


class RouteCreate(Schema):
    territory_id: UUID
    name: Name
    assigned_user_id: UUID | None = None


class RouteUpdate(Schema):
    territory_id: UUID | None = None
    name: Name | None = None
    assigned_user_id: UUID | None = None
    is_active: bool | None = None
