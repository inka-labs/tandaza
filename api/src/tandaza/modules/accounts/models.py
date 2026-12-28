"""What customers owe, kept as a ledger, and the payments collected from them.

Like stock, a customer's balance is not stored: it is the sum of `AccountEntry` rows, which the API's
database role can add but never change or delete. An invoice adds to the balance, a payment subtracts,
and a rejected payment is undone by a reversing entry, so the history of every balance stays readable.
"""

from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tandaza.core.models import Base, IdMixin, Money, TenantMixin, TimestampMixin, enum_column
from tandaza.modules.customers.models import Customer
from tandaza.modules.org.models import User
from tandaza.modules.sales.models import Order


class AccountEntryType(StrEnum):
    INVOICE = "invoice"  # + a confirmed order
    PAYMENT = "payment"  # - money collected
    PAYMENT_REVERSAL = "payment_reversal"  # + a collected payment that was rejected


class PaymentMethod(StrEnum):
    CASH = "cash"
    MPESA = "mpesa"
    CHEQUE = "cheque"
    BANK_TRANSFER = "bank_transfer"


class PaymentStatus(StrEnum):
    PENDING = "pending"  # collected in the field, not yet checked by accounts
    CONFIRMED = "confirmed"
    REJECTED = "rejected"  # e.g. a bounced cheque or an M-Pesa code that does not match


class AccountEntry(IdMixin, TenantMixin, Base):
    """One change to what a customer owes. Positive means they owe more."""

    __tablename__ = "account_entries"
    __table_args__ = (
        CheckConstraint("amount <> 0", name="amount_not_zero"),
        # An order is invoiced once; a payment is credited once and reversed at most once.
        UniqueConstraint(
            "tenant_id",
            "reference_type",
            "reference_id",
            "entry_type",
            name="uq_account_entries_once_per_document",
            info={"message": "This has already been recorded on the customer's account.", "field": None},
        ),
        Index("ix_account_entries_balance", "tenant_id", "customer_id"),
    )

    customer_id: Mapped[UUID] = mapped_column(ForeignKey("customers.id"))
    amount: Mapped[Money]
    entry_type: Mapped[AccountEntryType] = enum_column(AccountEntryType)
    reference_type: Mapped[str] = mapped_column(String(30))  # "order" or "payment"
    reference_id: Mapped[UUID] = mapped_column(index=True)
    occurred_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
    created_by_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class PaymentAllocation(IdMixin, TenantMixin, Base):
    """How much of a payment settles one order. A payment may be left partly or wholly unallocated."""

    __tablename__ = "payment_allocations"
    __table_args__ = (
        UniqueConstraint("payment_id", "order_id"),
        CheckConstraint("amount > 0", name="amount_positive"),
    )

    payment_id: Mapped[UUID] = mapped_column(ForeignKey("payments.id", ondelete="CASCADE"), index=True)
    order_id: Mapped[UUID] = mapped_column(ForeignKey("orders.id"), index=True)
    amount: Mapped[Money]

    order: Mapped[Order] = relationship(viewonly=True)


class Payment(IdMixin, TenantMixin, TimestampMixin, Base):
    __tablename__ = "payments"
    __table_args__ = (
        UniqueConstraint("tenant_id", "number"),
        CheckConstraint("amount > 0", name="amount_positive"),
    )

    number: Mapped[str] = mapped_column(String(30))
    customer_id: Mapped[UUID] = mapped_column(ForeignKey("customers.id"), index=True)
    amount: Mapped[Money]
    method: Mapped[PaymentMethod] = enum_column(PaymentMethod)
    # The M-Pesa code, cheque number or bank reference.
    reference: Mapped[str | None] = mapped_column(String(100))
    # For a post-dated cheque: the date it can be banked.
    maturity_date: Mapped[date | None]
    status: Mapped[PaymentStatus] = enum_column(PaymentStatus, default=PaymentStatus.PENDING, index=True)
    received_by_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    received_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
    reviewed_by_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None]
    review_note: Mapped[str | None] = mapped_column(String(500))
    note: Mapped[str | None] = mapped_column(String(500))

    allocations: Mapped[list[PaymentAllocation]] = relationship(
        order_by=PaymentAllocation.id, lazy="selectin", cascade="all, delete-orphan"
    )
    customer: Mapped[Customer] = relationship(viewonly=True)
    received_by: Mapped[User] = relationship(viewonly=True, foreign_keys=[received_by_id])
    reviewed_by: Mapped[User | None] = relationship(viewonly=True, foreign_keys=[reviewed_by_id])

    @property
    def unallocated(self) -> Decimal:
        """The part paid ahead, set against no order. Nothing of a rejected payment stays anywhere."""
        if self.status == PaymentStatus.REJECTED:
            return Decimal("0")
        return self.amount - sum((a.amount for a in self.allocations), Decimal("0"))
