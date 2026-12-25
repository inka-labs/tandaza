"""Tenants, their users and roles, and the sign-ins that are still alive."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import ARRAY, ForeignKey, Index, String, UniqueConstraint, func, text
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
    # ISO 4217. The one currency the company's amounts are in.
    currency: Mapped[str] = mapped_column(String(3), default="KES", server_default="KES")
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
    # Raised when the password changes. Access tokens carry the value they were issued under, so a
    # token from before the change stops working at once.
    token_version: Mapped[int] = mapped_column(default=0, server_default="0")

    role: Mapped[Role] = relationship(lazy="joined")

    def set_password(self, password_hash: str) -> None:
        self.password_hash = password_hash
        self.token_version = (self.token_version or 0) + 1

    def can(self, permission: Permission) -> bool:
        return self.role.grants(permission)

    def holds_everything_in(self, role: Role) -> bool:
        """True when this user's own role allows everything `role` allows.

        The rule behind user and role administration: nobody can hand out, or take control of, more
        than they hold themselves.
        """
        return set(role.permissions) <= set(self.role.permissions)


class AuthSession(IdMixin, TenantMixin, Base):
    """One refresh token. A sign-in is a chain of these sharing `family_id`: each time the token is
    used it is replaced by the next in the chain, and the used one is kept so a replay can be noticed.

    Only a hash of the token's secret is stored, so reading this table does not let anyone sign in.
    """

    __tablename__ = "auth_sessions"
    __table_args__ = (Index("ix_auth_sessions_family", "tenant_id", "family_id"),)

    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    family_id: Mapped[UUID]
    token_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    used_at: Mapped[datetime | None]  # when it was exchanged for the next one
    revoked_at: Mapped[datetime | None]  # signed out, password changed, or a replay was noticed
    user_agent: Mapped[str | None] = mapped_column(String(200))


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
