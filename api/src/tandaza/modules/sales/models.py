"""Sales orders.

In this version an order is sold from a warehouse or van and invoiced in one step: confirming it takes
the stock and puts the total on the customer's account. Pre-selling (order now, deliver and invoice
later) will add a delivery step between the two.
"""

from datetime import datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from sqlalchemy import ForeignKey, Numeric, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tandaza.core.models import Base, IdMixin, Money, Quantity, TenantMixin, TimestampMixin, enum_column
from tandaza.modules.catalog.models import PriceList
from tandaza.modules.customers.models import Customer
from tandaza.modules.inventory.models import Warehouse
from tandaza.modules.org.models import User

ZERO = Decimal("0")


class OrderStatus(StrEnum):
    DRAFT = "draft"  # saved, no effect on stock or the customer's account
    CONFIRMED = "confirmed"  # stock taken, customer invoiced
    CANCELLED = "cancelled"


class OrderLine(IdMixin, TenantMixin, Base):
    __tablename__ = "order_lines"

    order_id: Mapped[UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id"))
    product_unit_id: Mapped[UUID] = mapped_column(ForeignKey("product_units.id"), index=True)
    # Copied from the product when the order is made, so later renames do not rewrite old invoices.
    product_name: Mapped[str] = mapped_column(String(200))
    unit_name: Mapped[str] = mapped_column(String(50))
    quantity: Mapped[Quantity]  # in packs of `product_unit_id`
    base_quantity: Mapped[Quantity]  # the same amount in base units, which is what leaves stock
    unit_price: Mapped[Money]  # per pack, excluding tax
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    subtotal: Mapped[Money]
    tax: Mapped[Money]
    total: Mapped[Money]


class Order(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "orders"
    __table_args__ = (UniqueConstraint("tenant_id", "number"),)
    __allow_unmapped__ = True  # for `paid` and `outstanding` below

    number: Mapped[str] = mapped_column(String(30))
    customer_id: Mapped[UUID] = mapped_column(ForeignKey("customers.id"), index=True)
    warehouse_id: Mapped[UUID] = mapped_column(ForeignKey("warehouses.id"), index=True)
    rep_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    price_list_id: Mapped[UUID] = mapped_column(ForeignKey("price_lists.id"))
    status: Mapped[OrderStatus] = enum_column(OrderStatus, default=OrderStatus.DRAFT, index=True)
    # When the sale happened in the field, which can be well before an offline device uploads it.
    ordered_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
    confirmed_at: Mapped[datetime | None]
    # Who did each step. `rep_id` is who the sale is credited to, which is not always who keyed it in.
    created_by_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    confirmed_by_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    cancelled_at: Mapped[datetime | None]
    cancelled_by_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    subtotal: Mapped[Money]
    tax_total: Mapped[Money]
    total: Mapped[Money]
    note: Mapped[str | None] = mapped_column(String(500))

    lines: Mapped[list[OrderLine]] = relationship(
        order_by=OrderLine.id, lazy="selectin", cascade="all, delete-orphan"
    )
    customer: Mapped[Customer] = relationship(viewonly=True)
    warehouse: Mapped[Warehouse] = relationship(viewonly=True)
    price_list: Mapped[PriceList] = relationship(viewonly=True)
    rep: Mapped[User] = relationship(viewonly=True, foreign_keys=[rep_id])
    created_by: Mapped[User] = relationship(viewonly=True, foreign_keys=[created_by_id])
    confirmed_by: Mapped[User | None] = relationship(viewonly=True, foreign_keys=[confirmed_by_id])
    cancelled_by: Mapped[User | None] = relationship(viewonly=True, foreign_keys=[cancelled_by_id])

    # Set by `service.attach_payments` before an order is shown; not stored.
    paid: Decimal = ZERO
    outstanding: Decimal | None = None
    settled: bool = False
