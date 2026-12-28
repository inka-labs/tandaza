"""Stock, kept as a ledger.

There is no "quantity on hand" column anywhere. Every change to stock is one `StockEntry` row, and a
balance is the sum of entries. Stock on hand, the stock statement and the movement report are three
views of the same rows, so they cannot disagree. Entries are never edited or deleted: the API's
database role has no UPDATE or DELETE right on the table, and a mistake is fixed by a correcting entry.
"""

from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tandaza.core.models import Base, IdMixin, Quantity, TenantMixin, TimestampMixin, enum_column
from tandaza.modules.catalog.models import Product
from tandaza.modules.org.models import User


class WarehouseKind(StrEnum):
    WAREHOUSE = "warehouse"
    VAN = "van"  # a rep's vehicle, stocked from a warehouse and sold from directly


class StockEntryType(StrEnum):
    OPENING = "opening"  # stock counted when the system was first set up
    RECEIPT = "receipt"  # goods in from a supplier or the factory
    ADJUSTMENT = "adjustment"  # a correction after a count, damage or loss
    TRANSFER_OUT = "transfer_out"
    TRANSFER_IN = "transfer_in"
    SALE = "sale"
    RETURN = "return"  # goods back from a customer


class Warehouse(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "warehouses"
    __table_args__ = (UniqueConstraint("tenant_id", "code"),)

    code: Mapped[str] = mapped_column(String(50))
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[WarehouseKind] = enum_column(WarehouseKind, default=WarehouseKind.WAREHOUSE)
    # For a van: the rep who sells from it.
    assigned_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    is_active: Mapped[bool] = mapped_column(default=True)

    assigned_user: Mapped[User | None] = relationship(viewonly=True)


class StockEntry(IdMixin, TenantMixin, Base):
    """One movement of one product in or out of one warehouse, in the product's base unit."""

    __tablename__ = "stock_entries"
    __table_args__ = (
        CheckConstraint("quantity <> 0", name="quantity_not_zero"),
        # One document moves one product in or out of one warehouse once. This is what makes a
        # repeated upload harmless even when two copies of it arrive at the same instant.
        UniqueConstraint(
            "tenant_id",
            "reference_type",
            "reference_id",
            "warehouse_id",
            "product_id",
            "entry_type",
            name="uq_stock_entries_once_per_document",
            info={"message": "This stock movement has already been recorded.", "field": None},
        ),
        Index("ix_stock_entries_balance", "tenant_id", "warehouse_id", "product_id"),
    )

    warehouse_id: Mapped[UUID] = mapped_column(ForeignKey("warehouses.id"))
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"))
    quantity: Mapped[Quantity]  # positive in, negative out
    entry_type: Mapped[StockEntryType] = enum_column(StockEntryType)
    # The document that caused the entry: ("order", <order id>), ("transfer", <transfer id>), or
    # ("manual", <an id of its own>) for a count, delivery or correction entered by hand.
    reference_type: Mapped[str] = mapped_column(String(30))
    reference_id: Mapped[UUID]
    # The stock document's own number (GR-000012 for a delivery, TR-000034 for a transfer), the same on
    # every entry of the document. Null for an entry that came from an order: its document is the
    # order, and the order has the number.
    document_number: Mapped[str | None] = mapped_column(String(20), index=True)
    note: Mapped[str | None] = mapped_column(String(500))
    occurred_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
    created_by_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    warehouse: Mapped[Warehouse] = relationship(viewonly=True)
    product: Mapped[Product] = relationship(viewonly=True)
    created_by: Mapped[User] = relationship(viewonly=True)
