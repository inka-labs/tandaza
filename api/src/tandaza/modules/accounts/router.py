from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import ColumnElement, Select, and_, func, select
from sqlalchemy.orm import Session, selectinload

from tandaza.core.crud import (
    DayFilter,
    Limit,
    Offset,
    Search,
    get_or_404,
    paginate,
    search_filter,
)
from tandaza.core.deps import CurrentUser, TenantSession, require
from tandaza.core.permissions import Permission
from tandaza.modules.accounts import schemas as s
from tandaza.modules.accounts import service
from tandaza.modules.accounts.models import (
    AccountEntry,
    Payment,
    PaymentAllocation,
    PaymentMethod,
    PaymentStatus,
)
from tandaza.modules.customers.models import Customer
from tandaza.modules.customers.schemas import CustomerRef
from tandaza.modules.geography.models import Route
from tandaza.modules.geography.schemas import RouteRef
from tandaza.modules.org.service import day_range
from tandaza.modules.sales.models import Order, OrderStatus

payments = APIRouter(prefix="/payments", tags=["payments"])
balances = APIRouter(prefix="/balances", tags=["balances"])

BALANCES = [require(Permission.BALANCES_VIEW)]

_PAYMENT_REFS = (
    selectinload(Payment.customer),
    selectinload(Payment.received_by),
    selectinload(Payment.reviewed_by),
    selectinload(Payment.allocations).selectinload(PaymentAllocation.order),
)

# --- payments ----------------------------------------------------------------------------------------


@payments.get(
    "",
    response_model=s.PaymentPage,
    dependencies=[require(Permission.PAYMENTS_VIEW)],
    operation_id="list_payments",
)
def list_payments(
    session: TenantSession,
    user: CurrentUser,
    q: Search = None,
    customer_id: UUID | None = None,
    received_by_id: UUID | None = None,
    status: PaymentStatus | None = None,
    method: PaymentMethod | None = None,
    date_from: DayFilter = None,
    date_to: DayFilter = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Payments, newest first, with sums over every page of the filtered list (null when no payment
    in it counts).

    Without the view-all permission a user sees, and is summed over, only what they collected."""
    where: list[ColumnElement[bool]] = []
    if not user.can(Permission.PAYMENTS_VIEW_ALL):
        where.append(Payment.received_by_id == user.id)
    elif received_by_id is not None:
        where.append(Payment.received_by_id == received_by_id)
    if q:
        # A payment is found by its number, its M-Pesa code or cheque number, or the customer.
        matching_customers = select(Customer.id).where(search_filter([Customer.name, Customer.code], q))
        where.append(
            search_filter([Payment.number, Payment.reference], q)
            | Payment.customer_id.in_(matching_customers)
        )
    if customer_id is not None:
        where.append(Payment.customer_id == customer_id)
    if status is not None:
        where.append(Payment.status == status)
    if method is not None:
        where.append(Payment.method == method)
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    if start is not None:
        where.append(Payment.received_at >= start)
    if end is not None:
        where.append(Payment.received_at < end)
    stmt = (
        select(Payment)
        .options(*_PAYMENT_REFS)
        .where(*where)
        .order_by(Payment.received_at.desc(), Payment.id.desc())
    )
    page = paginate(session, stmt, limit, offset)
    live = Payment.status != PaymentStatus.REJECTED
    pending = Payment.status == PaymentStatus.PENDING
    count, amount, waiting, waiting_amount = session.execute(
        select(
            func.count(Payment.id).filter(live),
            func.coalesce(func.sum(Payment.amount).filter(live), 0),
            func.count(Payment.id).filter(pending),
            func.coalesce(func.sum(Payment.amount).filter(pending), 0),
        ).where(*where)
    ).one()
    return s.PaymentPage(
        items=page.items,
        total=page.total,
        limit=limit,
        offset=offset,
        # Nothing that counts, nothing to add up: a list of rejected payments has no sums.
        totals=s.PaymentTotals(payments=count, amount=amount, waiting=waiting, waiting_amount=waiting_amount)
        if count
        else None,
    )


@payments.post(
    "",
    response_model=s.PaymentRead,
    status_code=201,
    responses={
        200: {"model": s.PaymentRead, "description": "This id was already uploaded; the stored payment"}
    },
    dependencies=[require(Permission.PAYMENTS_CREATE)],
    operation_id="create_payment",
)
def create_payment(
    payload: s.PaymentCreate, session: TenantSession, user: CurrentUser, response: Response
) -> Any:
    """Record a collected payment. Returns 200 with the stored payment if this `id` was already uploaded."""
    payment, created = service.create_payment(session, user, payload)
    if not created:
        response.status_code = 200
    return payment


@payments.get(
    "/{payment_id}",
    response_model=s.PaymentRead,
    dependencies=[require(Permission.PAYMENTS_VIEW)],
    operation_id="read_payment",
)
def read_payment(payment_id: UUID, session: TenantSession, user: CurrentUser) -> Any:
    return service.get_payment_for(session, user, payment_id)


@payments.post(
    "/{payment_id}/confirm",
    response_model=s.PaymentRead,
    dependencies=[require(Permission.PAYMENTS_CONFIRM)],
    operation_id="confirm_payment",
)
def confirm_payment(
    payment_id: UUID, payload: s.PaymentReview, session: TenantSession, user: CurrentUser
) -> Any:
    """Accounts confirm the money arrived."""
    payment = get_or_404(session, Payment, payment_id)
    return service.review_payment(session, user, payment, approve=True, note=payload.note)


@payments.post(
    "/{payment_id}/reject",
    response_model=s.PaymentRead,
    dependencies=[require(Permission.PAYMENTS_CONFIRM)],
    operation_id="reject_payment",
)
def reject_payment(
    payment_id: UUID, payload: s.PaymentReject, session: TenantSession, user: CurrentUser
) -> Any:
    """The money did not arrive (bounced cheque, wrong code): put the amount back on the account."""
    payment = get_or_404(session, Payment, payment_id)
    return service.review_payment(session, user, payment, approve=False, note=payload.note)


# --- balances ----------------------------------------------------------------------------------------


def _paid_per_order() -> Any:
    return (
        select(PaymentAllocation.order_id, func.sum(PaymentAllocation.amount).label("paid"))
        .join(Payment, Payment.id == PaymentAllocation.payment_id)
        .where(Payment.status != PaymentStatus.REJECTED)
        .group_by(PaymentAllocation.order_id)
        .subquery()
    )


def _overdue_before() -> datetime:
    return datetime.now(UTC) - timedelta(days=service.OVERDUE_AFTER_DAYS)


def _page_with_totals(
    session: Session, stmt: Select[*tuple[Any, ...]], sum_of: tuple[str, ...], limit: int, offset: int
) -> tuple[list[dict[str, Any]], int, tuple[Any, ...]]:
    """The page's rows, the count over every page, and the sums of the named columns over every page."""
    inner = stmt.order_by(None).subquery()
    total = session.scalar(select(func.count()).select_from(inner)) or 0
    rows = session.execute(stmt.limit(limit).offset(offset)).mappings().all()
    sums = session.execute(select(*(func.coalesce(func.sum(inner.c[name]), 0) for name in sum_of))).one()
    return [dict(r) for r in rows], total, tuple(sums)


@balances.get("", response_model=s.BalancePage, dependencies=BALANCES, operation_id="list_balances")
def list_balances(
    session: TenantSession,
    q: Search = None,
    customer_id: UUID | None = None,
    route_id: UUID | None = None,
    owing_only: bool = True,
    overdue_only: bool = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """What each customer owes and how old it is, largest first, with sums over every page."""
    entries = (
        select(AccountEntry.customer_id, func.sum(AccountEntry.amount).label("balance"))
        .group_by(AccountEntry.customer_id)
        .subquery()
    )
    paid = _paid_per_order()
    outstanding = Order.total - func.coalesce(paid.c.paid, 0)
    unpaid = (
        select(
            Order.customer_id,
            func.min(Order.ordered_at).label("oldest_unpaid_at"),
            func.sum(outstanding).filter(Order.ordered_at < _overdue_before()).label("overdue"),
        )
        .outerjoin(paid, paid.c.order_id == Order.id)
        .where(Order.status == OrderStatus.CONFIRMED, outstanding > 0)
        .group_by(Order.customer_id)
        .subquery()
    )
    balance = func.coalesce(entries.c.balance, 0)
    overdue = func.coalesce(unpaid.c.overdue, 0)
    stmt = (
        select(
            Customer.id.label("customer_id"),
            Customer.code,
            Customer.name,
            Route.id.label("route_id"),
            Route.name.label("route_name"),
            balance.label("balance"),
            unpaid.c.oldest_unpaid_at,
            overdue.label("overdue"),
        )
        .outerjoin(entries, entries.c.customer_id == Customer.id)
        .outerjoin(unpaid, unpaid.c.customer_id == Customer.id)
        .outerjoin(Route, Route.id == Customer.route_id)
        .order_by(balance.desc(), Customer.name, Customer.id)
    )
    if q:
        stmt = stmt.where(search_filter([Customer.name, Customer.code], q))
    if customer_id is not None:
        stmt = stmt.where(Customer.id == customer_id)
    if route_id is not None:
        stmt = stmt.where(Customer.route_id == route_id)
    if owing_only:
        stmt = stmt.where(balance > 0)
    if overdue_only:
        stmt = stmt.where(overdue > 0)
    rows, total, sums = _page_with_totals(session, stmt, ("balance", "overdue"), limit, offset)
    items = [
        s.CustomerBalanceRead(
            **{k: v for k, v in row.items() if k not in ("route_id", "route_name")},
            route=RouteRef(id=row["route_id"], name=row["route_name"]) if row["route_id"] else None,
            standing=s.standing_of(row["balance"]),
        )
        for row in rows
    ]
    return s.BalancePage(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
        totals=s.BalanceTotals(customers=total, balance=sums[0], overdue=sums[1]) if total else None,
        overdue_after_days=service.OVERDUE_AFTER_DAYS,
    )


@balances.get(
    "/invoices", response_model=s.InvoicePage, dependencies=BALANCES, operation_id="list_open_invoices"
)
def list_open_invoices(
    session: TenantSession,
    customer_id: UUID | None = None,
    order_id: UUID | None = None,
    route_id: UUID | None = None,
    q: Search = None,
    overdue_only: bool = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Confirmed orders that are not fully paid, oldest first, with sums over every page."""
    paid_per_order = _paid_per_order()
    paid = func.coalesce(paid_per_order.c.paid, 0)
    is_overdue = Order.ordered_at < _overdue_before()
    stmt = (
        select(
            Order.id.label("order_id"),
            Order.number,
            Order.customer_id,
            Customer.name.label("customer_name"),
            Customer.code.label("customer_code"),
            Customer.channel.label("customer_channel"),
            Order.ordered_at,
            Order.total,
            paid.label("paid"),
            (Order.total - paid).label("outstanding"),
            is_overdue.label("overdue"),
        )
        .join(Customer, Customer.id == Order.customer_id)
        .outerjoin(paid_per_order, paid_per_order.c.order_id == Order.id)
        .where(Order.status == OrderStatus.CONFIRMED, Order.total - paid > 0)
        .order_by(Order.ordered_at, Order.id)
    )
    if customer_id is not None:
        stmt = stmt.where(Order.customer_id == customer_id)
    if order_id is not None:
        stmt = stmt.where(Order.id == order_id)
    if route_id is not None:
        stmt = stmt.where(Customer.route_id == route_id)
    if q:
        stmt = stmt.where(search_filter([Order.number, Customer.name, Customer.code], q))
    if overdue_only:
        stmt = stmt.where(is_overdue)
    rows, total, sums = _page_with_totals(session, stmt, ("outstanding",), limit, offset)
    items = []
    for row in rows:
        customer = {
            "id": row["customer_id"],
            "code": row.pop("customer_code"),
            "name": row["customer_name"],
            "channel": row.pop("customer_channel"),
        }
        items.append(s.OpenInvoiceRead(**row, customer=CustomerRef(**customer)))
    return s.InvoicePage(
        items=items,
        total=total,
        limit=limit,
        offset=offset,
        totals=s.InvoiceTotals(invoices=total, outstanding=sums[0]) if total else None,
        overdue_after_days=service.OVERDUE_AFTER_DAYS,
    )


@balances.get(
    "/customers/{customer_id}/statement",
    response_model=s.Statement,
    dependencies=BALANCES,
    operation_id="customer_statement",
)
def customer_statement(
    customer_id: UUID,
    session: TenantSession,
    newest_first: bool = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Every invoice and payment on a customer's account, oldest first (or newest first), with the
    balance after each line and the balance now."""
    customer = get_or_404(session, Customer, customer_id)
    # The running balance is always counted oldest to newest; only the order of the lines flips.
    running = func.sum(AccountEntry.amount).over(order_by=(AccountEntry.occurred_at, AccountEntry.id))
    order = (
        (AccountEntry.occurred_at.desc(), AccountEntry.id.desc())
        if newest_first
        else (AccountEntry.occurred_at, AccountEntry.id)
    )
    stmt = (
        select(
            AccountEntry.id,
            AccountEntry.occurred_at,
            AccountEntry.entry_type,
            AccountEntry.reference_type,
            AccountEntry.reference_id,
            func.coalesce(Order.number, Payment.number).label("reference_number"),
            AccountEntry.amount,
            running.label("balance"),
        )
        .outerjoin(Order, and_(AccountEntry.reference_type == "order", Order.id == AccountEntry.reference_id))
        .outerjoin(
            Payment, and_(AccountEntry.reference_type == "payment", Payment.id == AccountEntry.reference_id)
        )
        .where(AccountEntry.customer_id == customer_id)
        .order_by(*order)
    )
    total = session.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = session.execute(stmt.limit(limit).offset(offset)).mappings().all()
    now = session.scalar(
        select(func.coalesce(func.sum(AccountEntry.amount), 0)).where(AccountEntry.customer_id == customer_id)
    ) or Decimal(0)
    return s.Statement(
        items=[s.StatementLineRead.model_validate(dict(r)) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
        customer=CustomerRef.model_validate(customer),
        balance=now,
        standing=s.standing_of(now),
    )
