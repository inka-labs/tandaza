import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import Subquery, case, func, select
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
from tandaza.modules.inventory.models import StockEntry, StockEntryType, Warehouse
from tandaza.modules.org.service import day_range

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
            "That quantity cannot be recorded: it is too large or too fine once counted in base units.",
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
            return existing[0]

    if session.get(Warehouse, payload.warehouse_id) is None:
        raise UnprocessableError(
            "That warehouse does not exist.", code="unknown_reference", field="warehouse_id"
        )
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
    return entries[0]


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
            return s.TransferRead(
                id=payload.id, entries=[s.StockEntryRead.model_validate(e) for e in existing]
            )

    for field in ("from_warehouse_id", "to_warehouse_id"):
        if session.get(Warehouse, getattr(payload, field)) is None:
            raise UnprocessableError("That warehouse does not exist.", code="unknown_reference", field=field)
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
    return s.TransferRead(id=transfer_id, entries=[s.StockEntryRead.model_validate(e) for e in entries])


@router.get(
    "/entries", response_model=Page[s.StockEntryRead], dependencies=VIEW, operation_id="list_stock_entries"
)
def list_stock_entries(
    session: TenantSession,
    user: CurrentUser,
    warehouse_id: UUID | None = None,
    product_id: UUID | None = None,
    entry_type: StockEntryType | None = None,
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
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    if start is not None:
        stmt = stmt.where(StockEntry.occurred_at >= start)
    if end is not None:
        stmt = stmt.where(StockEntry.occurred_at < end)
    return paginate(session, stmt, limit, offset)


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
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Stock on hand per warehouse and product, in base units."""
    quantity = func.sum(StockEntry.quantity)
    base, pack = _base_units(), _largest_packs()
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
    if not include_zero:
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
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Opening stock, what came in, what went out and closing stock for a period."""
    if date_to < date_from:
        raise UnprocessableError("date_to must not be before date_from.")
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
    return paginate_rows(session, stmt, s.StockMovementRead, limit, offset)
