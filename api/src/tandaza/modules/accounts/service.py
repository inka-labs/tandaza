"""The only code that writes customer account entries."""

from collections.abc import Iterable
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tandaza.core.db import lock_on
from tandaza.core.errors import ConflictError, NotFoundError, UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.modules.accounts.models import (
    AccountEntry,
    AccountEntryType,
    Payment,
    PaymentAllocation,
    PaymentStatus,
)
from tandaza.modules.accounts.schemas import PaymentCreate
from tandaza.modules.customers.models import Customer
from tandaza.modules.org.models import User
from tandaza.modules.org.service import next_number
from tandaza.modules.sales.models import Order, OrderStatus

ZERO = Decimal("0")

# An order unpaid for longer than this is overdue. The home screen counts it the same way.
OVERDUE_AFTER_DAYS = 30


def post_entry(
    session: Session,
    *,
    customer_id: UUID,
    amount: Decimal,
    entry_type: AccountEntryType,
    user_id: UUID,
    reference_type: str,
    reference_id: UUID,
    occurred_at: datetime | None = None,
) -> AccountEntry:
    """Add one line to a customer's account. Positive `amount` means they owe more."""
    entry = AccountEntry(
        customer_id=customer_id,
        amount=amount,
        entry_type=entry_type,
        reference_type=reference_type,
        reference_id=reference_id,
        created_by_id=user_id,
    )
    if occurred_at is not None:
        entry.occurred_at = occurred_at
    session.add(entry)
    session.flush()
    return entry


def paid_by_order(session: Session, order_ids: Iterable[UUID]) -> dict[UUID, Decimal]:
    """How much has been allocated to each order by payments that were not rejected."""
    rows = session.execute(
        select(PaymentAllocation.order_id, func.sum(PaymentAllocation.amount))
        .join(Payment, Payment.id == PaymentAllocation.payment_id)
        .where(PaymentAllocation.order_id.in_(list(order_ids)), Payment.status != PaymentStatus.REJECTED)
        .group_by(PaymentAllocation.order_id)
    ).all()
    return {order_id: amount for order_id, amount in rows}


def create_payment(session: Session, user: User, payload: PaymentCreate) -> tuple[Payment, bool]:
    """Record a collected payment, or return the one already stored under the same id.

    The customer's balance drops straight away. Accounts then confirm the payment or reject it, and a
    rejection puts the amount back.
    """
    if payload.id is not None:
        lock_on(session, f"payment:{payload.id}")  # a retry that overlaps the first upload waits for it
        existing = session.get(Payment, payload.id)
        if existing is not None:
            if existing.received_by_id != user.id:
                raise ConflictError("That id belongs to another payment.")
            return existing, False

    customer = session.get(Customer, payload.customer_id)
    if customer is None:
        raise UnprocessableError(
            "That customer does not exist.", code="unknown_reference", field="customer_id"
        )

    if payload.allocations:
        order_ids = [a.order_id for a in payload.allocations]
        # Lock the orders so two payments cannot both settle the same outstanding amount.
        orders = {
            o.id: o for o in session.scalars(select(Order).where(Order.id.in_(order_ids)).with_for_update())
        }
        paid = paid_by_order(session, order_ids)
        for index, allocation in enumerate(payload.allocations):
            # Each problem names its line, so a form can show the message on the right row.
            order = orders.get(allocation.order_id)
            if order is None or order.customer_id != customer.id:
                raise UnprocessableError(
                    "That order does not belong to this customer.",
                    code="unknown_reference",
                    field=f"allocations.{index}.order_id",
                )
            if order.status != OrderStatus.CONFIRMED:
                raise UnprocessableError(
                    f"Order {order.number} is {order.status.value}, so nothing is owed on it.",
                    code="nothing_owed",
                    field=f"allocations.{index}.order_id",
                )
            outstanding = order.total - paid.get(order.id, ZERO)
            if allocation.amount > outstanding:
                raise UnprocessableError(
                    f"Order {order.number} has {outstanding} outstanding; {allocation.amount} is too much.",
                    code="over_allocated",
                    field=f"allocations.{index}.amount",
                )

    payment = Payment(
        number=next_number(session, "payment", "RC"),
        customer_id=customer.id,
        amount=payload.amount,
        method=payload.method,
        reference=payload.reference,
        maturity_date=payload.maturity_date,
        received_by_id=user.id,
        note=payload.note,
        allocations=[PaymentAllocation(order_id=a.order_id, amount=a.amount) for a in payload.allocations],
    )
    if payload.id is not None:
        payment.id = payload.id
    if payload.received_at is not None:
        payment.received_at = payload.received_at
    session.add(payment)
    session.flush()
    session.refresh(payment)

    post_entry(
        session,
        customer_id=customer.id,
        amount=-payment.amount,
        entry_type=AccountEntryType.PAYMENT,
        user_id=user.id,
        reference_type="payment",
        reference_id=payment.id,
        occurred_at=payment.received_at,
    )
    return payment, True


def get_payment_for(session: Session, user: User, payment_id: UUID) -> Payment:
    """The payment, if the user may see it: one they collected, or any with the view-all permission."""
    payment = session.get(Payment, payment_id)
    if payment is None or (payment.received_by_id != user.id and not user.can(Permission.PAYMENTS_VIEW_ALL)):
        raise NotFoundError("Payment not found.")
    return payment


def review_payment(
    session: Session, user: User, payment: Payment, *, approve: bool, note: str | None
) -> Payment:
    """Confirm or reject a pending payment. Repeating the same decision does nothing."""
    session.refresh(payment, with_for_update=True)
    target = PaymentStatus.CONFIRMED if approve else PaymentStatus.REJECTED
    if payment.status == target:
        return payment
    if payment.status != PaymentStatus.PENDING:
        raise UnprocessableError(
            f"Payment {payment.number} is already {payment.status.value}.", code="wrong_status"
        )

    payment.status = target
    payment.reviewed_by_id = user.id
    payment.reviewed_at = datetime.now(UTC)
    payment.review_note = note
    session.flush()
    if not approve:
        # The money never arrived: put the amount back on the customer's account. The allocations stay
        # on record but stop counting, because `paid_by_order` skips rejected payments.
        post_entry(
            session,
            customer_id=payment.customer_id,
            amount=payment.amount,
            entry_type=AccountEntryType.PAYMENT_REVERSAL,
            user_id=user.id,
            reference_type="payment",
            reference_id=payment.id,
        )
    return payment
