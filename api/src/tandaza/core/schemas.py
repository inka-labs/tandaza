"""Base classes for every request and response body.

`extra="forbid"` means a misspelt or unknown field is rejected with a message naming it, instead of
being silently dropped. Money and quantities are Decimal and travel as strings in JSON, so no client
rounds them through a float.
"""

from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer


class Schema(BaseModel):
    """Request bodies."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ReadSchema(BaseModel):
    """Response bodies, built straight from database rows."""

    model_config = ConfigDict(from_attributes=True)


class Page[T](BaseModel):
    """One page of a list, with the total so clients can page on the server."""

    items: list[T]
    total: int
    limit: int
    offset: int


Name = Annotated[str, Field(min_length=1, max_length=200)]
Code = Annotated[str, Field(min_length=1, max_length=50)]
MoneyAmount = Annotated[Decimal, Field(max_digits=14, decimal_places=2)]
PositiveMoney = Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=2)]
NonNegativeMoney = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
PositiveQuantity = Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=3)]
SignedQuantity = Annotated[Decimal, Field(max_digits=14, decimal_places=3)]


def _fixed(places: str) -> PlainSerializer:
    step = Decimal(places)
    return PlainSerializer(lambda value: str(value.quantize(step)), return_type=str, when_used="json")


# Response types. Each always prints the same number of decimal places ("0.00", never "0" or "0.0"),
# so clients can rely on the format whichever code path produced the value.
MoneyOut = Annotated[Decimal, _fixed("0.01")]
PercentOut = Annotated[Decimal, _fixed("0.01")]
QuantityOut = Annotated[Decimal, _fixed("0.001")]
