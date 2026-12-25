from collections import defaultdict
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from tandaza.core.crud import get_or_404
from tandaza.core.errors import ConflictError, NotFoundError, UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.modules.accounts import service as accounts
from tandaza.modules.accounts.models import AccountEntryType
from tandaza.modules.catalog.models import PriceList, PriceListItem, Product, ProductUnit
from tandaza.modules.customers.models import Customer
from tandaza.modules.inventory import service as inventory
from tandaza.modules.inventory.models import StockEntryType, Warehouse
from tandaza.modules.org.models import User
from tandaza.modules.org.service import next_number
from tandaza.modules.sales.models import Order, OrderLine, OrderStatus
from tandaza.modules.sales.schemas import OrderCreate

CENT = Decimal("0.01")
THOUSANDTH = Decimal("0.001")


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def _resolve_price_list(session: Session, payload: OrderCreate, customer: Customer) -> PriceList:
    price_list_id = payload.price_list_id or customer.price_list_id
    if price_list_id is not None:
        price_list = session.get(PriceList, price_list_id)
        if price_list is None:
            raise UnprocessableError("price_list_id: no such PriceList.", code="unknown_reference")
    else:
        price_list = session.scalar(select(PriceList).where(PriceList.is_default))
        if price_list is None:
            raise UnprocessableError(
                "No price list given and the company has no default price list.", code="no_price_list"
            )
    if not price_list.is_active:
        raise UnprocessableError(f"The price list '{price_list.name}' is switched off.")
    return price_list


def _build_lines(session: Session, payload: OrderCreate, price_list: PriceList) -> list[OrderLine]:
    unit_ids = [line.product_unit_id for line in payload.lines]
    units = {u.id: u for u in session.scalars(select(ProductUnit).where(ProductUnit.id.in_(unit_ids)))}
    products = {
        p.id: p
        for p in session.scalars(
            select(Product).where(Product.id.in_({u.product_id for u in units.values()}))
        )
    }
    price_rows = session.execute(
        select(PriceListItem.product_unit_id, PriceListItem.price).where(
            PriceListItem.price_list_id == price_list.id, PriceListItem.product_unit_id.in_(unit_ids)
        )
    ).all()
    prices = {unit_id: price for unit_id, price in price_rows}

    lines = []
    for item in payload.lines:
        unit = units.get(item.product_unit_id)
        if unit is None:
            raise UnprocessableError("product_unit_id: no such ProductUnit.", code="unknown_reference")
        product = products[unit.product_id]
        if not product.is_active:
            raise UnprocessableError(f"{product.name} is no longer sold.", code="inactive_product")
        price = prices.get(unit.id)
        if price is None:
            raise UnprocessableError(
                f"{product.name} ({unit.name}) has no price on the price list '{price_list.name}'.",
                code="no_price",
            )
        subtotal = money(item.quantity * price)
        tax = money(subtotal * product.tax_rate / 100)
        lines.append(
            OrderLine(
                product_id=product.id,
                product_unit_id=unit.id,
                product_name=product.name,
                unit_name=unit.name,
                quantity=item.quantity,
                base_quantity=(item.quantity * unit.factor).quantize(THOUSANDTH, rounding=ROUND_HALF_UP),
                unit_price=price,
                tax_rate=product.tax_rate,
                subtotal=subtotal,
                tax=tax,
                total=subtotal + tax,
            )
        )
    return lines


def create_order(session: Session, user: User, payload: OrderCreate) -> tuple[Order, bool]:
    """Create the order, or return the one already stored under the same id.

    Returns the order and whether this call created it.
    """
    if payload.id is not None and (existing := session.get(Order, payload.id)) is not None:
        if existing.rep_id != user.id:
            raise ConflictError("That id belongs to another order.")
        return existing, False

    customer = get_or_404(session, Customer, payload.customer_id)
    if not customer.is_active:
        raise UnprocessableError(f"{customer.name} is switched off and cannot be sold to.")
    warehouse = get_or_404(session, Warehouse, payload.warehouse_id)
    if not warehouse.is_active:
        raise UnprocessableError(f"{warehouse.name} is switched off.")
    price_list = _resolve_price_list(session, payload, customer)
    lines = _build_lines(session, payload, price_list)

    order = Order(
        number=next_number(session, "order", "SO"),
        customer_id=customer.id,
        warehouse_id=warehouse.id,
        rep_id=user.id,
        price_list_id=price_list.id,
        subtotal=sum((line.subtotal for line in lines), Decimal("0")),
        tax_total=sum((line.tax for line in lines), Decimal("0")),
        total=sum((line.total for line in lines), Decimal("0")),
        note=payload.note,
        lines=lines,
    )
    if payload.id is not None:
        order.id = payload.id
    if payload.ordered_at is not None:
        order.ordered_at = payload.ordered_at
    session.add(order)
    session.flush()
    session.refresh(order)

    if payload.confirm:
        confirm_order(session, user, order)
    return order, True


def get_order_for(session: Session, user: User, order_id: UUID) -> Order:
    """The order, if the user may see it: their own, or any with the view-all permission."""
    order = session.get(Order, order_id)
    if order is None or (order.rep_id != user.id and not user.can(Permission.ORDERS_VIEW_ALL)):
        raise NotFoundError("Order not found.")
    return order


def confirm_order(session: Session, user: User, order: Order) -> Order:
    """Take the stock and invoice the customer. Confirming a confirmed order does nothing."""
    # Lock the order first, so two confirm requests for the same order cannot both post.
    session.refresh(order, with_for_update=True)
    if order.status == OrderStatus.CONFIRMED:
        return order
    if order.status != OrderStatus.DRAFT:
        raise UnprocessableError(f"Order {order.number} is {order.status.value} and cannot be confirmed.")

    quantities: dict[UUID, Decimal] = defaultdict(Decimal)
    for line in order.lines:
        quantities[line.product_id] += line.base_quantity

    inventory.ensure_available(session, order.warehouse_id, quantities)
    inventory.post_entries(
        session,
        warehouse_id=order.warehouse_id,
        quantities={product_id: -quantity for product_id, quantity in quantities.items()},
        entry_type=StockEntryType.SALE,
        user_id=user.id,
        reference_type="order",
        reference_id=order.id,
        occurred_at=order.ordered_at,
    )
    accounts.post_entry(
        session,
        customer_id=order.customer_id,
        amount=order.total,
        entry_type=AccountEntryType.INVOICE,
        user_id=user.id,
        reference_type="order",
        reference_id=order.id,
        occurred_at=order.ordered_at,
    )
    order.status = OrderStatus.CONFIRMED
    order.confirmed_at = datetime.now(UTC)
    session.flush()
    return order


def cancel_order(session: Session, order: Order) -> Order:
    """Cancel a draft. A confirmed order has moved stock and money, so it needs a credit note instead."""
    session.refresh(order, with_for_update=True)
    if order.status == OrderStatus.CANCELLED:
        return order
    if order.status != OrderStatus.DRAFT:
        raise UnprocessableError(
            f"Order {order.number} is confirmed. Reversing it needs a credit note, which is not built yet."
        )
    order.status = OrderStatus.CANCELLED
    session.flush()
    return order
