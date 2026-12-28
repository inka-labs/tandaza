"""What the home screen shows. Every part is optional: a part is null when the signed-in user's role
does not allow it, so one request gives each role its own home."""

from datetime import date, datetime
from enum import StrEnum
from uuid import UUID

from pydantic import Field

from tandaza.core.schemas import MoneyOut, QuantityOut, ReadSchema
from tandaza.modules.accounts.models import PaymentMethod
from tandaza.modules.catalog.schemas import ProductRef
from tandaza.modules.customers.schemas import CustomerRef
from tandaza.modules.inventory.schemas import WarehouseRef
from tandaza.modules.org.schemas import UserRef


class DayPoint(ReadSchema):
    date: date
    sold: MoneyOut
    collected: MoneyOut


class DayFigures(ReadSchema):
    """One day's trading. `sold - collected = out_on_credit` always holds: all three are sums over the
    same day's confirmed orders."""

    date: date
    sold: MoneyOut = Field(description="Total of the day's confirmed orders")
    orders: int
    vans: int = Field(description="Warehouses and vans that made at least one of those sales")
    collected: MoneyOut = Field(description="What has been paid against the day's orders")
    out_on_credit: MoneyOut = Field(description="sold minus collected")
    payments_received: MoneyOut = Field(
        description="All money collected that day, including for older orders"
    )
    payments: int
    sold_yesterday_by_now: MoneyOut | None = Field(
        description="What had been sold by this time yesterday. Null unless the day is today."
    )
    history: list[DayPoint] = Field(description="The 14 days ending on this one, oldest first")


class VanToday(ReadSchema):
    warehouse: WarehouseRef
    rep: UserRef | None
    routes: list[str] = Field(description="Names of the routes the rep works")
    sold: MoneyOut | None = Field(description="Null for a role that may not see sales")
    collected: MoneyOut | None = Field(description="Null for a role that may not see sales")
    orders: int | None = Field(description="Null for a role that may not see sales")
    last_sale_at: datetime | None
    loaded: QuantityOut = Field(
        description="Units on the van at the start of the day plus what was loaded since"
    )
    on_hand: QuantityOut = Field(description="Units on the van now")
    stock_left_percent: int | None = Field(
        description="on_hand as a share of loaded. Null when nothing was loaded."
    )
    low_products: int = Field(
        description="Products the van carried today that are now under two of their largest pack"
    )
    loading_since: datetime | None = Field(
        description="When today's first load arrived, if the van has not sold yet"
    )


class CountAmount(ReadSchema):
    count: int
    amount: MoneyOut


class Overdue(CountAmount):
    after_days: int = Field(description="An unpaid order counts as overdue once it is older than this")


class RejectedPayment(ReadSchema):
    id: UUID
    number: str
    customer: CustomerRef
    amount: MoneyOut
    reason: str | None
    rejected_at: datetime | None
    rejected_by: UserRef | None


class LowStock(ReadSchema):
    warehouse: WarehouseRef
    product: ProductRef
    on_hand: QuantityOut
    daily_need: QuantityOut = Field(
        description="Average units leaving this warehouse per day over the last 7 days"
    )


class Attention(ReadSchema):
    rejected_payments: list[RejectedPayment] | None = Field(
        description="Rejected in the last 7 days, newest first"
    )
    payments_waiting: CountAmount | None = Field(description="Collected but not yet confirmed by accounts")
    overdue: Overdue | None = Field(
        description="Customers with an order unpaid for more than `after_days` days, and what is owed on them"
    )
    low_stock: list[LowStock] | None = Field(description="Products in a store below one day's outflow")


class Overview(ReadSchema):
    day: DayFigures | None
    vans: list[VanToday] | None
    attention: Attention


class BookKind(StrEnum):
    ORDER = "order"
    PAYMENT = "payment"
    TRANSFER = "transfer"
    RECEIPT = "receipt"
    ADJUSTMENT = "adjustment"
    OPENING = "opening"


class BookEntry(ReadSchema):
    """One document in the day's book: an order, a payment, or a stock movement."""

    kind: BookKind
    id: UUID = Field(description="The order's or payment's id; for stock, the id its entries share")
    occurred_at: datetime
    number: str | None = Field(
        description="SO- for an order, RC- for a payment, and for stock GR- (a delivery), TR- (a transfer), "
        "AJ- (a correction) or OS- (an opening count)"
    )
    title: str = Field(description="The customer, or the warehouse or warehouses involved")
    customer: CustomerRef | None
    amount: MoneyOut | None = Field(description="Orders and payments")
    quantity: QuantityOut | None = Field(description="Stock movements: units moved, in base units")
    status: str = Field(description="The order's or payment's status; 'recorded' for stock")
    method: PaymentMethod | None
    by: UserRef
