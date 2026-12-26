"""Products, how they are packed, and what they cost.

A product has one base unit (factor 1, e.g. "Packet") and any number of larger packs (e.g. "Carton",
factor 24). Stock is always counted in base units. Prices are set per pack on a price list, because a
carton is rarely priced at exactly 24 packets.
"""

from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    column,
    exists,
    table,
    text,
)
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from tandaza.core.models import Base, IdMixin, Money, TenantMixin, TimestampMixin


class ProductCategory(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "product_categories"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)

    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(default=True)


class ProductUnit(IdMixin, TenantMixin, Base):
    """One way a product is packed. `factor` is how many base units it holds."""

    __tablename__ = "product_units"
    __table_args__ = (
        UniqueConstraint("tenant_id", "product_id", "name"),
        CheckConstraint("factor > 0", name="factor_positive"),
        # At most one base unit per product, guaranteed by the database.
        Index("uq_product_units_one_base", "product_id", unique=True, postgresql_where=text("factor = 1")),
    )

    product_id: Mapped[UUID] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(50))
    factor: Mapped[Decimal] = mapped_column(Numeric(12, 3))

    if TYPE_CHECKING:
        # Set just below the class; declared here only so the type checker knows it.
        sold: Mapped[bool]

    @property
    def is_base(self) -> bool:
        """The pack stock is counted in: the one that holds exactly one."""
        return self.factor == 1


# Whether any order has ever used the pack, read with the pack itself so that no caller can forget to
# ask. Once sold, a pack's size cannot change and it cannot be removed. The order lines' table is named
# here by hand, because the sales module's models import this one and cannot be imported back.
_order_lines = table("order_lines", column("product_unit_id"))
ProductUnit.sold = column_property(exists().where(_order_lines.c.product_unit_id == ProductUnit.id))


class Product(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "products"
    __table_args__ = (UniqueConstraint("tenant_id", "sku"),)

    sku: Mapped[str] = mapped_column(String(50))
    name: Mapped[str] = mapped_column(String(200), index=True)
    category_id: Mapped[UUID | None] = mapped_column(ForeignKey("product_categories.id"), index=True)
    # Percent, e.g. 16.00. Prices on price lists exclude tax.
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("16.00"))
    is_active: Mapped[bool] = mapped_column(default=True)

    units: Mapped[list[ProductUnit]] = relationship(
        order_by=ProductUnit.factor, lazy="selectin", cascade="all, delete-orphan"
    )
    category: Mapped[ProductCategory | None] = relationship(viewonly=True)


class PriceList(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "price_lists"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name"),
        # At most one default price list per tenant.
        Index("uq_price_lists_one_default", "tenant_id", unique=True, postgresql_where=text("is_default")),
    )

    name: Mapped[str] = mapped_column(String(200))
    currency: Mapped[str] = mapped_column(String(3), default="KES")
    is_default: Mapped[bool] = mapped_column(default=False)
    is_active: Mapped[bool] = mapped_column(default=True)


class PriceListItem(IdMixin, TenantMixin, TimestampMixin, Base):
    """The price of one pack of one product on one price list, excluding tax."""

    __tablename__ = "price_list_items"
    __table_args__ = (UniqueConstraint("price_list_id", "product_unit_id"),)

    price_list_id: Mapped[UUID] = mapped_column(ForeignKey("price_lists.id", ondelete="CASCADE"), index=True)
    product_unit_id: Mapped[UUID] = mapped_column(ForeignKey("product_units.id", ondelete="CASCADE"))
    price: Mapped[Money]
