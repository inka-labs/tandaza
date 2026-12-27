"""The only code that writes stock entries."""

from collections.abc import Iterable, Mapping
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, case, func, select
from sqlalchemy.orm import Session

from tandaza.core.errors import NotFoundError, UnprocessableError
from tandaza.modules.catalog.models import Product
from tandaza.modules.inventory.models import StockEntry, StockEntryType, Warehouse
from tandaza.modules.org.service import next_number

ZERO = Decimal("0")

# The low-stock rule, used by the home screen and the stock lists so they cannot disagree.
LOW_WINDOW = timedelta(days=7)
VAN_LOW_PACKS = 2


def outflow_since(since: datetime) -> ColumnElement[Any]:
    """Aggregate: what left the grouped warehouse and product since `since`, in base units."""
    quantity = StockEntry.quantity
    return func.coalesce(
        func.sum(case(((quantity < 0) & (StockEntry.occurred_at >= since), -quantity), else_=0)), 0
    )


def warehouse_is_low(held: Any, week_outflow: Any) -> Any:
    """A product in a warehouse is low when something left it in the last seven days and what is on hand
    is below one day's average outflow (a seventh of that week's)."""
    return (week_outflow > 0) & (held < week_outflow / LOW_WINDOW.days)


def van_is_low(held: Any, largest_pack: Any) -> Any:
    """A product on a van is low when it holds less than two of the product's largest pack (a pack of 1
    when the product has no larger pack). Callers add their own "the van has some of it" condition."""
    return held < VAN_LOW_PACKS * largest_pack


def lock_warehouse(session: Session, warehouse_id: UUID) -> Warehouse:
    """Take the warehouse's row lock until the transaction ends.

    Everything that removes stock takes this first, so two sales from the same van are checked one
    after the other and cannot both spend the last carton.
    """
    warehouse = session.scalar(select(Warehouse).where(Warehouse.id == warehouse_id).with_for_update())
    if warehouse is None:
        raise NotFoundError("Warehouse not found.")
    return warehouse


def ensure_accepts_stock(warehouse: Warehouse, field: str) -> None:
    """A switched-off warehouse takes no more stock; it may still be emptied or corrected."""
    if not warehouse.is_active:
        raise UnprocessableError(f"{warehouse.name} is switched off.", code="inactive_warehouse", field=field)


def on_hand(
    session: Session, warehouse_id: UUID, product_ids: Iterable[UUID], *, as_of: datetime | None = None
) -> dict[UUID, Decimal]:
    """Quantity of each product in the warehouse, in base units: now, or as it stood at `as_of`.
    Products with no entries are absent."""
    stmt = (
        select(StockEntry.product_id, func.sum(StockEntry.quantity))
        .where(StockEntry.warehouse_id == warehouse_id, StockEntry.product_id.in_(list(product_ids)))
        .group_by(StockEntry.product_id)
    )
    if as_of is not None:
        stmt = stmt.where(StockEntry.occurred_at <= as_of)
    return {product_id: quantity for product_id, quantity in session.execute(stmt).all()}


def ensure_available(
    session: Session, warehouse_id: UUID, quantities: Mapping[UUID, Decimal], *, as_of: datetime | None = None
) -> None:
    """Lock the warehouse and refuse if any product has less on hand than `quantities` asks for.

    `as_of` is when the stock left, for something uploaded after the event. The stock must have been
    there at that moment as well as now, so a sale cannot be dated to before its goods arrived and
    leave the history showing less than nothing on the shelf.
    """
    lock_warehouse(session, warehouse_id)
    now = on_hand(session, warehouse_id, quantities.keys())
    then = on_hand(session, warehouse_id, quantities.keys(), as_of=as_of) if as_of is not None else now
    for product_id, quantity in quantities.items():
        have = min(now.get(product_id, ZERO), then.get(product_id, ZERO))
        if have < quantity:
            product = session.get(Product, product_id)
            name = product.name if product else "this product"
            base = next((u.name for u in product.units if u.factor == 1), "") if product else ""
            on, needed = _counted(have, base), _counted(quantity, base)
            raise UnprocessableError(
                f"Not enough stock of {name}: {on} on hand, {needed} needed.", code="insufficient_stock"
            )


def _counted(quantity: Decimal, unit: str) -> str:
    """1200 and "Packet" as "1,200 packets": digits grouped, and the pack stock is counted in."""
    figure = f"{quantity.normalize():,f}"
    if not unit:
        return figure
    word = unit.lower() if quantity == 1 else f"{unit.lower()}s"
    return f"{figure} {word}"


# Every stock document is a numbered page in the company's book, as an order and a payment are. The
# counter and the letters depend on what kind of document it is.
_NUMBERED: dict[StockEntryType, tuple[str, str]] = {
    StockEntryType.RECEIPT: ("stock_receipt", "GR"),  # goods received
    StockEntryType.ADJUSTMENT: ("stock_adjustment", "AJ"),
    StockEntryType.OPENING: ("stock_opening", "OS"),  # opening stock
}
_TRANSFER_NUMBER = ("stock_transfer", "TR")


def post_entries(
    session: Session,
    *,
    warehouse_id: UUID,
    quantities: Mapping[UUID, Decimal],
    entry_type: StockEntryType,
    user_id: UUID,
    reference_type: str,
    reference_id: UUID,
    note: str | None = None,
    occurred_at: datetime | None = None,
    document_number: str | None = None,
) -> list[StockEntry]:
    """Write one entry per product. `quantities` maps product id to a signed quantity in base units.

    Does not check availability: callers that remove stock call `ensure_available` first.

    A document entered by hand (a delivery, a count, a correction) takes the next number of its kind
    here, one number for all its entries. A transfer passes the number its two halves share. Entries
    that come from an order have none: the order is their document.
    """
    if document_number is None and reference_type == "manual":
        document_number = next_number(session, *_NUMBERED[entry_type])
    entries = []
    for product_id, quantity in quantities.items():
        entry = StockEntry(
            warehouse_id=warehouse_id,
            product_id=product_id,
            quantity=quantity,
            entry_type=entry_type,
            reference_type=reference_type,
            reference_id=reference_id,
            document_number=document_number,
            note=note,
            created_by_id=user_id,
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
    ensure_available(session, from_warehouse_id, quantities, as_of=occurred_at)
    number = next_number(session, *_TRANSFER_NUMBER)  # one number for the transfer's two halves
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
        document_number=number,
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
        document_number=number,
    )
    return [*out, *into]
