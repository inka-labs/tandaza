from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import Field, ValidationInfo, field_validator, model_validator
from pydantic_core import PydanticCustomError

from tandaza.core.schemas import (
    Code,
    HappenedAt,
    Name,
    PositiveQuantity,
    QuantityOut,
    ReadSchema,
    Schema,
    SignedQuantity,
)
from tandaza.modules.catalog.schemas import ProductRef
from tandaza.modules.inventory.models import StockEntryType, WarehouseKind
from tandaza.modules.org.schemas import UserRef

Note = Annotated[str, Field(max_length=500)]


class WarehouseRef(ReadSchema):
    id: UUID
    code: str
    name: str
    kind: WarehouseKind


class WarehouseRead(ReadSchema):
    id: UUID
    code: str
    name: str
    kind: WarehouseKind
    assigned_user_id: UUID | None
    assigned_user: UserRef | None
    is_active: bool


class WarehouseCreate(Schema):
    code: Code
    name: Name
    kind: WarehouseKind = WarehouseKind.WAREHOUSE
    assigned_user_id: UUID | None = None


class WarehouseUpdate(Schema):
    code: Code | None = None
    name: Name | None = None
    assigned_user_id: UUID | None = None
    is_active: bool | None = None


class StockEntryRead(ReadSchema):
    id: UUID
    warehouse_id: UUID
    warehouse: WarehouseRef
    product_id: UUID
    product: ProductRef
    quantity: QuantityOut = Field(description="In the product's base unit. Positive in, negative out.")
    entry_type: StockEntryType
    base_unit: str = Field(description="What the quantity is counted in, e.g. Packet")
    reference_type: str = Field(description="What caused it: order, transfer or manual")
    reference_id: UUID
    reference_number: str | None = Field(
        description="The order's number, e.g. SO-000127, when the entry came from a sale; otherwise null"
    )
    document_number: str | None = Field(
        description="The stock document's own number: GR- for a delivery, TR- for a transfer, AJ- for a "
        "correction, OS- for an opening count. The same on every entry of the document. Null for an "
        "entry that came from a sale, whose document is the order."
    )
    note: str | None
    occurred_at: datetime
    created_by_id: UUID
    created_by: UserRef


class StockEntryCreate(Schema):
    """Stock recorded by hand: an opening count, goods received, or a correction."""

    id: UUID | None = Field(default=None, description="Supply your own id to make a retry safe.")
    warehouse_id: UUID
    product_id: UUID
    product_unit_id: UUID | None = Field(
        default=None, description="The pack the quantity is counted in. Omit for the base unit."
    )
    direction: Literal["in", "out"] | None = Field(
        default=None,
        description="Whether the quantity is put in or taken out, for a client that asks the two "
        "separately: send the quantity without a sign and say which here. Leave it out to say the "
        "same with the quantity's own sign.",
    )
    quantity: SignedQuantity = Field(description="Positive adds stock. Only an adjustment may be negative.")
    entry_type: Literal[StockEntryType.OPENING, StockEntryType.RECEIPT, StockEntryType.ADJUSTMENT]
    note: Note | None = None
    occurred_at: HappenedAt | None = None

    @field_validator("quantity")
    @classmethod
    def one_way_to_say_out(cls, quantity: Decimal, info: ValidationInfo) -> Decimal:
        # `direction` is declared above `quantity`, so it has been read by now.
        if info.data.get("direction") is not None and quantity < 0:
            raise PydanticCustomError("signed_with_direction", "Write the quantity without a minus sign.")
        return quantity

    @model_validator(mode="after")
    def sign_matches_type(self) -> Self:
        if self.quantity == 0:
            raise ValueError("quantity cannot be zero")
        if self.direction == "out":
            self.quantity = -self.quantity
        if self.quantity < 0 and self.entry_type != StockEntryType.ADJUSTMENT:
            raise ValueError("only an adjustment can remove stock")
        return self


class ReceiptLine(Schema):
    product_id: UUID
    product_unit_id: UUID | None = Field(
        default=None, description="The pack the quantity is counted in. Omit for the base unit."
    )
    quantity: PositiveQuantity


class StockReceipt(Schema):
    """A delivery: several products received into one warehouse as one document."""

    id: UUID | None = Field(default=None, description="Supply your own id to make a retry safe.")
    warehouse_id: UUID
    occurred_at: HappenedAt | None = None
    note: Note | None = None
    lines: list[ReceiptLine] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def one_line_per_product(self) -> Self:
        products = [line.product_id for line in self.lines]
        if len(set(products)) != len(products):
            raise ValueError("each product may appear on one line only. Add the quantities together")
        return self


class TransferLine(Schema):
    product_id: UUID
    product_unit_id: UUID | None = Field(
        default=None, description="The pack the quantity is counted in. Omit for the base unit."
    )
    quantity: PositiveQuantity


class TransferCreate(Schema):
    """Move stock between two warehouses, e.g. loading a van from the main store."""

    id: UUID | None = Field(default=None, description="Supply your own id to make a retry safe.")
    from_warehouse_id: UUID
    to_warehouse_id: UUID
    lines: list[TransferLine] = Field(min_length=1, max_length=500)
    note: Note | None = None

    @model_validator(mode="after")
    def check_lines(self) -> Self:
        if self.from_warehouse_id == self.to_warehouse_id:
            raise ValueError("the two warehouses must be different")
        products = [line.product_id for line in self.lines]
        if len(set(products)) != len(products):
            raise ValueError("each product may appear on one line only. Add the quantities together")
        return self


class TransferRead(ReadSchema):
    id: UUID
    number: str = Field(description="The transfer's number, e.g. TR-000034")
    entries: list[StockEntryRead]


class StockBalanceRead(ReadSchema):
    warehouse_id: UUID
    warehouse_name: str
    product_id: UUID
    sku: str
    product_name: str
    quantity: QuantityOut = Field(description="On hand, in the base unit")
    low: bool = Field(
        description=(
            "Running low, by the rule the home screen uses. Only for an active warehouse. In a warehouse "
            "(kind warehouse): something left it in the last 7 days and what is on hand is below one day's "
            "average outflow (a seventh of the last 7 days' outflow). On a van: some is on board but less "
            "than two of the product's largest pack (the base unit if it has no larger pack). The home "
            "screen's van count also needs the van to have carried the product today; this list has no "
            "'today', so it judges the stock as it stands now."
        )
    )
    base_unit: str = Field(description="What the quantity is counted in, e.g. Packet")
    pack_unit: str | None = Field(description="The product's largest pack, e.g. Carton, if it has one")
    pack_factor: QuantityOut | None = Field(description="Base units in that pack")
    whole_packs: int | None = Field(description="How many whole packs of that size the quantity makes")
    loose: QuantityOut | None = Field(description="Base units left over after the whole packs")


class StockMovementRead(ReadSchema):
    """Per product and warehouse over a period: opening + received - issued = closing."""

    warehouse_id: UUID
    warehouse_name: str
    product_id: UUID
    sku: str
    product_name: str
    base_unit: str
    opening: QuantityOut
    received: QuantityOut
    issued: QuantityOut
    closing: QuantityOut
