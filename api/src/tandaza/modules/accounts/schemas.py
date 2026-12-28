from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import Field, model_validator

from tandaza.core.schemas import HappenedAt, MoneyOut, Page, PositiveMoney, ReadSchema, Schema
from tandaza.modules.accounts.models import AccountEntryType, PaymentMethod, PaymentStatus
from tandaza.modules.customers.schemas import CustomerRef
from tandaza.modules.geography.schemas import RouteRef
from tandaza.modules.org.schemas import UserRef
from tandaza.modules.sales.schemas import OrderRef

Note = Annotated[str, Field(max_length=500)]
Reference = Annotated[str, Field(min_length=1, max_length=100)]


class AllocationInput(Schema):
    order_id: UUID
    amount: PositiveMoney


_A_PAYMENT_BY = {
    PaymentMethod.MPESA: "an M-Pesa",
    PaymentMethod.CHEQUE: "a cheque",
    PaymentMethod.BANK_TRANSFER: "a bank transfer",
}


class PaymentCreate(Schema):
    """Money collected from a customer, optionally set against specific orders."""

    id: UUID | None = Field(
        default=None, description="Supply your own id so that a retried upload is harmless."
    )
    customer_id: UUID
    amount: PositiveMoney
    method: PaymentMethod
    reference: Reference | None = Field(
        default=None, description="M-Pesa code, cheque number or bank reference"
    )
    maturity_date: date | None = Field(default=None, description="For a post-dated cheque")
    allocations: list[AllocationInput] = Field(default_factory=list, max_length=100)
    note: Note | None = None
    received_at: HappenedAt | None = Field(
        default=None, description="When it was collected. Defaults to now."
    )

    @model_validator(mode="after")
    def check_payment(self) -> Self:
        # Sentences a person can be shown: no field's code name and no method's code in them.
        if self.method != PaymentMethod.CASH and not self.reference:
            raise ValueError(f"{_A_PAYMENT_BY[self.method]} payment needs its reference")
        if self.maturity_date is not None and self.method != PaymentMethod.CHEQUE:
            raise ValueError("only a cheque has a date it can be banked. Leave it empty for other payments")
        orders = [a.order_id for a in self.allocations]
        if len(set(orders)) != len(orders):
            raise ValueError("the same order appears twice. Give each order one amount")
        if sum((a.amount for a in self.allocations), Decimal("0")) > self.amount:
            raise ValueError("the amounts set against orders add up to more than the payment")
        return self


class PaymentReview(Schema):
    note: Note | None = None


class PaymentReject(Schema):
    note: Annotated[str, Field(min_length=3, max_length=500, description="Why the payment is rejected")]


class AllocationRead(ReadSchema):
    order_id: UUID
    order: OrderRef
    amount: MoneyOut


class PaymentRead(ReadSchema):
    id: UUID
    number: str
    customer_id: UUID
    customer: CustomerRef
    amount: MoneyOut
    unallocated: MoneyOut = Field(
        description="The part not set against any order (paid ahead). 0.00 for a rejected payment."
    )
    method: PaymentMethod
    reference: str | None
    maturity_date: date | None
    status: PaymentStatus
    received_by_id: UUID
    received_by: UserRef
    received_at: datetime
    reviewed_by_id: UUID | None
    reviewed_by: UserRef | None
    reviewed_at: datetime | None
    review_note: str | None
    note: str | None
    allocations: list[AllocationRead]


class PaymentTotals(ReadSchema):
    payments: int = Field(description="Payments matching the filters that are not rejected")
    amount: MoneyOut
    waiting: int = Field(description="Payments matching the filters that are still pending")
    waiting_amount: MoneyOut


class PaymentPage(Page[PaymentRead]):
    totals: PaymentTotals | None = Field(
        description="Over the payments matching the filters that are not rejected, across every page. "
        "Null when none is, so there is nothing to add up: a list of rejected payments has no sums."
    )


# How a balance stands, in a word. It is said here so that no screen has to compare money with zero.
Standing = Literal["owes", "paid_ahead", "nothing_owed"]


def standing_of(balance: Decimal) -> Standing:
    if balance > 0:
        return "owes"
    return "paid_ahead" if balance < 0 else "nothing_owed"


class CustomerBalanceRead(ReadSchema):
    customer_id: UUID
    code: str
    name: str
    route: RouteRef | None
    balance: MoneyOut = Field(description="Positive: the customer owes. Negative: they have paid ahead.")
    standing: Standing = Field(description="What the balance means: owes, paid_ahead or nothing_owed")
    oldest_unpaid_at: datetime | None = Field(
        description="When the oldest confirmed order that is not fully paid was made"
    )
    overdue: MoneyOut = Field(description="Still unpaid on confirmed orders made over 30 days ago")


class BalanceTotals(ReadSchema):
    customers: int
    balance: MoneyOut
    overdue: MoneyOut


class BalancePage(Page[CustomerBalanceRead]):
    totals: BalanceTotals | None = Field(
        description="Over every customer matching the filters, across every page. Null when none does."
    )
    overdue_after_days: int = Field(
        description="An unpaid order counts as overdue once it is older than this"
    )


class OpenInvoiceRead(ReadSchema):
    order_id: UUID
    number: str
    customer_id: UUID
    customer_name: str
    customer: CustomerRef
    ordered_at: datetime
    total: MoneyOut
    paid: MoneyOut
    outstanding: MoneyOut
    overdue: bool = Field(description="Made over 30 days ago and still not fully paid")


class InvoiceTotals(ReadSchema):
    invoices: int
    outstanding: MoneyOut


class InvoicePage(Page[OpenInvoiceRead]):
    totals: InvoiceTotals | None = Field(
        description="Over every unpaid invoice matching the filters, across every page. Null when none does."
    )
    overdue_after_days: int = Field(
        description="An unpaid order counts as overdue once it is older than this"
    )


class StatementLineRead(ReadSchema):
    id: UUID
    occurred_at: datetime
    entry_type: AccountEntryType
    reference_type: str = Field(description="order or payment")
    reference_id: UUID
    reference_number: str | None = Field(description="The order's or payment's number, e.g. SO-000127")
    amount: MoneyOut
    balance: MoneyOut = Field(description="The customer's balance after this line")


class Statement(Page[StatementLineRead]):
    customer: CustomerRef
    balance: MoneyOut = Field(description="The customer's balance now")
    standing: Standing = Field(description="What the balance now means: owes, paid_ahead or nothing_owed")
