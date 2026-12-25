from datetime import datetime
from typing import Annotated, Self
from uuid import UUID

from pydantic import AwareDatetime, Field, model_validator

from tandaza.core.schemas import MoneyOut, PercentOut, PositiveQuantity, QuantityOut, ReadSchema, Schema
from tandaza.modules.sales.models import OrderStatus

Note = Annotated[str, Field(max_length=500)]


class OrderLineInput(Schema):
    product_unit_id: UUID = Field(description="The pack being sold, which also identifies the product")
    quantity: PositiveQuantity = Field(description="Number of packs")


class OrderCreate(Schema):
    """A new order. Prices and tax are taken from the price list on the server, never from the client."""

    id: UUID | None = Field(
        default=None,
        description="Supply your own id (field devices do) so that uploading an order twice is harmless.",
    )
    customer_id: UUID
    warehouse_id: UUID = Field(description="The warehouse or van the goods are sold from")
    price_list_id: UUID | None = Field(
        default=None, description="Defaults to the customer's price list, then the company's default one."
    )
    lines: list[OrderLineInput] = Field(min_length=1, max_length=200)
    note: Note | None = None
    ordered_at: AwareDatetime | None = Field(
        default=None, description="When the sale happened. Defaults to now."
    )
    confirm: bool = Field(default=False, description="Confirm in the same request, as a van sale does.")

    @model_validator(mode="after")
    def one_line_per_pack(self) -> Self:
        packs = [line.product_unit_id for line in self.lines]
        if len(set(packs)) != len(packs):
            raise ValueError("each pack may appear on one line only; add the quantities together")
        return self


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
    warehouse_id: UUID
    rep_id: UUID
    price_list_id: UUID
    status: OrderStatus
    ordered_at: datetime
    confirmed_at: datetime | None
    subtotal: MoneyOut
    tax_total: MoneyOut
    total: MoneyOut
    note: str | None


class OrderRead(OrderSummary):
    lines: list[OrderLineRead]
