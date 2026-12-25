"""The outlets a distributor sells to."""

from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from sqlalchemy import ForeignKey, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tandaza.core.models import Base, IdMixin, Money, TenantMixin, TimestampMixin, enum_column
from tandaza.modules.catalog.models import PriceList
from tandaza.modules.geography.models import Route


class Channel(StrEnum):
    """How the outlet trades, which decides how it is served and priced."""

    GENERAL_TRADE = "general_trade"  # kiosks, dukas, small shops
    MODERN_TRADE = "modern_trade"  # supermarkets and chains
    WHOLESALE = "wholesale"
    HORECA = "horeca"  # hotels, restaurants, cafes
    DISTRIBUTOR = "distributor"
    INSTITUTION = "institution"


class CustomerCategory(IdMixin, TenantMixin, TimestampMixin, Base):
    """The tenant's own grouping of customers, e.g. 'Key account', 'Kiosk'."""

    __tablename__ = "customer_categories"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)

    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(default=True)


class Customer(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "customers"
    __table_args__ = (UniqueConstraint("tenant_id", "code"),)

    code: Mapped[str] = mapped_column(String(50))
    name: Mapped[str] = mapped_column(String(200), index=True)
    channel: Mapped[Channel] = enum_column(Channel, default=Channel.GENERAL_TRADE)
    category_id: Mapped[UUID | None] = mapped_column(ForeignKey("customer_categories.id"), index=True)
    route_id: Mapped[UUID | None] = mapped_column(ForeignKey("routes.id"), index=True)
    price_list_id: Mapped[UUID | None] = mapped_column(ForeignKey("price_lists.id"))
    contact_name: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(30))
    # WGS84 degrees. A PostGIS point is added with the territory features.
    latitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6))
    longitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6))
    # The most the customer may owe. Recorded now; enforced when approval rules are added.
    credit_limit: Mapped[Money] = mapped_column(default=Decimal("0"))
    is_active: Mapped[bool] = mapped_column(default=True)

    category: Mapped[CustomerCategory | None] = relationship(viewonly=True)
    route: Mapped[Route | None] = relationship(viewonly=True)
    price_list: Mapped[PriceList | None] = relationship(viewonly=True)
