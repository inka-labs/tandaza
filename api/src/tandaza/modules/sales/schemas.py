from datetime import datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import Field, model_validator

from tandaza.core.schemas import (
    HappenedAt,
    MoneyOut,
    Page,
    PercentOut,
    PositiveQuantity,
    QuantityOut,
    ReadSchema,
    Schema,
)
from tandaza.modules.catalog.schemas import PriceListRef
from tandaza.modules.customers.schemas import CustomerRef
from tandaza.modules.inventory.schemas import WarehouseRef
from tandaza.modules.org.schemas import UserRef
from tandaza.modules.sales.models import OrderStatus

Note = Annotated[str, Field(max_length=500)]


class OrderRef(ReadSchema):
    id: UUID
    number: str


class OrderLineInput(Schema):
    product_unit_id: UUID = Field(description="The pack being sold, which also identifies the product")
    quantity: PositiveQuantity = Field(description="Number of packs")


class OrderDraft(Schema):
    """What is being sold, to whom and from where. Prices and tax are never part of it: the server
    takes them from the price list."""

    customer_id: UUID
    warehouse_id: UUID = Field(description="The warehouse or van the goods are sold from")
    price_list_id: UUID | None = Field(
        default=None, description="Defaults to the customer's price list, then the company's default one."
    )
    lines: list[OrderLineInput] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def one_line_per_pack(self) -> Self:
        packs = [line.product_unit_id for line in self.lines]
        if len(set(packs)) != len(packs):
            raise ValueError("each pack may appear on one line only; add the quantities together")
        return self


class OrderCreate(OrderDraft):
    """A new order."""

    id: UUID | None = Field(
        default=None,
        description="Supply your own id (field devices do) so that uploading an order twice is harmless.",
    )
    note: Note | None = None
    ordered_at: HappenedAt | None = Field(
        default=None, description="When the sale happened. Defaults to now."
    )
    confirm: bool = Field(default=False, description="Confirm in the same request, as a van sale does.")
    rep_id: UUID | None = Field(
        default=None,
        description="Who the sale is credited to. Defaults to whoever is signed in.",
    )


class OrderLineRead(ReadSchema):
    id: UUID
    product_id: UUID
    product_unit_id: UUID
    product_name: str
    unit_name: str
    quantity: QuantityOut
    base_quantity: QuantityOut
    unit_price: MoneyOut
    tax_rate: PercentOut
    subtotal: MoneyOut
    tax: MoneyOut
    total: MoneyOut


class OrderSummary(ReadSchema):
    id: UUID
    number: str
    customer_id: UUID
    customer: CustomerRef
    warehouse_id: UUID
    warehouse: WarehouseRef
    rep_id: UUID
    rep: UserRef
    created_by: UserRef = Field(
        description="Who keyed the order in, which may not be the rep it is credited to"
    )
    price_list_id: UUID
    price_list: PriceListRef
    status: OrderStatus
    ordered_at: datetime
    confirmed_at: datetime | None
    confirmed_by: UserRef | None
    cancelled_at: datetime | None
    cancelled_by: UserRef | None
    subtotal: MoneyOut
    tax_total: MoneyOut
    total: MoneyOut
    paid: MoneyOut = Field(description="What payments that are not rejected have set against the order")
    outstanding: MoneyOut | None = Field(
        description="Total minus paid for a confirmed order; null for a draft or a cancelled one"
    )
    settled: bool = Field(
        description="A confirmed order with nothing left to pay. False for a draft or a cancelled one."
    )
    note: str | None


class OrderRead(OrderSummary):
    lines: list[OrderLineRead]


class OrderTotals(ReadSchema):
    """Sums over the confirmed orders that match the filters, across every page."""

    orders: int = Field(description="How many confirmed orders match the filters")
    subtotal: MoneyOut
    tax_total: MoneyOut
    total: MoneyOut
    paid: MoneyOut
    outstanding: MoneyOut


class OrderPage(Page[OrderSummary]):
    totals: OrderTotals | None = Field(
        description="Over the confirmed orders matching the filters, across every page, not only this "
        "one. Drafts and cancelled orders are not in them. Without the view-all permission, over the "
        "user's own orders only. Null when no confirmed order matches, so there is nothing to add up: "
        "a screen shows the sums whenever they are given and never has to look at the count."
    )


# --- pricing an order before it is saved ---------------------------------------------------------------


class QuoteLine(ReadSchema):
    product_id: UUID
    product_unit_id: UUID
    product_name: str
    unit_name: str
    quantity: QuantityOut
    base_quantity: QuantityOut
    unit_price: MoneyOut
    tax_rate: PercentOut
    subtotal: MoneyOut
    tax: MoneyOut
    total: MoneyOut


class QuoteStock(ReadSchema):
    """Whether the warehouse can cover one product, across every line that sells it."""

    product_id: UUID
    product_name: str
    base_unit: str = Field(description="What the quantities are counted in, e.g. Packet")
    on_hand: QuantityOut = Field(description="In the base unit")
    needed: QuantityOut = Field(description="In the base unit")
    enough: bool


class OrderQuote(ReadSchema):
    """What an order would come to, and whether the stock is there, without saving anything."""

    price_list: PriceListRef
    lines: list[QuoteLine]
    stock: list[QuoteStock]
    subtotal: MoneyOut
    tax_total: MoneyOut
    total: MoneyOut
    can_confirm: bool = Field(description="True when the warehouse holds enough of every product")


class SellableItem(ReadSchema):
    """One pack that can be put on an order: its price for this customer and what the warehouse holds."""

    product_unit_id: UUID
    product_id: UUID
    sku: str
    product_name: str
    unit_name: str
    factor: QuantityOut = Field(description="Base units in this pack")
    price: MoneyOut = Field(description="Per pack, excluding tax")
    tax_rate: PercentOut
    base_unit: str = Field(description="The product's base unit, which on_hand is counted in, e.g. Packet")
    on_hand: QuantityOut = Field(description="What the warehouse holds of the product, in the base unit")
    packs_available: int = Field(description="Whole packs of this size the warehouse can supply")
