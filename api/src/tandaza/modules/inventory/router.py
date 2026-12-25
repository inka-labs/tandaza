import uuid
from datetime import date
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from tandaza.core.crud import (
    Limit,
    Offset,
    Search,
    crud_routes,
    get_or_404,
    paginate,
    paginate_rows,
    search_filter,
)
from tandaza.core.deps import CurrentUser, TenantSession, require
from tandaza.core.errors import UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page
from tandaza.modules.catalog.models import Product, ProductUnit
from tandaza.modules.inventory import schemas as s
from tandaza.modules.inventory import service
from tandaza.modules.inventory.models import StockEntry, StockEntryType, Warehouse
from tandaza.modules.org.service import day_range

router = APIRouter(prefix="/inventory", tags=["inventory"])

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
)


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
    dependencies=MANAGE,
    operation_id="create_stock_entry",
)
def create_stock_entry(
    payload: s.StockEntryCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Record an opening count, goods received or a correction. Repeating an `id` changes nothing."""
    if payload.id is not None and (existing := _existing_entries(session, "manual", payload.id)):
        response.status_code = 200
        return existing[0]

    get_or_404(session, Warehouse, payload.warehouse_id)
    get_or_404(session, Product, payload.product_id)
    quantity = payload.quantity
    if payload.product_unit_id is not None:
        unit = get_or_404(session, ProductUnit, payload.product_unit_id)
        if unit.product_id != payload.product_id:
            raise UnprocessableError("product_unit_id: that pack belongs to a different product.")
        quantity = quantity * unit.factor

    if quantity < 0:
        service.ensure_available(session, payload.warehouse_id, {payload.product_id: -quantity})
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
    dependencies=MANAGE,
    operation_id="create_transfer",
)
def create_transfer(
    payload: s.TransferCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Move stock from one warehouse to another in one step. Sending the same `id` again changes nothing."""
    if payload.id is not None and (existing := _existing_entries(session, "transfer", payload.id)):
        response.status_code = 200
        return s.TransferRead(id=payload.id, entries=[s.StockEntryRead.model_validate(e) for e in existing])

    get_or_404(session, Warehouse, payload.to_warehouse_id)
    quantities = {line.product_id: line.quantity for line in payload.lines}
    for product_id in quantities:
        get_or_404(session, Product, product_id)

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
    date_from: date | None = None,
    date_to: date | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """The stock statement: every movement, newest first."""
    stmt = select(StockEntry).order_by(StockEntry.occurred_at.desc(), StockEntry.id.desc())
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
    stmt = (
        select(
            Warehouse.id.label("warehouse_id"),
            Warehouse.name.label("warehouse_name"),
            Product.id.label("product_id"),
            Product.sku,
            Product.name.label("product_name"),
            quantity.label("quantity"),
        )
        .join(Warehouse, Warehouse.id == StockEntry.warehouse_id)
        .join(Product, Product.id == StockEntry.product_id)
        .group_by(Warehouse.id, Product.id)
        .order_by(Warehouse.name, Product.name)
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
    date_from: date,
    date_to: date,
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
            opening.label("opening"),
            received.label("received"),
            issued.label("issued"),
            (opening + received - issued).label("closing"),
        )
        .join(Warehouse, Warehouse.id == StockEntry.warehouse_id)
        .join(Product, Product.id == StockEntry.product_id)
        .where(StockEntry.occurred_at < end)
        .group_by(Warehouse.id, Product.id)
        .order_by(Warehouse.name, Product.name)
    )
    if warehouse_id is not None:
        stmt = stmt.where(StockEntry.warehouse_id == warehouse_id)
    return paginate_rows(session, stmt, s.StockMovementRead, limit, offset)
