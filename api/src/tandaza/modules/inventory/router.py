import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query, Response
from sqlalchemy import Subquery, case, false, func, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, selectinload

from tandaza.core.crud import (
    Day,
    DayFilter,
    Limit,
    Offset,
    Search,
    crud_routes,
    paginate,
    paginate_rows,
    search_filter,
)
from tandaza.core.db import lock_on
from tandaza.core.deps import CurrentUser, TenantSession, require
from tandaza.core.errors import UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.core.schemas import MAX_QUANTITY, Page
from tandaza.modules.catalog.models import Product, ProductUnit
from tandaza.modules.inventory import schemas as s
from tandaza.modules.inventory import service
from tandaza.modules.inventory.models import StockEntry, StockEntryType, Warehouse, WarehouseKind
from tandaza.modules.org.service import day_range
from tandaza.modules.sales.models import Order

router = APIRouter(prefix="/inventory", tags=["inventory"])

THOUSANDTH = Decimal("0.001")

VIEW = [require(Permission.INVENTORY_VIEW)]
MANAGE = [require(Permission.INVENTORY_MANAGE)]

crud_routes(
    router,
    "/warehouses",
    name="warehouses",
    singular="warehouse",
    model=Warehouse,
    read=s.WarehouseRead,
    create=s.WarehouseCreate,
    update=s.WarehouseUpdate,
    view=Permission.INVENTORY_VIEW,
    manage=Permission.INVENTORY_MANAGE,
    search=[Warehouse.name, Warehouse.code],
    order_by=Warehouse.name,
    filters=[Warehouse.kind, Warehouse.assigned_user_id, Warehouse.is_active],
    load=[selectinload(Warehouse.assigned_user)],
)

_ENTRY_REFS = (
    selectinload(StockEntry.warehouse),
    selectinload(StockEntry.product),
    selectinload(StockEntry.created_by),
)


def _base_units() -> Subquery:
    """Each product's base unit name (the unit with factor 1)."""
    return (
        select(ProductUnit.product_id, ProductUnit.name.label("base_unit"))
        .where(ProductUnit.factor == 1)
        .subquery("base_units")
    )


def _largest_packs() -> Subquery:
    """Each product's largest pack, for showing a quantity as cartons plus loose units."""
    return (
        select(
            ProductUnit.product_id,
            ProductUnit.name.label("pack_unit"),
            ProductUnit.factor.label("pack_factor"),
        )
        .where(ProductUnit.factor > 1)
        .ext(distinct_on(ProductUnit.product_id))
        .order_by(ProductUnit.product_id, ProductUnit.factor.desc())
        .subquery("largest_packs")
    )


def _in_base_units(
    session: Session,
    product_id: UUID,
    product_unit_id: UUID | None,
    quantity: Decimal,
    line: int | None = None,
) -> Decimal:
    """A quantity counted in one of the product's packs, as base units. `line` is the line's position
    when the quantity comes from a list, so a refusal can name the right row."""
    prefix = "" if line is None else f"lines.{line}."
    if product_unit_id is not None:
        unit = session.get(ProductUnit, product_unit_id)
        if unit is None or unit.product_id != product_id:
            raise UnprocessableError(
                "That pack does not belong to this product.",
                code="unknown_reference",
                field=f"{prefix}product_unit_id",
            )
        quantity = quantity * unit.factor
    if abs(quantity) > MAX_QUANTITY or quantity != quantity.quantize(THOUSANDTH):
        raise UnprocessableError(
            "That quantity is too large, or has more decimal places than the product can be counted in.",
            code="invalid_quantity",
            field=f"{prefix}quantity",
        )
    return quantity


def _existing_entries(session: Session, reference_type: str, reference_id: UUID) -> list[StockEntry]:
    return list(
        session.scalars(
            select(StockEntry)
            .where(StockEntry.reference_type == reference_type, StockEntry.reference_id == reference_id)
            .order_by(StockEntry.id)
        )
    )


def _entry_reads(session: Session, entries: Sequence[StockEntry]) -> list[s.StockEntryRead]:
    """Entries with their base unit and, for a sale, the order's number: two grouped queries however
    many entries there are."""
    if not entries:
        return []
    base_units = {
        product_id: name
        for product_id, name in session.execute(
            select(ProductUnit.product_id, ProductUnit.name).where(
                ProductUnit.factor == 1, ProductUnit.product_id.in_({e.product_id for e in entries})
            )
        ).all()
    }
    order_ids = {e.reference_id for e in entries if e.reference_type == "order"}
    numbers = {
        order_id: number
        for order_id, number in session.execute(
            select(Order.id, Order.number).where(Order.id.in_(order_ids))
        ).all()
    }
    own = s.StockEntryRead.model_fields.keys() - {"base_unit", "reference_number"}
    return [
        s.StockEntryRead.model_validate(
            {
                **{name: getattr(entry, name) for name in own},
                "base_unit": base_units.get(entry.product_id, "unit"),
                "reference_number": numbers.get(entry.reference_id)
                if entry.reference_type == "order"
                else None,
            }
        )
        for entry in entries
    ]


@router.post(
    "/entries",
    response_model=s.StockEntryRead,
    status_code=201,
    responses={
        200: {"model": s.StockEntryRead, "description": "This id was already recorded; the stored entry"}
    },
    dependencies=MANAGE,
    operation_id="create_stock_entry",
)
def create_stock_entry(
    payload: s.StockEntryCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Record an opening count, goods received or a correction. Repeating an `id` changes nothing."""
    if payload.id is not None:
        lock_on(session, f"stock:{payload.id}")  # a retry that overlaps the first request waits for it
        if existing := _existing_entries(session, "manual", payload.id):
            response.status_code = 200
            return _entry_reads(session, existing)[0]

    warehouse = session.get(Warehouse, payload.warehouse_id)
    if warehouse is None:
        raise UnprocessableError(
            "That warehouse does not exist.", code="unknown_reference", field="warehouse_id"
        )
    if payload.entry_type == StockEntryType.RECEIPT:
        service.ensure_accepts_stock(warehouse, "warehouse_id")
    if session.get(Product, payload.product_id) is None:
        raise UnprocessableError("That product does not exist.", code="unknown_reference", field="product_id")
    quantity = _in_base_units(session, payload.product_id, payload.product_unit_id, payload.quantity)

    if quantity < 0:
        service.ensure_available(
            session, payload.warehouse_id, {payload.product_id: -quantity}, as_of=payload.occurred_at
        )
    entries = service.post_entries(
        session,
        warehouse_id=payload.warehouse_id,
        quantities={payload.product_id: quantity},
        entry_type=payload.entry_type,
        user_id=user.id,
        reference_type="manual",
        reference_id=payload.id or uuid.uuid7(),
        note=payload.note,
        occurred_at=payload.occurred_at,
    )
    return _entry_reads(session, entries)[0]


@router.post(
    "/receipts",
    response_model=list[s.StockEntryRead],
    status_code=201,
    responses={
        200: {
            "model": list[s.StockEntryRead],
            "description": "This id was already recorded; the stored entries",
        }
    },
    dependencies=MANAGE,
    operation_id="receive_stock",
)
def receive_stock(
    payload: s.StockReceipt, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Record a delivery of several products as one document. Sending the same `id` again changes nothing."""
    if payload.id is not None:
        lock_on(session, f"stock:{payload.id}")
        if existing := _existing_entries(session, "manual", payload.id):
            response.status_code = 200
            return _entry_reads(session, existing)

    warehouse = session.get(Warehouse, payload.warehouse_id)
    if warehouse is None:
        raise UnprocessableError(
            "That warehouse does not exist.", code="unknown_reference", field="warehouse_id"
        )
    service.ensure_accepts_stock(warehouse, "warehouse_id")
    quantities: dict[UUID, Decimal] = {}
    for index, line in enumerate(payload.lines):
        if session.get(Product, line.product_id) is None:
            raise UnprocessableError(
                "That product does not exist.", code="unknown_reference", field=f"lines.{index}.product_id"
            )
        quantities[line.product_id] = _in_base_units(
            session, line.product_id, line.product_unit_id, line.quantity, index
        )
    entries = service.post_entries(
        session,
        warehouse_id=payload.warehouse_id,
        quantities=quantities,
        entry_type=StockEntryType.RECEIPT,
        user_id=user.id,
        reference_type="manual",
        reference_id=payload.id or uuid.uuid7(),
        note=payload.note,
        occurred_at=payload.occurred_at,
    )
    return _entry_reads(session, entries)


def _transfer_read(session: Session, transfer_id: UUID, entries: Sequence[StockEntry]) -> s.TransferRead:
    # Every entry of a transfer carries its number; one from before numbers existed has an empty one.
    return s.TransferRead(
        id=transfer_id, number=entries[0].document_number or "", entries=_entry_reads(session, entries)
    )


@router.post(
    "/transfers",
    response_model=s.TransferRead,
    status_code=201,
    responses={
        200: {"model": s.TransferRead, "description": "This id was already recorded; the stored transfer"}
    },
    dependencies=MANAGE,
    operation_id="create_transfer",
)
def create_transfer(
    payload: s.TransferCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Move stock from one warehouse to another in one step. Sending the same `id` again changes nothing."""
    if payload.id is not None:
        lock_on(session, f"stock:{payload.id}")
        if existing := _existing_entries(session, "transfer", payload.id):
            response.status_code = 200
            return _transfer_read(session, payload.id, existing)

    for field in ("from_warehouse_id", "to_warehouse_id"):
        if session.get(Warehouse, getattr(payload, field)) is None:
            raise UnprocessableError("That warehouse does not exist.", code="unknown_reference", field=field)
    destination = session.get(Warehouse, payload.to_warehouse_id)
    assert destination is not None  # noqa: S101  (checked just above)
    service.ensure_accepts_stock(destination, "to_warehouse_id")
    quantities: dict[UUID, Decimal] = {}
    for index, line in enumerate(payload.lines):
        if session.get(Product, line.product_id) is None:
            raise UnprocessableError(
                "That product does not exist.", code="unknown_reference", field=f"lines.{index}.product_id"
            )
        quantities[line.product_id] = _in_base_units(
            session, line.product_id, line.product_unit_id, line.quantity, index
        )

    transfer_id = payload.id or uuid.uuid7()
    entries = service.transfer(
        session,
        from_warehouse_id=payload.from_warehouse_id,
        to_warehouse_id=payload.to_warehouse_id,
        quantities=quantities,
        user_id=user.id,
        transfer_id=transfer_id,
        note=payload.note,
    )
    return _transfer_read(session, transfer_id, entries)


@router.get(
    "/entries", response_model=Page[s.StockEntryRead], dependencies=VIEW, operation_id="list_stock_entries"
)
def list_stock_entries(
    session: TenantSession,
    user: CurrentUser,
    warehouse_id: UUID | None = None,
    product_id: UUID | None = None,
    entry_type: StockEntryType | None = None,
    reference_id: UUID | None = None,
    date_from: DayFilter = None,
    date_to: DayFilter = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """The stock statement: every movement, newest first."""
    stmt = (
        select(StockEntry).options(*_ENTRY_REFS).order_by(StockEntry.occurred_at.desc(), StockEntry.id.desc())
    )
    if warehouse_id is not None:
        stmt = stmt.where(StockEntry.warehouse_id == warehouse_id)
    if product_id is not None:
        stmt = stmt.where(StockEntry.product_id == product_id)
    if entry_type is not None:
        stmt = stmt.where(StockEntry.entry_type == entry_type)
    if reference_id is not None:
        stmt = stmt.where(StockEntry.reference_id == reference_id)
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    if start is not None:
        stmt = stmt.where(StockEntry.occurred_at >= start)
    if end is not None:
        stmt = stmt.where(StockEntry.occurred_at < end)
    page = paginate(session, stmt, limit, offset)
    return Page(items=_entry_reads(session, page.items), total=page.total, limit=limit, offset=offset)


@router.get(
    "/balances",
    response_model=Page[s.StockBalanceRead],
    dependencies=VIEW,
    operation_id="list_stock_balances",
)
def list_stock_balances(
    session: TenantSession,
    warehouse_id: UUID | None = None,
    product_id: UUID | None = None,
    q: Search = None,
    include_zero: bool = False,
    low_only: Annotated[
        bool,
        Query(
            description="Only stock that is running low (see `low`). Sold-out rows count, so "
            "`include_zero` makes no difference."
        ),
    ] = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Stock on hand per warehouse and product, in base units."""
    quantity = func.sum(StockEntry.quantity)
    base, pack = _base_units(), _largest_packs()
    week_outflow = service.outflow_since(datetime.now(UTC) - service.LOW_WINDOW)
    low = case(
        (~Warehouse.is_active, false()),
        (
            Warehouse.kind == WarehouseKind.VAN,
            (quantity > 0) & service.van_is_low(quantity, func.coalesce(pack.c.pack_factor, 1)),
        ),
        else_=service.warehouse_is_low(quantity, week_outflow),
    )
    stmt = (
        select(
            Warehouse.id.label("warehouse_id"),
            Warehouse.name.label("warehouse_name"),
            Product.id.label("product_id"),
            Product.sku,
            Product.name.label("product_name"),
            quantity.label("quantity"),
            func.coalesce(base.c.base_unit, "unit").label("base_unit"),
            pack.c.pack_unit,
            pack.c.pack_factor,
            # So a screen can say "107 cartons and 10 packets" without doing the division itself.
            func.floor(func.greatest(quantity, 0) / pack.c.pack_factor).label("whole_packs"),
            func.mod(func.greatest(quantity, 0), pack.c.pack_factor).label("loose"),
            low.label("low"),
        )
        .join(Warehouse, Warehouse.id == StockEntry.warehouse_id)
        .join(Product, Product.id == StockEntry.product_id)
        .outerjoin(base, base.c.product_id == Product.id)
        .outerjoin(pack, pack.c.product_id == Product.id)
        .group_by(Warehouse.id, Product.id, base.c.base_unit, pack.c.pack_unit, pack.c.pack_factor)
        .order_by(Warehouse.name, Product.name, Product.id)
    )
    if warehouse_id is not None:
        stmt = stmt.where(StockEntry.warehouse_id == warehouse_id)
    if product_id is not None:
        stmt = stmt.where(StockEntry.product_id == product_id)
    if q:
        stmt = stmt.where(search_filter([Product.name, Product.sku], q))
    if low_only:
        stmt = stmt.having(low)
    elif not include_zero:
        stmt = stmt.having(quantity != 0)
    return paginate_rows(session, stmt, s.StockBalanceRead, limit, offset)


@router.get(
    "/movement",
    response_model=Page[s.StockMovementRead],
    dependencies=VIEW,
    operation_id="list_stock_movement",
)
def list_stock_movement(
    session: TenantSession,
    user: CurrentUser,
    date_from: Day,
    date_to: Day,
    warehouse_id: UUID | None = None,
    product_id: UUID | None = None,
    q: Search = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Opening stock, what came in, what went out and closing stock for a period."""
    if date_to < date_from:
        raise UnprocessableError(
            "The period's last day is before its first day.", code="period_backwards", field="date_to"
        )
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    assert start is not None and end is not None  # noqa: S101  (both dates are required parameters)
    before = StockEntry.occurred_at < start
    during = (StockEntry.occurred_at >= start) & (StockEntry.occurred_at < end)
    qty = StockEntry.quantity
    base = _base_units()
    opening = func.coalesce(func.sum(case((before, qty), else_=0)), 0)
    received = func.coalesce(func.sum(case((during & (qty > 0), qty), else_=0)), 0)
    issued = func.coalesce(func.sum(case((during & (qty < 0), -qty), else_=0)), 0)
    stmt = (
        select(
            Warehouse.id.label("warehouse_id"),
            Warehouse.name.label("warehouse_name"),
            Product.id.label("product_id"),
            Product.sku,
            Product.name.label("product_name"),
            func.coalesce(base.c.base_unit, "unit").label("base_unit"),
            opening.label("opening"),
            received.label("received"),
            issued.label("issued"),
            (opening + received - issued).label("closing"),
        )
        .join(Warehouse, Warehouse.id == StockEntry.warehouse_id)
        .join(Product, Product.id == StockEntry.product_id)
        .outerjoin(base, base.c.product_id == Product.id)
        .where(StockEntry.occurred_at < end)
        .group_by(Warehouse.id, Product.id, base.c.base_unit)
        .order_by(Warehouse.name, Product.name, Product.id)
    )
    if warehouse_id is not None:
        stmt = stmt.where(StockEntry.warehouse_id == warehouse_id)
    if product_id is not None:
        stmt = stmt.where(StockEntry.product_id == product_id)
    if q:
        stmt = stmt.where(search_filter([Product.name, Product.sku], q))
    return paginate_rows(session, stmt, s.StockMovementRead, limit, offset)
