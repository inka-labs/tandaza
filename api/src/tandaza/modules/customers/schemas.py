from decimal import Decimal
from typing import Annotated, Self
from uuid import UUID

from pydantic import Field, model_validator

from tandaza.core.schemas import Code, MoneyOut, Name, NonNegativeMoney, ReadSchema, Schema
from tandaza.modules.customers.models import Channel
from tandaza.modules.org.schemas import Phone

Latitude = Annotated[Decimal, Field(ge=-90, le=90, max_digits=9, decimal_places=6)]
Longitude = Annotated[Decimal, Field(ge=-180, le=180, max_digits=9, decimal_places=6)]


class CustomerCategoryRead(ReadSchema):
    id: UUID
    name: str
    is_active: bool


class CustomerCategoryCreate(Schema):
    name: Name


class CustomerCategoryUpdate(Schema):
    name: Name | None = None
    is_active: bool | None = None


class CustomerRead(ReadSchema):
    id: UUID
    code: str
    name: str
    channel: Channel
    category_id: UUID | None
    route_id: UUID | None
    price_list_id: UUID | None
    contact_name: str | None
    phone: str | None
    latitude: Decimal | None
    longitude: Decimal | None
    credit_limit: MoneyOut
    is_active: bool


class _Location(Schema):
    latitude: Latitude | None = None
    longitude: Longitude | None = None

    @model_validator(mode="after")
    def both_or_neither(self) -> Self:
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be given together")
        return self


class CustomerCreate(_Location):
    code: Code
    name: Name
    channel: Channel = Channel.GENERAL_TRADE
    category_id: UUID | None = None
    route_id: UUID | None = None
    price_list_id: UUID | None = None
    contact_name: Name | None = None
    phone: Phone | None = None
    credit_limit: NonNegativeMoney = Decimal("0")


class CustomerUpdate(_Location):
    code: Code | None = None
    name: Name | None = None
    channel: Channel | None = None
    category_id: UUID | None = None
    route_id: UUID | None = None
    price_list_id: UUID | None = None
    contact_name: Name | None = None
    phone: Phone | None = None
    credit_limit: NonNegativeMoney | None = None
    is_active: bool | None = None
