from datetime import date
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import select

from tandaza.core.crud import Limit, Offset, Search, paginate, search_filter
from tandaza.core.deps import CurrentUser, TenantSession, require
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page
from tandaza.modules.org.service import day_range
from tandaza.modules.sales import schemas as s
from tandaza.modules.sales import service
from tandaza.modules.sales.models import Order, OrderStatus

router = APIRouter(prefix="/orders", tags=["orders"])

VIEW = [require(Permission.ORDERS_VIEW)]
CREATE = [require(Permission.ORDERS_CREATE)]


@router.get("", response_model=Page[s.OrderSummary], dependencies=VIEW, operation_id="list_orders")
def list_orders(
    session: TenantSession,
    user: CurrentUser,
    q: Search = None,
    customer_id: UUID | None = None,
    rep_id: UUID | None = None,
    status: OrderStatus | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Orders, newest first. Without the view-all permission a user sees only their own."""
    stmt = select(Order).order_by(Order.ordered_at.desc(), Order.id.desc())
    if not user.can(Permission.ORDERS_VIEW_ALL):
        stmt = stmt.where(Order.rep_id == user.id)
    elif rep_id is not None:
        stmt = stmt.where(Order.rep_id == rep_id)
    if q:
        stmt = stmt.where(search_filter([Order.number], q))
    if customer_id is not None:
        stmt = stmt.where(Order.customer_id == customer_id)
    if status is not None:
        stmt = stmt.where(Order.status == status)
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    if start is not None:
        stmt = stmt.where(Order.ordered_at >= start)
    if end is not None:
        stmt = stmt.where(Order.ordered_at < end)
    return paginate(session, stmt, limit, offset)


@router.post(
    "", response_model=s.OrderRead, status_code=201, dependencies=CREATE, operation_id="create_order"
)
def create_order(
    payload: s.OrderCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Create an order. Returns 200 with the stored order if this `id` was already uploaded."""
    order, created = service.create_order(session, user, payload)
    if not created:
        response.status_code = 200
    return order


@router.get("/{order_id}", response_model=s.OrderRead, dependencies=VIEW, operation_id="read_order")
def read_order(order_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    return service.get_order_for(session, user, order_id)


@router.post(
    "/{order_id}/confirm", response_model=s.OrderRead, dependencies=CREATE, operation_id="confirm_order"
)
def confirm_order(order_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    """Take the stock from the order's warehouse and invoice the customer."""
    return service.confirm_order(session, user, service.get_order_for(session, user, order_id))


@router.post(
    "/{order_id}/cancel", response_model=s.OrderRead, dependencies=CREATE, operation_id="cancel_order"
)
def cancel_order(order_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    """Cancel a draft order."""
    return service.cancel_order(session, service.get_order_for(session, user, order_id))
