from typing import Any
from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import and_, func, select
from sqlalchemy.orm import selectinload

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
    response_model=Page[s.PaymentRead],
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
    """Payments, newest first. Without the view-all permission a user sees only what they collected."""
    stmt = select(Payment).options(*_PAYMENT_REFS).order_by(Payment.received_at.desc(), Payment.id.desc())
    if not user.can(Permission.PAYMENTS_VIEW_ALL):
        stmt = stmt.where(Payment.received_by_id == user.id)
    elif received_by_id is not None:
        stmt = stmt.where(Payment.received_by_id == received_by_id)
    if q:
        # A payment is found by its number, its M-Pesa code or cheque number, or the customer.
        matching_customers = select(Customer.id).where(search_filter([Customer.name, Customer.code], q))
        stmt = stmt.where(
            search_filter([Payment.number, Payment.reference], q)
            | Payment.customer_id.in_(matching_customers)
        )
    if customer_id is not None:
        stmt = stmt.where(Payment.customer_id == customer_id)
    if status is not None:
        stmt = stmt.where(Payment.status == status)
    if method is not None:
        stmt = stmt.where(Payment.method == method)
    start, end = day_range(session, user.tenant_id, date_from, date_to)
    if start is not None:
        stmt = stmt.where(Payment.received_at >= start)
    if end is not None:
        stmt = stmt.where(Payment.received_at < end)
    return paginate(session, stmt, limit, offset)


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


@balances.get(
    "", response_model=Page[s.CustomerBalanceRead], dependencies=BALANCES, operation_id="list_balances"
)
def list_balances(
    session: TenantSession,
    q: Search = None,
    customer_id: UUID | None = None,
    route_id: UUID | None = None,
    owing_only: bool = True,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """What each customer owes, largest first."""
    balance = func.coalesce(func.sum(AccountEntry.amount), 0)
    stmt = (
        select(Customer.id.label("customer_id"), Customer.code, Customer.name, balance.label("balance"))
        .outerjoin(AccountEntry, AccountEntry.customer_id == Customer.id)
        .group_by(Customer.id)
        .order_by(balance.desc(), Customer.name)
    )
    if q:
        stmt = stmt.where(search_filter([Customer.name, Customer.code], q))
    if customer_id is not None:
        stmt = stmt.where(Customer.id == customer_id)
    if route_id is not None:
        stmt = stmt.where(Customer.route_id == route_id)
    if owing_only:
        stmt = stmt.having(balance > 0)
    return paginate_rows(session, stmt, s.CustomerBalanceRead, limit, offset)


@balances.get(
    "/invoices",
    response_model=Page[s.OpenInvoiceRead],
    dependencies=BALANCES,
    operation_id="list_open_invoices",
)
def list_open_invoices(
    session: TenantSession, customer_id: UUID | None = None, limit: Limit = 50, offset: Offset = 0
) -> Any:
    """Confirmed orders that are not fully paid, oldest first."""
    paid_per_order = (
        select(PaymentAllocation.order_id, func.sum(PaymentAllocation.amount).label("paid"))
        .join(Payment, Payment.id == PaymentAllocation.payment_id)
        .where(Payment.status != PaymentStatus.REJECTED)
        .group_by(PaymentAllocation.order_id)
        .subquery()
    )
    paid = func.coalesce(paid_per_order.c.paid, 0)
    stmt = (
        select(
            Order.id.label("order_id"),
            Order.number,
            Order.customer_id,
            Customer.name.label("customer_name"),
            Order.ordered_at,
            Order.total,
            paid.label("paid"),
            (Order.total - paid).label("outstanding"),
        )
        .join(Customer, Customer.id == Order.customer_id)
        .outerjoin(paid_per_order, paid_per_order.c.order_id == Order.id)
        .where(Order.status == OrderStatus.CONFIRMED, Order.total - paid > 0)
        .order_by(Order.ordered_at, Order.id)
    )
    if customer_id is not None:
        stmt = stmt.where(Order.customer_id == customer_id)
    return paginate_rows(session, stmt, s.OpenInvoiceRead, limit, offset)


@balances.get(
    "/customers/{customer_id}/statement",
    response_model=Page[s.StatementLineRead],
    dependencies=BALANCES,
    operation_id="customer_statement",
)
def customer_statement(
    customer_id: UUID, session: TenantSession, limit: Limit = 50, offset: Offset = 0
) -> Any:
    """Every invoice and payment on a customer's account, oldest first, with the balance after each."""
    get_or_404(session, Customer, customer_id)
    running = func.sum(AccountEntry.amount).over(order_by=(AccountEntry.occurred_at, AccountEntry.id))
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
        .order_by(AccountEntry.occurred_at, AccountEntry.id)
    )
    return paginate_rows(session, stmt, s.StatementLineRead, limit, offset)
