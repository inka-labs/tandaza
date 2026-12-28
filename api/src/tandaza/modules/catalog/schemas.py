from decimal import Decimal
from typing import Annotated, Self
from uuid import UUID

from pydantic import Field, model_validator

from tandaza.core.schemas import (
    Code,
    MoneyOut,
    Name,
    NonNegativeMoney,
    PercentOut,
    QuantityOut,
    ReadSchema,
    Schema,
    decimal_text,
)

_RATE = decimal_text(r"^\d{1,3}(\.\d{1,2})?$", "16.00")
_FACTOR = decimal_text(r"^\d{1,9}(\.\d{1,3})?$", "24")
TaxRate = Annotated[Decimal, *_RATE, Field(ge=0, le=100, max_digits=5, decimal_places=2)]
UnitName = Annotated[str, Field(min_length=1, max_length=50)]
# A pack holds one base unit or more: the base unit is the smallest amount the product is sold in.
UnitFactor = Annotated[Decimal, *_FACTOR, Field(ge=1, max_digits=12, decimal_places=3)]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$", description="ISO 4217 code, e.g. KES")]


class ProductCategoryRef(ReadSchema):
    id: UUID
    name: str


class ProductRef(ReadSchema):
    id: UUID
    sku: str
    name: str


class PriceListRef(ReadSchema):
    id: UUID
    name: str
    currency: str


class ProductCategoryRead(ReadSchema):
    id: UUID
    name: str
    is_active: bool


class ProductCategoryCreate(Schema):
    name: Name


class ProductCategoryUpdate(Schema):
    name: Name | None = None
    is_active: bool | None = None


class ProductUnitRead(ReadSchema):
    id: UUID
    name: str
    factor: QuantityOut
    is_base: bool = Field(
        description="The pack stock is counted in (it holds exactly 1). Every product has one; its "
        "size never changes and it cannot be removed."
    )
    sold: bool = Field(
        description="True once any order has used this pack. From then on its size cannot change and "
        "it cannot be removed; it can still be renamed, and left without a price to stop selling it."
    )


class ProductUnitInput(Schema):
    name: UnitName
    factor: UnitFactor = Field(description="Base units in this pack. Exactly one unit must have factor 1.")


class ProductUnitUpdate(Schema):
    name: UnitName | None = None
    factor: UnitFactor | None = Field(
        default=None,
        description="Base units in this pack. Only while no order uses the pack; the base unit's stays 1.",
    )


class ProductRead(ReadSchema):
    id: UUID
    sku: str
    name: str
    category_id: UUID | None
    category: ProductCategoryRef | None
    tax_rate: PercentOut
    is_active: bool
    units: list[ProductUnitRead]


class ProductCreate(Schema):
    sku: Code
    name: Name
    category_id: UUID | None = None
    tax_rate: TaxRate = Field(default=Decimal("16.00"), description="Percent")
    units: list[ProductUnitInput] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def one_base_unit_and_unique_names(self) -> Self:
        if sum(1 for u in self.units if u.factor == 1) != 1:
            raise ValueError("one pack must be the one stock is counted in, with a size of 1, and only one")
        names = [u.name.lower() for u in self.units]
        if len(set(names)) != len(names):
            raise ValueError("two packs have the same name. Give each its own")
        return self


class ProductUpdate(Schema):
    sku: Code | None = None
    name: Name | None = None
    category_id: UUID | None = None
    tax_rate: TaxRate | None = None
    is_active: bool | None = None


class PriceListRead(ReadSchema):
    id: UUID
    name: str
    currency: str
    is_default: bool
    is_active: bool


class PriceListCreate(Schema):
    name: Name
    currency: Currency = "KES"
    is_default: bool = False


class PriceListUpdate(Schema):
    name: Name | None = None
    is_default: bool | None = None
    is_active: bool | None = None


class PriceRead(ReadSchema):
    product_unit_id: UUID
    product_id: UUID
    sku: str
    product_name: str
    unit_name: str
    factor: QuantityOut = Field(description="Base units in this pack")
    price: MoneyOut | None = Field(description="Null when this pack has no price on the list yet")


class ProductPriceRead(ReadSchema):
    """One pack of a product on one price list."""

    price_list: PriceListRef
    product_unit_id: UUID
    unit_name: str
    factor: QuantityOut = Field(description="Base units in this pack")
    price: MoneyOut | None = Field(description="Null when this pack has no price on the list yet")


class PriceInput(Schema):
    product_unit_id: UUID
    price: NonNegativeMoney


class PricesUpdate(Schema):
    """Set many prices at once. Packs not listed keep the price they have."""

    prices: list[PriceInput] = Field(min_length=1, max_length=1000)
