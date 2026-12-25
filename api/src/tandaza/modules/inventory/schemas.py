from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, Field, model_validator

from tandaza.core.schemas import Code, Name, PositiveQuantity, QuantityOut, ReadSchema, Schema, SignedQuantity
from tandaza.modules.inventory.models import StockEntryType, WarehouseKind

Note = Annotated[str, Field(max_length=500)]


class WarehouseRead(ReadSchema):
    id: UUID
    code: str
    name: str
    kind: WarehouseKind
    assigned_user_id: UUID | None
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
    product_id: UUID
    quantity: QuantityOut
    entry_type: StockEntryType
    reference_type: str | None
    reference_id: UUID | None
    note: str | None
    occurred_at: datetime
    created_by: UUID


class StockEntryCreate(Schema):
    """Stock recorded by hand: an opening count, goods received, or a correction."""

    id: UUID | None = Field(default=None, description="Supply your own id to make a retry safe.")
    warehouse_id: UUID
    product_id: UUID
    product_unit_id: UUID | None = Field(
        default=None, description="The pack the quantity is counted in. Omit for the base unit."
    )
    quantity: SignedQuantity = Field(description="Positive adds stock. Only an adjustment may be negative.")
    entry_type: Literal[StockEntryType.OPENING, StockEntryType.RECEIPT, StockEntryType.ADJUSTMENT]
    note: Note | None = None
    occurred_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def sign_matches_type(self) -> Self:
        if self.quantity == 0:
            raise ValueError("quantity cannot be zero")
        if self.quantity < 0 and self.entry_type != StockEntryType.ADJUSTMENT:
            raise ValueError("only an adjustment can remove stock")
        return self


class TransferLine(Schema):
    product_id: UUID
    quantity: PositiveQuantity = Field(description="In the product's base unit")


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
            raise ValueError("each product may appear on one line only")
        return self


class TransferRead(ReadSchema):
    id: UUID
    entries: list[StockEntryRead]


class StockBalanceRead(ReadSchema):
    warehouse_id: UUID
    warehouse_name: str
    product_id: UUID
    sku: str
    product_name: str
    quantity: QuantityOut


class StockMovementRead(ReadSchema):
    """Per product and warehouse over a period: opening + received - issued = closing."""

    warehouse_id: UUID
    warehouse_name: str
    product_id: UUID
    sku: str
    product_name: str
    opening: QuantityOut
    received: QuantityOut
    issued: QuantityOut
    closing: QuantityOut
