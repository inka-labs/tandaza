"""Base class and shared column helpers for all tables."""

import enum
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, MetaData, Numeric, func, text
from sqlalchemy import Enum as SqlEnum
from sqlalchemy.orm import DeclarativeBase, Mapped, MappedColumn, mapped_column

from tandaza.core.db import CURRENT_TENANT_SQL

# Money is stored to 2 decimal places and quantities to 3. Both travel as Decimal, never float.
Money = Annotated[Decimal, mapped_column(Numeric(14, 2))]
Quantity = Annotated[Decimal, mapped_column(Numeric(14, 3))]


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map = {datetime: DateTime(timezone=True)}  # noqa: RUF012


class IdMixin:
    """Time-ordered UUID key. Field devices may supply their own, which makes a retried upload harmless."""

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid.uuid7)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class TenantMixin:
    """Marks a table as tenant-owned. The database fills `tenant_id` from the request's tenant setting,
    and the row-level security policy (see migrations) hides other tenants' rows."""

    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("tenants.id", ondelete="CASCADE"), server_default=text(CURRENT_TENANT_SQL), index=True
    )


def enum_column[E: enum.StrEnum](enum_type: type[E], **kwargs: Any) -> MappedColumn[E]:
    """A column holding one of a StrEnum's values, stored as plain text.

    Plain text instead of a Postgres enum type, because adding a value to a Postgres enum needs its own
    migration step. Pydantic rejects unknown values on the way in; this converts on the way out.
    """
    column_type = SqlEnum(
        enum_type, native_enum=False, length=30, values_callable=lambda e: [m.value for m in e]
    )
    return mapped_column(column_type, **kwargs)


def tenant_table_names() -> list[str]:
    """Every table that carries `tenant_id`, in name order. Used by migrations' checks and by tests."""
    return sorted(t.name for t in Base.metadata.tables.values() if "tenant_id" in t.c)
