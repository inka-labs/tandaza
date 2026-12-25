"""Tenants, their users and roles."""

from uuid import UUID

from sqlalchemy import ARRAY, ForeignKey, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tandaza.core.db import CURRENT_TENANT_SQL
from tandaza.core.models import Base, IdMixin, TenantMixin, TimestampMixin
from tandaza.core.permissions import Permission


class Tenant(IdMixin, TimestampMixin, Base):
    """A company using Tandaza. The only table without `tenant_id`: it is what tenants are scoped by."""

    __tablename__ = "tenants"

    slug: Mapped[str] = mapped_column(String(63), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    # IANA name. Decides where a "day" starts and ends in date filters and reports.
    timezone: Mapped[str] = mapped_column(String(50), default="Africa/Nairobi")
    is_active: Mapped[bool] = mapped_column(default=True)


class Role(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "roles"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)

    name: Mapped[str] = mapped_column(String(100))
    permissions: Mapped[list[str]] = mapped_column(ARRAY(String(50)), default=list)

    def grants(self, permission: Permission) -> bool:
        return permission.value in self.permissions


class User(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("tenant_id", "email"),)

    email: Mapped[str] = mapped_column(String(254))
    full_name: Mapped[str] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(30))
    password_hash: Mapped[str] = mapped_column(String(255))
    role_id: Mapped[UUID] = mapped_column(ForeignKey("roles.id"))
    is_active: Mapped[bool] = mapped_column(default=True)

    role: Mapped[Role] = relationship(lazy="joined")

    def can(self, permission: Permission) -> bool:
        return self.role.grants(permission)


class DocumentCounter(Base):
    """The last number issued per document type (orders, payments), so numbers run per tenant."""

    __tablename__ = "document_counters"

    # Declared here instead of through TenantMixin because it is part of the primary key.
    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"),
        server_default=text(CURRENT_TENANT_SQL),
        primary_key=True,
    )
    key: Mapped[str] = mapped_column(String(30), primary_key=True)
    value: Mapped[int] = mapped_column(default=0)
