from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from tandaza.core.db import lock_on
from tandaza.core.errors import ConflictError, ForbiddenError, NotFoundError, UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.core.schemas import MAX_MONEY, MAX_QUANTITY
from tandaza.modules.accounts import service as accounts
from tandaza.modules.accounts.models import AccountEntryType
from tandaza.modules.catalog.models import PriceList, PriceListItem, Product, ProductUnit
from tandaza.modules.customers.models import Customer
from tandaza.modules.inventory import service as inventory
from tandaza.modules.inventory.models import StockEntryType, Warehouse
from tandaza.modules.org.models import User
from tandaza.modules.org.service import next_number
from tandaza.modules.sales.models import Order, OrderLine, OrderStatus
from tandaza.modules.sales.schemas import OrderCreate, OrderDraft

CENT = Decimal("0.01")
THOUSANDTH = Decimal("0.001")
ZERO = Decimal("0")


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Priced:
    """An order draft with the server's prices applied. Nothing in it is saved yet."""

    customer: Customer
    warehouse: Warehouse
    price_list: PriceList
    lines: list[OrderLine]

    @property
    def subtotal(self) -> Decimal:
        return sum((line.subtotal for line in self.lines), ZERO)

    @property
    def tax_total(self) -> Decimal:
        return sum((line.tax for line in self.lines), ZERO)

    @property
    def total(self) -> Decimal:
        return sum((line.total for line in self.lines), ZERO)

    def base_quantities(self) -> dict[UUID, Decimal]:
        """What would leave stock, per product, in base units."""
        return base_quantities(self.lines)


def base_quantities(lines: list[OrderLine]) -> dict[UUID, Decimal]:
    quantities: dict[UUID, Decimal] = defaultdict(Decimal)
    for line in lines:
        quantities[line.product_id] += line.base_quantity
    return dict(quantities)


def resolve_price_list(session: Session, price_list_id: UUID | None, customer: Customer) -> PriceList:
    """The price list an order for this customer uses: the one asked for, else the customer's own,
    else the company's default."""
    chosen_id = price_list_id or customer.price_list_id
    if chosen_id is not None:
        price_list = session.get(PriceList, chosen_id)
        if price_list is None:
            raise UnprocessableError(
                "That price list does not exist.", code="unknown_reference", field="price_list_id"
            )
    else:
        price_list = session.scalar(select(PriceList).where(PriceList.is_default))
        if price_list is None:
            raise UnprocessableError(
                "No price list was given and the company has no default price list.", code="no_price_list"
            )
    if not price_list.is_active:
        raise UnprocessableError(
            f"The price list '{price_list.name}' is switched off.", code="inactive_price_list"
        )
    return price_list


def _price_lines(session: Session, draft: OrderDraft, price_list: PriceList) -> list[OrderLine]:
    unit_ids = [line.product_unit_id for line in draft.lines]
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
    for index, item in enumerate(draft.lines):
        # Each problem names its line, so a form can show the message on the right row.
        field = f"lines.{index}.product_unit_id"
        unit = units.get(item.product_unit_id)
        if unit is None:
            raise UnprocessableError(
                "That product pack does not exist.", code="unknown_reference", field=field
            )
        product = products[unit.product_id]
        if not product.is_active:
            raise UnprocessableError(
                f"{product.name} is no longer sold.", code="inactive_product", field=field
            )
        price = prices.get(unit.id)
        if price is None:
            raise UnprocessableError(
                f"{product.name} ({unit.name}) has no price on the price list '{price_list.name}'.",
                code="no_price",
                field=field,
            )
        # What leaves stock is counted in base units. A quantity that does not come to a whole number of
        # thousandths there, or comes to nothing, cannot be taken off a shelf.
        base_quantity = item.quantity * unit.factor
        if base_quantity != base_quantity.quantize(THOUSANDTH) or base_quantity <= 0:
            raise UnprocessableError(
                f"{product.name} cannot be sold in that quantity of {unit.name}.",
                code="invalid_quantity",
                field=f"lines.{index}.quantity",
            )
        subtotal = money(item.quantity * price)
        tax = money(subtotal * product.tax_rate / 100)
        if subtotal + tax > MAX_MONEY or base_quantity > MAX_QUANTITY:
            raise UnprocessableError(
                "This line comes to more than can be recorded.",
                code="too_large",
                field=f"lines.{index}.quantity",
            )
        lines.append(
            OrderLine(
                product_id=product.id,
                product_unit_id=unit.id,
                product_name=product.name,
                unit_name=unit.name,
                quantity=item.quantity,
                base_quantity=base_quantity,
                unit_price=price,
                tax_rate=product.tax_rate,
                subtotal=subtotal,
                tax=tax,
                total=subtotal + tax,
            )
        )
    return lines


def price_order(session: Session, draft: OrderDraft) -> Priced:
    """Check the draft and apply prices and tax. Used both to preview an order and to create one, so
    the preview and the saved order can never differ."""
    customer = session.get(Customer, draft.customer_id)
    if customer is None:
        raise UnprocessableError(
            "That customer does not exist.", code="unknown_reference", field="customer_id"
        )
    if not customer.is_active:
        raise UnprocessableError(
            f"{customer.name} is switched off and cannot be sold to.",
            code="inactive_customer",
            field="customer_id",
        )
    warehouse = session.get(Warehouse, draft.warehouse_id)
    if warehouse is None:
        raise UnprocessableError(
            "That warehouse does not exist.", code="unknown_reference", field="warehouse_id"
        )
    if not warehouse.is_active:
        raise UnprocessableError(
            f"{warehouse.name} is switched off.", code="inactive_warehouse", field="warehouse_id"
        )
    price_list = resolve_price_list(session, draft.price_list_id, customer)
    priced = Priced(customer, warehouse, price_list, _price_lines(session, draft, price_list))
    if priced.total > MAX_MONEY:
        raise UnprocessableError(
            "This order comes to more than can be recorded.", code="too_large", field="lines"
        )
    return priced


def attach_payments(session: Session, orders: Iterable[Order]) -> None:
    """Set `paid` and `outstanding` on each order, with one query for all of them."""
    orders = list(orders)
    paid = accounts.paid_by_order(session, [order.id for order in orders])
    for order in orders:
        order.paid = paid.get(order.id, ZERO)
        confirmed = order.status == OrderStatus.CONFIRMED
        order.outstanding = order.total - order.paid if confirmed else None
        order.settled = order.outstanding is not None and order.outstanding <= ZERO


def _credited_rep(session: Session, user: User, rep_id: UUID | None) -> User:
    """Who a new order is credited to: the signed-in user unless they name someone else, which only
    people who see everyone's orders may do, and only for someone who can make sales."""
    if rep_id is None or rep_id == user.id:
        return user
    if not user.can(Permission.ORDERS_VIEW_ALL):
        raise ForbiddenError("You can only record your own sales.", field="rep_id")
    rep = session.get(User, rep_id)
    if rep is None:
        raise UnprocessableError("That person does not exist.", code="unknown_reference", field="rep_id")
    if not rep.is_active or not rep.can(Permission.ORDERS_CREATE):
        raise UnprocessableError(f"{rep.full_name} cannot make sales.", code="cannot_sell", field="rep_id")
    return rep


def create_order(session: Session, user: User, payload: OrderCreate) -> tuple[Order, bool]:
    """Create the order, or return the one already stored under the same id.

    Returns the order and whether this call created it.
    """
    if payload.id is not None:
        # A retry that overlaps the first upload waits here until the first has finished, then finds
        # the stored order below instead of colliding with it.
        lock_on(session, f"order:{payload.id}")
        existing = session.get(Order, payload.id)
        if existing is not None:
            if existing.created_by_id != user.id:
                raise ConflictError("That id belongs to another order.")
            return existing, False

    rep = _credited_rep(session, user, payload.rep_id)
    priced = price_order(session, payload)
    order = Order(
        number=next_number(session, "order", "SO"),
        customer_id=priced.customer.id,
        warehouse_id=priced.warehouse.id,
        rep_id=rep.id,
        created_by_id=user.id,
        price_list_id=priced.price_list.id,
        subtotal=priced.subtotal,
        tax_total=priced.tax_total,
        total=priced.total,
        note=payload.note,
        lines=priced.lines,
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
        raise UnprocessableError(
            f"Order {order.number} is {order.status.value} and cannot be confirmed.", code="wrong_status"
        )

    # A draft can sit for a while. What it sells, to whom and from where must all still be in use.
    customer = session.get(Customer, order.customer_id)
    warehouse = session.get(Warehouse, order.warehouse_id)
    if customer is None or not customer.is_active:
        raise UnprocessableError(
            "The customer has been switched off since this order was made.", code="inactive_customer"
        )
    if warehouse is None or not warehouse.is_active:
        raise UnprocessableError(
            "The warehouse has been switched off since this order was made.", code="inactive_warehouse"
        )
    quantities = base_quantities(order.lines)
    switched_off = session.scalars(
        select(Product.name)
        .where(Product.id.in_(quantities.keys()), Product.is_active.is_(False))
        .order_by(Product.name)
    ).first()
    if switched_off is not None:
        raise UnprocessableError(f"{switched_off} is no longer sold.", code="inactive_product")

    inventory.ensure_available(session, order.warehouse_id, quantities, as_of=order.ordered_at)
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
    if order.total != 0:  # goods given at no charge move stock but add nothing to the account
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
    order.confirmed_by_id = user.id
    session.flush()
    return order


def cancel_order(session: Session, user: User, order: Order) -> Order:
    """Cancel a draft. A confirmed order has moved stock and money, so it needs a credit note instead."""
    session.refresh(order, with_for_update=True)
    if order.status == OrderStatus.CANCELLED:
        return order
    if order.status != OrderStatus.DRAFT:
        raise UnprocessableError(
            f"Order {order.number} is confirmed. Reversing it needs a credit note, which is not built yet.",
            code="wrong_status",
        )
    order.status = OrderStatus.CANCELLED
    order.cancelled_at = datetime.now(UTC)
    order.cancelled_by_id = user.id
    session.flush()
    return order
