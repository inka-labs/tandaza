from typing import Any
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import Session, aliased, selectinload

from tandaza.core.crud import (
    DayFilter,
    Limit,
    Offset,
    Search,
    get_or_404,
    paginate,
    paginate_rows,
    search_filter,
)
from tandaza.core.deps import CurrentUser, TenantSession, require
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page
from tandaza.modules.accounts.models import Payment, PaymentAllocation, PaymentStatus
from tandaza.modules.catalog.models import PriceListItem, Product, ProductUnit
from tandaza.modules.catalog.schemas import PriceListRef
from tandaza.modules.customers.models import Customer
from tandaza.modules.inventory import service as inventory
from tandaza.modules.inventory.models import StockEntry, Warehouse
from tandaza.modules.org.service import day_range
from tandaza.modules.sales import schemas as s
from tandaza.modules.sales import service
from tandaza.modules.sales.models import Order, OrderStatus

router = APIRouter(prefix="/orders", tags=["orders"])

VIEW = [require(Permission.ORDERS_VIEW)]
CREATE = [require(Permission.ORDERS_CREATE)]

_ORDER_REFS = (
    selectinload(Order.customer),
    selectinload(Order.warehouse),
    selectinload(Order.rep),
    selectinload(Order.created_by),
    selectinload(Order.confirmed_by),
    selectinload(Order.cancelled_by),
    selectinload(Order.price_list),
)


def _shown(session: Session, order: Order) -> Order:
    """The order with what has been paid on it, ready to send."""
    service.attach_payments(session, [order])
    return order


@router.get("", response_model=s.OrderPage, dependencies=VIEW, operation_id="list_orders")
def list_orders(
    session: TenantSession,
    user: CurrentUser,
    q: Search = None,
    customer_id: UUID | None = None,
    warehouse_id: UUID | None = None,
    rep_id: UUID | None = None,
    status: OrderStatus | None = None,
    date_from: DayFilter = None,
    date_to: DayFilter = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Orders, newest first. Without the view-all permission a user sees only their own.

    `totals` add up the confirmed orders that match the filters, over every page, and are null when
    none does."""
    conditions: list[ColumnElement[bool]] = []
    if not user.can(Permission.ORDERS_VIEW_ALL):
        conditions.append(Order.rep_id == user.id)
    elif rep_id is not None:
        conditions.append(Order.rep_id == rep_id)
    if q:
        # An order is found by its number or by the customer's name or code.
        matching_customers = select(Customer.id).where(search_filter([Customer.name, Customer.code], q))
        conditions.append(search_filter([Order.number], q) | Order.customer_id.in_(matching_customers))
    if customer_id is not None:
        conditions.append(Order.customer_id == customer_id)
    if warehouse_id is not None:
        conditions.append(Order.warehouse_id == warehouse_id)
    if status is not None:
        conditions.append(Order.status == status)
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    if start is not None:
        conditions.append(Order.ordered_at >= start)
    if end is not None:
        conditions.append(Order.ordered_at < end)

    stmt = (
        select(Order)
        .options(*_ORDER_REFS)
        .where(*conditions)
        .order_by(Order.ordered_at.desc(), Order.id.desc())
    )
    page = paginate(session, stmt, limit, offset)
    service.attach_payments(session, page.items)
    return s.OrderPage(
        items=[s.OrderSummary.model_validate(order) for order in page.items],
        total=page.total,
        limit=limit,
        offset=offset,
        totals=_totals(session, conditions),
    )


def _totals(session: Session, conditions: list[ColumnElement[bool]]) -> s.OrderTotals | None:
    """Sums over the confirmed orders matching `conditions`, or None when there are none: two queries,
    however many orders."""
    confirmed = [Order.status == OrderStatus.CONFIRMED, *conditions]
    count, subtotal, tax_total, total = session.execute(
        select(
            func.count(),
            func.coalesce(func.sum(Order.subtotal), 0),
            func.coalesce(func.sum(Order.tax_total), 0),
            func.coalesce(func.sum(Order.total), 0),
        ).where(*confirmed)
    ).one()
    if count == 0:
        return None
    paid = session.scalar(
        select(func.coalesce(func.sum(PaymentAllocation.amount), 0))
        .join(Payment, Payment.id == PaymentAllocation.payment_id)
        .join(Order, Order.id == PaymentAllocation.order_id)
        .where(Payment.status != PaymentStatus.REJECTED, *confirmed)
    )
    return s.OrderTotals(
        orders=count,
        subtotal=subtotal,
        tax_total=tax_total,
        total=total,
        paid=paid or 0,
        outstanding=total - (paid or 0),
    )


@router.post(
    "",
    response_model=s.OrderRead,
    status_code=201,
    responses={200: {"model": s.OrderRead, "description": "This id was already uploaded; the stored order"}},
    dependencies=CREATE,
    operation_id="create_order",
)
def create_order(
    payload: s.OrderCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Create an order. Returns 200 with the stored order if this `id` was already uploaded."""
    order, created = service.create_order(session, user, payload)
    if not created:
        response.status_code = 200
    return _shown(session, order)


# The two routes below are declared before "/{order_id}" on purpose: otherwise "quote" and "sellable"
# would be read as order ids.


@router.post("/quote", response_model=s.OrderQuote, dependencies=CREATE, operation_id="quote_order")
def quote_order(payload: s.OrderDraft, session: TenantSession) -> Any:
    """Price an order without saving it, and say whether the warehouse can cover it.

    Screens use this to show totals while an order is being put together, so the arithmetic lives in
    one place. Creating the order afterwards applies exactly the same prices.
    """
    priced = service.price_order(session, payload)
    needed = priced.base_quantities()
    on_hand = inventory.on_hand(session, priced.warehouse.id, needed.keys())
    names = {line.product_id: line.product_name for line in priced.lines}
    base_units = {
        product_id: unit_name
        for product_id, unit_name in session.execute(
            select(ProductUnit.product_id, ProductUnit.name).where(
                ProductUnit.product_id.in_(needed.keys()), ProductUnit.factor == 1
            )
        )
    }
    stock = [
        s.QuoteStock(
            product_id=product_id,
            product_name=names[product_id],
            base_unit=base_units.get(product_id, "unit"),
            on_hand=on_hand.get(product_id, service.ZERO),
            needed=quantity,
            enough=on_hand.get(product_id, service.ZERO) >= quantity,
        )
        for product_id, quantity in needed.items()
    ]
    return s.OrderQuote(
        price_list=PriceListRef.model_validate(priced.price_list),
        lines=[s.QuoteLine.model_validate(line) for line in priced.lines],
        stock=stock,
        subtotal=priced.subtotal,
        tax_total=priced.tax_total,
        total=priced.total,
        can_confirm=all(item.enough for item in stock),
    )


@router.get(
    "/sellable", response_model=Page[s.SellableItem], dependencies=CREATE, operation_id="list_sellable"
)
def list_sellable(
    session: TenantSession,
    customer_id: UUID,
    warehouse_id: UUID,
    price_list_id: UUID | None = None,
    q: Search = None,
    in_stock_only: bool = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """What can go on an order for this customer from this warehouse: every priced pack of every
    product on sale, with its price and what the warehouse holds."""
    customer = get_or_404(session, Customer, customer_id)
    get_or_404(session, Warehouse, warehouse_id)
    price_list = service.resolve_price_list(session, price_list_id, customer)

    held = (
        select(StockEntry.product_id, func.sum(StockEntry.quantity).label("on_hand"))
        .where(StockEntry.warehouse_id == warehouse_id)
        .group_by(StockEntry.product_id)
        .subquery("held")
    )
    on_hand = func.coalesce(held.c.on_hand, 0)
    base = aliased(ProductUnit)
    stmt = (
        select(
            ProductUnit.id.label("product_unit_id"),
            Product.id.label("product_id"),
            Product.sku,
            Product.name.label("product_name"),
            ProductUnit.name.label("unit_name"),
            ProductUnit.factor,
            PriceListItem.price,
            Product.tax_rate,
            func.coalesce(base.name, "unit").label("base_unit"),
            on_hand.label("on_hand"),
            func.floor(func.greatest(on_hand, 0) / ProductUnit.factor).label("packs_available"),
        )
        .join(ProductUnit, ProductUnit.id == PriceListItem.product_unit_id)
        .join(Product, Product.id == ProductUnit.product_id)
        .outerjoin(held, held.c.product_id == Product.id)
        .outerjoin(base, (base.product_id == Product.id) & (base.factor == 1))
        .where(PriceListItem.price_list_id == price_list.id, Product.is_active)
        .order_by(Product.name, ProductUnit.factor, ProductUnit.id)
    )
    if q:
        stmt = stmt.where(search_filter([Product.name, Product.sku], q))
    if in_stock_only:
        stmt = stmt.where(on_hand >= ProductUnit.factor)
    return paginate_rows(session, stmt, s.SellableItem, limit, offset)


@router.get("/{order_id}", response_model=s.OrderRead, dependencies=VIEW, operation_id="read_order")
def read_order(order_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    return _shown(session, service.get_order_for(session, user, order_id))


@router.post(
    "/{order_id}/confirm", response_model=s.OrderRead, dependencies=CREATE, operation_id="confirm_order"
)
def confirm_order(order_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    """Take the stock from the order's warehouse and invoice the customer."""
    order = service.confirm_order(session, user, service.get_order_for(session, user, order_id))
    return _shown(session, order)


@router.post(
    "/{order_id}/cancel", response_model=s.OrderRead, dependencies=CREATE, operation_id="cancel_order"
)
def cancel_order(order_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    """Cancel a draft order."""
    order = service.cancel_order(session, user, service.get_order_for(session, user, order_id))
    return _shown(session, order)
