"""Where the business operates: regions, the territories inside them, and the routes reps walk."""

from uuid import UUID

from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tandaza.core.models import Base, IdMixin, TenantMixin, TimestampMixin
from tandaza.modules.org.models import User


class Region(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "regions"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)

    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(default=True)


class Territory(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "territories"
    __table_args__ = (UniqueConstraint("tenant_id", "region_id", "name"),)

    region_id: Mapped[UUID] = mapped_column(ForeignKey("regions.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(default=True)

    region: Mapped[Region] = relationship(viewonly=True)


class Route(IdMixin, TenantMixin, TimestampMixin, Base):
    """A named round of customers, usually worked by one rep."""

    __tablename__ = "routes"
    __table_args__ = (UniqueConstraint("tenant_id", "territory_id", "name"),)

    territory_id: Mapped[UUID] = mapped_column(ForeignKey("territories.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    assigned_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    is_active: Mapped[bool] = mapped_column(default=True)

    territory: Mapped[Territory] = relationship(viewonly=True)
    assigned_user: Mapped[User | None] = relationship(viewonly=True)
