"""The queries behind the home screen. Read-only: nothing here writes.

Each function answers for what the signed-in user may see. Someone without the view-all permission
gets figures for their own orders, payments and van, so a rep's home is their own day.
"""

from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, Date, Row, String, case, cast, func, select, true
from sqlalchemy.orm import Session, selectinload

from tandaza.core.permissions import Permission as P
from tandaza.core.schemas import Page
from tandaza.modules.accounts.models import Payment, PaymentAllocation, PaymentStatus
from tandaza.modules.accounts.service import OVERDUE_AFTER_DAYS
from tandaza.modules.catalog.models import Product, ProductUnit
from tandaza.modules.catalog.schemas import ProductRef
from tandaza.modules.customers.schemas import CustomerRef
from tandaza.modules.geography.models import Route
from tandaza.modules.inventory import service as inventory
from tandaza.modules.inventory.models import StockEntry, StockEntryType, Warehouse, WarehouseKind
from tandaza.modules.inventory.schemas import WarehouseRef
from tandaza.modules.org.models import Tenant, User
from tandaza.modules.org.schemas import UserRef
from tandaza.modules.org.service import day_range
from tandaza.modules.overview import schemas as s
from tandaza.modules.sales.models import Order, OrderStatus

ZERO = Decimal("0")
CONFIRMED = Order.status == OrderStatus.CONFIRMED
NOT_REJECTED = Payment.status != PaymentStatus.REJECTED


def _pairs[K, V](rows: Sequence[Row[K, V]]) -> dict[K, V]:
    """Two-column rows as a dictionary."""
    return {row[0]: row[1] for row in rows}


def company_zone(session: Session, user: User) -> ZoneInfo:
    tenant = session.get(Tenant, user.tenant_id)
    return ZoneInfo(tenant.timezone if tenant else "UTC")


def today(session: Session, user: User) -> date:
    """Today's date where the company is, which is not always today's date in UTC."""
    return datetime.now(company_zone(session, user)).date()


def _own_orders(user: User) -> ColumnElement[bool]:
    return true() if user.can(P.ORDERS_VIEW_ALL) else Order.rep_id == user.id


def _own_payments(user: User) -> ColumnElement[bool]:
    return true() if user.can(P.PAYMENTS_VIEW_ALL) else Payment.received_by_id == user.id


def _bounds(session: Session, user: User, first: date, last: date) -> tuple[datetime, datetime]:
    start, end = day_range(session, user.tenant_id, first, last)
    assert start is not None and end is not None  # noqa: S101  (both dates were given)
    return start, end


def day_figures(session: Session, user: User, day: date) -> s.DayFigures:
    zone = company_zone(session, user)
    start, end = _bounds(session, user, day, day)
    in_day = (Order.ordered_at >= start) & (Order.ordered_at < end)
    mine = _own_orders(user)

    sold, orders, vans = session.execute(
        select(
            func.coalesce(func.sum(Order.total), 0),
            func.count(Order.id),
            func.count(func.distinct(Order.warehouse_id)),
        ).where(CONFIRMED, in_day, mine)
    ).one()

    # What has been paid against these same orders, whenever it was paid.
    paid_on_orders = (
        select(func.coalesce(func.sum(PaymentAllocation.amount), 0))
        .select_from(PaymentAllocation)
        .join(Payment, Payment.id == PaymentAllocation.payment_id)
        .join(Order, Order.id == PaymentAllocation.order_id)
        .where(NOT_REJECTED, CONFIRMED, mine)
    )
    collected = session.scalar(paid_on_orders.where(in_day)) or ZERO

    received, payments = session.execute(
        select(func.coalesce(func.sum(Payment.amount), 0), func.count(Payment.id)).where(
            NOT_REJECTED, Payment.received_at >= start, Payment.received_at < end, _own_payments(user)
        )
    ).one()

    by_now_yesterday: Decimal | None = None
    if day == datetime.now(zone).date():
        by_now_yesterday = session.scalar(
            select(func.coalesce(func.sum(Order.total), 0)).where(
                CONFIRMED,
                mine,
                Order.ordered_at >= start - timedelta(days=1),
                Order.ordered_at < datetime.now(UTC) - timedelta(days=1),
            )
        )

    # The 14 days ending on this one. A day is a calendar day where the company is.
    first = day - timedelta(days=13)
    history_start, _ = _bounds(session, user, first, first)
    local_day = cast(func.timezone(zone.key, Order.ordered_at), Date)
    in_history = (Order.ordered_at >= history_start) & (Order.ordered_at < end)
    sold_by_day = _pairs(
        session.execute(
            select(local_day, func.sum(Order.total)).where(CONFIRMED, mine, in_history).group_by(local_day)
        ).all()
    )
    collected_by_day = _pairs(
        session.execute(
            select(local_day, func.sum(PaymentAllocation.amount))
            .select_from(PaymentAllocation)
            .join(Payment, Payment.id == PaymentAllocation.payment_id)
            .join(Order, Order.id == PaymentAllocation.order_id)
            .where(NOT_REJECTED, CONFIRMED, mine, in_history)
            .group_by(local_day)
        ).all()
    )
    history = [
        s.DayPoint(date=d, sold=sold_by_day.get(d, ZERO), collected=collected_by_day.get(d, ZERO))
        for d in (first + timedelta(days=n) for n in range(14))
    ]

    return s.DayFigures(
        date=day,
        sold=sold,
        orders=orders,
        vans=vans,
        collected=collected,
        out_on_credit=sold - collected,
        payments_received=received,
        payments=payments,
        sold_yesterday_by_now=by_now_yesterday,
        history=history,
    )


def vans_on(session: Session, user: User, day: date) -> list[s.VanToday]:
    """Every van's day: what it sold and collected, and how much of its load is left."""
    start, end = _bounds(session, user, day, day)
    stmt = (
        select(Warehouse)
        .options(selectinload(Warehouse.assigned_user))
        .where(Warehouse.kind == WarehouseKind.VAN, Warehouse.is_active)
        .order_by(Warehouse.name, Warehouse.id)
    )
    # Someone who sells but does not see everyone's sales gets their own van. Someone who keeps the
    # stores and sells nothing gets every van: running low is theirs to act on, and they can already
    # list every van's stock.
    sees_sales = user.can(P.ORDERS_VIEW)
    if sees_sales and not user.can(P.ORDERS_VIEW_ALL):
        stmt = stmt.where(Warehouse.assigned_user_id == user.id)
    vans = session.scalars(stmt).all()
    if not vans:
        return []
    van_ids = [van.id for van in vans]
    in_day = (Order.ordered_at >= start) & (Order.ordered_at < end)

    sales: dict[UUID, tuple[Decimal, int, datetime]] = {
        warehouse_id: (sold, count, last)
        for warehouse_id, sold, count, last in session.execute(
            select(
                Order.warehouse_id, func.sum(Order.total), func.count(Order.id), func.max(Order.ordered_at)
            )
            .where(Order.warehouse_id.in_(van_ids), CONFIRMED, in_day)
            .group_by(Order.warehouse_id)
        )
    }
    collected: dict[UUID, Decimal] = _pairs(
        session.execute(
            select(Order.warehouse_id, func.sum(PaymentAllocation.amount))
            .select_from(PaymentAllocation)
            .join(Payment, Payment.id == PaymentAllocation.payment_id)
            .join(Order, Order.id == PaymentAllocation.order_id)
            .where(Order.warehouse_id.in_(van_ids), NOT_REJECTED, CONFIRMED, in_day)
            .group_by(Order.warehouse_id)
        ).all()
    )

    # Per van and product: on hand at the end of the day (now, if the day is today), on hand when the
    # day began, and what was loaded during it.
    quantity = StockEntry.quantity
    loaded_in_day = (
        (StockEntry.entry_type == StockEntryType.TRANSFER_IN)
        & (StockEntry.occurred_at >= start)
        & (StockEntry.occurred_at < end)
    )
    stock_rows = session.execute(
        select(
            StockEntry.warehouse_id,
            StockEntry.product_id,
            func.sum(quantity),
            func.coalesce(func.sum(case((StockEntry.occurred_at < start, quantity), else_=0)), 0),
            func.coalesce(func.sum(case((loaded_in_day, quantity), else_=0)), 0),
            func.min(case((loaded_in_day, StockEntry.occurred_at))),
        )
        .where(StockEntry.warehouse_id.in_(van_ids), StockEntry.occurred_at < end)
        .group_by(StockEntry.warehouse_id, StockEntry.product_id)
    ).all()
    product_ids = {row[1] for row in stock_rows}
    largest_pack: dict[UUID, Decimal] = _pairs(
        session.execute(
            select(ProductUnit.product_id, func.max(ProductUnit.factor))
            .where(ProductUnit.product_id.in_(product_ids))
            .group_by(ProductUnit.product_id)
        ).all()
    )

    rep_ids = [van.assigned_user_id for van in vans if van.assigned_user_id is not None]
    routes: dict[UUID, list[str]] = {}
    for rep_id, name in session.execute(
        select(Route.assigned_user_id, Route.name)
        .where(Route.assigned_user_id.in_(rep_ids), Route.is_active)
        .order_by(Route.name)
    ):
        if rep_id is not None:
            routes.setdefault(rep_id, []).append(name)

    result = []
    for van in vans:
        on_hand = loaded = ZERO
        low = 0
        first_load: datetime | None = None
        for warehouse_id, product_id, now, opening, loaded_today, loaded_at in stock_rows:
            if warehouse_id != van.id:
                continue
            carried = max(opening, ZERO) + loaded_today
            on_hand += max(now, ZERO)
            loaded += carried
            if carried > 0 and inventory.van_is_low(now, largest_pack.get(product_id, Decimal(1))):
                low += 1
            if loaded_at is not None and (first_load is None or loaded_at < first_load):
                first_load = loaded_at
        sold, order_count, last_sale = sales.get(van.id, (ZERO, 0, None))
        result.append(
            s.VanToday(
                warehouse=WarehouseRef.model_validate(van),
                rep=UserRef.model_validate(van.assigned_user) if van.assigned_user else None,
                routes=routes.get(van.assigned_user_id, []) if van.assigned_user_id else [],
                # The money a van took is shown only to roles that may see sales.
                sold=sold if sees_sales else None,
                collected=collected.get(van.id, ZERO) if sees_sales else None,
                orders=order_count if sees_sales else None,
                last_sale_at=last_sale if sees_sales else None,
                loaded=loaded,
                on_hand=on_hand,
                stock_left_percent=round(100 * on_hand / loaded) if loaded > 0 else None,
                low_products=low,
                loading_since=first_load if order_count == 0 else None,
            )
        )
    return result


def attention(session: Session, user: User) -> s.Attention:
    """What is waiting for someone: each part only for roles that can act on it or need to know."""
    now = datetime.now(UTC)

    rejected: list[s.RejectedPayment] | None = None
    waiting: s.CountAmount | None = None
    if user.can(P.PAYMENTS_VIEW):
        mine = _own_payments(user)
        recent = session.scalars(
            select(Payment)
            .options(selectinload(Payment.customer), selectinload(Payment.reviewed_by))
            .where(
                Payment.status == PaymentStatus.REJECTED, Payment.reviewed_at >= now - timedelta(days=7), mine
            )
            .order_by(Payment.reviewed_at.desc(), Payment.id)
            .limit(5)
        ).all()
        rejected = [
            s.RejectedPayment(
                id=p.id,
                number=p.number,
                customer=CustomerRef.model_validate(p.customer),
                amount=p.amount,
                reason=p.review_note,
                rejected_at=p.reviewed_at,
                rejected_by=UserRef.model_validate(p.reviewed_by) if p.reviewed_by else None,
            )
            for p in recent
        ]
        count, amount = session.execute(
            select(func.count(Payment.id), func.coalesce(func.sum(Payment.amount), 0)).where(
                Payment.status == PaymentStatus.PENDING, mine
            )
        ).one()
        waiting = s.CountAmount(count=count, amount=amount)

    overdue: s.Overdue | None = None
    if user.can(P.BALANCES_VIEW):
        paid = (
            select(PaymentAllocation.order_id, func.sum(PaymentAllocation.amount).label("paid"))
            .join(Payment, Payment.id == PaymentAllocation.payment_id)
            .where(NOT_REJECTED)
            .group_by(PaymentAllocation.order_id)
            .subquery()
        )
        outstanding = Order.total - func.coalesce(paid.c.paid, 0)
        per_customer = (
            select(Order.customer_id, func.sum(outstanding).label("owed"))
            .outerjoin(paid, paid.c.order_id == Order.id)
            .where(CONFIRMED, Order.ordered_at < now - timedelta(days=OVERDUE_AFTER_DAYS), outstanding > 0)
            .group_by(Order.customer_id)
            .subquery()
        )
        count, amount = session.execute(
            select(func.count(), func.coalesce(func.sum(per_customer.c.owed), 0)).select_from(per_customer)
        ).one()
        overdue = s.Overdue(count=count, amount=amount, after_days=OVERDUE_AFTER_DAYS)

    low_stock: list[s.LowStock] | None = None
    if user.can(P.INVENTORY_VIEW):
        on_hand = func.sum(StockEntry.quantity)
        left_in_week = inventory.outflow_since(now - inventory.LOW_WINDOW)
        daily_need = left_in_week / inventory.LOW_WINDOW.days
        rows = session.execute(
            select(StockEntry.warehouse_id, StockEntry.product_id, on_hand, daily_need)
            .join(Warehouse, Warehouse.id == StockEntry.warehouse_id)
            .where(Warehouse.kind == WarehouseKind.WAREHOUSE, Warehouse.is_active)
            .group_by(StockEntry.warehouse_id, StockEntry.product_id)
            .having(inventory.warehouse_is_low(on_hand, left_in_week))
            .order_by(on_hand / daily_need, StockEntry.product_id)
            .limit(5)
        ).all()
        low_stock = []
        for warehouse_id, product_id, held, need in rows:
            warehouse, product = session.get(Warehouse, warehouse_id), session.get(Product, product_id)
            if warehouse is not None and product is not None:
                low_stock.append(
                    s.LowStock(
                        warehouse=WarehouseRef.model_validate(warehouse),
                        product=ProductRef.model_validate(product),
                        on_hand=held,
                        daily_need=need,
                    )
                )

    return s.Attention(
        rejected_payments=rejected, payments_waiting=waiting, overdue=overdue, low_stock=low_stock
    )


def day_book(session: Session, user: User, day: date, limit: int, offset: int) -> Page[s.BookEntry]:
    """The day's documents in one list, newest first: orders, payments and stock movements, each kind
    only if the user may see it.

    The three kinds live in different tables, so each is read newest-first up to the end of the page
    asked for and the lists are merged here. A day holds hundreds of documents, not millions.
    """
    start, end = _bounds(session, user, day, day)
    take = limit + offset
    entries: list[s.BookEntry] = []
    total = 0

    if user.can(P.ORDERS_VIEW):
        where = (Order.ordered_at >= start, Order.ordered_at < end, _own_orders(user))
        total += session.scalar(select(func.count(Order.id)).where(*where)) or 0
        orders = session.scalars(
            select(Order)
            .options(selectinload(Order.customer), selectinload(Order.rep))
            .where(*where)
            .order_by(Order.ordered_at.desc(), Order.id.desc())
            .limit(take)
        )
        entries += [
            s.BookEntry(
                kind=s.BookKind.ORDER,
                id=o.id,
                occurred_at=o.ordered_at,
                number=o.number,
                title=o.customer.name,
                customer=CustomerRef.model_validate(o.customer),
                amount=o.total,
                quantity=None,
                status=o.status.value,
                method=None,
                by=UserRef.model_validate(o.rep),
            )
            for o in orders
        ]

    if user.can(P.PAYMENTS_VIEW):
        paid_in_day = (Payment.received_at >= start, Payment.received_at < end, _own_payments(user))
        total += session.scalar(select(func.count(Payment.id)).where(*paid_in_day)) or 0
        payments = session.scalars(
            select(Payment)
            .options(selectinload(Payment.customer), selectinload(Payment.received_by))
            .where(*paid_in_day)
            .order_by(Payment.received_at.desc(), Payment.id.desc())
            .limit(take)
        )
        entries += [
            s.BookEntry(
                kind=s.BookKind.PAYMENT,
                id=p.id,
                occurred_at=p.received_at,
                number=p.number,
                title=p.customer.name,
                customer=CustomerRef.model_validate(p.customer),
                amount=p.amount,
                quantity=None,
                status=p.status.value,
                method=p.method,
                by=UserRef.model_validate(p.received_by),
            )
            for p in payments
        ]

    if user.can(P.INVENTORY_VIEW):
        # Stock entered directly, one line per document: a transfer is its out and in entries together.
        is_out = StockEntry.entry_type == StockEntryType.TRANSFER_OUT
        moved_in_day = (
            StockEntry.reference_type.in_(["transfer", "manual"]),
            StockEntry.occurred_at >= start,
            StockEntry.occurred_at < end,
        )
        at = func.min(StockEntry.occurred_at)
        documents = session.execute(
            select(
                StockEntry.reference_type,
                StockEntry.reference_id,
                at,
                func.max(case((is_out, Warehouse.name))),
                func.max(case((~is_out, Warehouse.name))),
                func.max(case((~is_out, cast(StockEntry.entry_type, String)))),
                func.sum(case((~is_out, StockEntry.quantity), else_=0)),
                func.max(cast(User.id, String)),
                func.max(User.full_name),
                func.max(StockEntry.document_number),
            )
            .join(Warehouse, Warehouse.id == StockEntry.warehouse_id)
            .join(User, User.id == StockEntry.created_by_id)
            .where(*moved_in_day)
            .group_by(StockEntry.reference_type, StockEntry.reference_id)
            .order_by(at.desc(), StockEntry.reference_id.desc())
            .limit(take)
        ).all()
        total += (
            session.scalar(
                select(func.count()).select_from(
                    select(StockEntry.reference_type, StockEntry.reference_id)
                    .where(*moved_in_day)
                    .distinct()
                    .subquery()
                )
            )
            or 0
        )
        for (
            reference_type,
            reference_id,
            when,
            from_name,
            to_name,
            entry_type,
            moved,
            user_id,
            user_name,
            number,
        ) in documents:
            is_transfer = reference_type == "transfer"
            entries.append(
                s.BookEntry(
                    kind=s.BookKind.TRANSFER if is_transfer else s.BookKind(entry_type),
                    id=reference_id,
                    occurred_at=when,
                    number=number,
                    title=f"{from_name} to {to_name}" if is_transfer else to_name,
                    customer=None,
                    amount=None,
                    quantity=moved,
                    status="recorded",
                    method=None,
                    by=UserRef(id=UUID(user_id), full_name=user_name),
                )
            )

    entries.sort(key=lambda entry: (entry.occurred_at, str(entry.id)), reverse=True)
    return Page(items=entries[offset : offset + limit], total=total, limit=limit, offset=offset)
