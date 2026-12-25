"""The only code that writes stock entries."""

from collections.abc import Iterable, Mapping
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tandaza.core.errors import NotFoundError, UnprocessableError
from tandaza.modules.catalog.models import Product
from tandaza.modules.inventory.models import StockEntry, StockEntryType, Warehouse

ZERO = Decimal("0")


def lock_warehouse(session: Session, warehouse_id: UUID) -> Warehouse:
    """Take the warehouse's row lock until the transaction ends.

    Everything that removes stock takes this first, so two sales from the same van are checked one
    after the other and cannot both spend the last carton.
    """
    warehouse = session.scalar(select(Warehouse).where(Warehouse.id == warehouse_id).with_for_update())
    if warehouse is None:
        raise NotFoundError("Warehouse not found.")
    return warehouse


def on_hand(session: Session, warehouse_id: UUID, product_ids: Iterable[UUID]) -> dict[UUID, Decimal]:
    """Quantity of each product in the warehouse, in base units. Products with no entries are absent."""
    rows = session.execute(
        select(StockEntry.product_id, func.sum(StockEntry.quantity))
        .where(StockEntry.warehouse_id == warehouse_id, StockEntry.product_id.in_(list(product_ids)))
        .group_by(StockEntry.product_id)
    ).all()
    return {product_id: quantity for product_id, quantity in rows}


def ensure_available(session: Session, warehouse_id: UUID, quantities: Mapping[UUID, Decimal]) -> None:
    """Lock the warehouse and refuse if any product has less on hand than `quantities` asks for."""
    lock_warehouse(session, warehouse_id)
    available = on_hand(session, warehouse_id, quantities.keys())
    for product_id, quantity in quantities.items():
        have = available.get(product_id, ZERO)
        if have < quantity:
            product = session.get(Product, product_id)
            name = product.name if product else str(product_id)
            raise UnprocessableError(
                f"Not enough stock of {name}: {have.normalize():f} on hand, {quantity.normalize():f} needed.",
                code="insufficient_stock",
            )


def post_entries(
    session: Session,
    *,
    warehouse_id: UUID,
    quantities: Mapping[UUID, Decimal],
    entry_type: StockEntryType,
    user_id: UUID,
    reference_type: str | None = None,
    reference_id: UUID | None = None,
    note: str | None = None,
    occurred_at: datetime | None = None,
) -> list[StockEntry]:
    """Write one entry per product. `quantities` maps product id to a signed quantity in base units.

    Does not check availability: callers that remove stock call `ensure_available` first.
    """
    entries = []
    for product_id, quantity in quantities.items():
        entry = StockEntry(
            warehouse_id=warehouse_id,
            product_id=product_id,
            quantity=quantity,
            entry_type=entry_type,
            reference_type=reference_type,
            reference_id=reference_id,
            note=note,
            created_by=user_id,
        )
        if occurred_at is not None:
            entry.occurred_at = occurred_at
        entries.append(entry)
    session.add_all(entries)
    session.flush()
    return entries


def transfer(
    session: Session,
    *,
    from_warehouse_id: UUID,
    to_warehouse_id: UUID,
    quantities: Mapping[UUID, Decimal],
    user_id: UUID,
    transfer_id: UUID,
    note: str | None = None,
    occurred_at: datetime | None = None,
) -> list[StockEntry]:
    """Move stock between two warehouses: one entry out and one in per product, sharing `transfer_id`.

    `quantities` maps product id to a positive quantity in base units.
    """
    ensure_available(session, from_warehouse_id, quantities)
    out = post_entries(
        session,
        warehouse_id=from_warehouse_id,
        quantities={product_id: -quantity for product_id, quantity in quantities.items()},
        entry_type=StockEntryType.TRANSFER_OUT,
        user_id=user_id,
        reference_type="transfer",
        reference_id=transfer_id,
        note=note,
        occurred_at=occurred_at,
    )
    into = post_entries(
        session,
        warehouse_id=to_warehouse_id,
        quantities=quantities,
        entry_type=StockEntryType.TRANSFER_IN,
        user_id=user_id,
        reference_type="transfer",
        reference_id=transfer_id,
        note=note,
        occurred_at=occurred_at,
    )
    return [*out, *into]
