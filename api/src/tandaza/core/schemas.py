"""Base classes for every request and response body.

`extra="forbid"` means a misspelt or unknown field is rejected with a message naming it, instead of
being silently dropped. Money and quantities are Decimal and travel as strings in JSON, so no client
rounds them through a float.
"""

import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    PlainSerializer,
    WithJsonSchema,
)
from pydantic_core import PydanticCustomError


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


# --- decimals in requests ------------------------------------------------------------------------------
#
# Money, quantities and rates are sent as text ("12.50"), never as JSON numbers. A JSON number has
# usually been through a float on its way here, and 0.1 + 0.2 is not 0.3 in a float. The published
# schema says so with a pattern, which is also what lets clients check a field before sending it.


def _too_many_places(text: str, pattern: str) -> int | None:
    """How many decimal places the pattern allows, when `text` is a number with more than that; None
    when it is not a number at all, or wrong in some other way."""
    # The places allowed are in the pattern's decimal part, written `\.\d{1,N}`.
    allowed = re.search(r"\\\.\\d\{1,(\d+)\}", pattern)
    if not allowed or not re.fullmatch(r"-?\d+\.\d+", text):
        return None
    places = int(allowed.group(1))
    return places if len(text.split(".")[1]) > places else None


def _as_text(pattern: str, example: str) -> BeforeValidator:
    compiled = re.compile(pattern)

    def check(value: Any) -> Any:
        if isinstance(value, Decimal):  # built in our own code, not parsed from a request
            return value
        if not isinstance(value, str):
            raise PydanticCustomError("decimal_text", f'Send this as text, for example "{example}".')
        if not compiled.fullmatch(value.strip()):
            places = _too_many_places(value.strip(), pattern)
            if places is not None:
                raise PydanticCustomError("decimal_places", f"Use at most {places} decimal places.")
            raise PydanticCustomError("decimal_format", f"Enter a number like {example}.")
        return value

    return BeforeValidator(check)


def _text_schema(pattern: str, example: str) -> WithJsonSchema:
    return WithJsonSchema({"type": "string", "pattern": pattern, "examples": [example]}, mode="validation")


def decimal_text(pattern: str, example: str) -> tuple[BeforeValidator, WithJsonSchema]:
    """The two annotations that make a Decimal field accept text only and say so in the schema."""
    return _as_text(pattern, example), _text_schema(pattern, example)


_MONEY = decimal_text(r"^\d{1,12}(\.\d{1,2})?$", "12.50")
_QUANTITY = decimal_text(r"^\d{1,11}(\.\d{1,3})?$", "24")
_SIGNED_QUANTITY = decimal_text(r"^-?\d{1,11}(\.\d{1,3})?$", "-2")

PositiveMoney = Annotated[Decimal, *_MONEY, Field(gt=0, max_digits=14, decimal_places=2)]
NonNegativeMoney = Annotated[Decimal, *_MONEY, Field(ge=0, max_digits=14, decimal_places=2)]
PositiveQuantity = Annotated[Decimal, *_QUANTITY, Field(gt=0, max_digits=14, decimal_places=3)]
SignedQuantity = Annotated[Decimal, *_SIGNED_QUANTITY, Field(max_digits=14, decimal_places=3)]

# The largest values the money and quantity columns hold. Anything worked out from inputs (a line
# total, a quantity in base units) is checked against these before it reaches the database.
MAX_MONEY = Decimal("999999999999.99")
MAX_QUANTITY = Decimal("99999999999.999")


# --- decimals in responses -----------------------------------------------------------------------------


def _fixed(places: str) -> PlainSerializer:
    step = Decimal(places)
    return PlainSerializer(lambda value: str(value.quantize(step)), return_type=str, when_used="json")


# Each always prints the same number of decimal places ("0.00", never "0" or "0.0"), so clients can
# rely on the format whichever code path produced the value.
MoneyOut = Annotated[Decimal, _fixed("0.01")]
PercentOut = Annotated[Decimal, _fixed("0.01")]
QuantityOut = Annotated[Decimal, _fixed("0.001")]


# --- times ---------------------------------------------------------------------------------------------

# A phone can upload a sale long after it happened, but not for ever: beyond this the books for that
# period are taken as closed.
OLDEST_UPLOAD = timedelta(days=60)


def _plausible_time(value: datetime) -> datetime:
    now = datetime.now(UTC)
    if value > now + timedelta(minutes=5):  # five minutes of slack for a phone whose clock runs fast
        raise ValueError("this time is in the future")
    if value < now - OLDEST_UPLOAD:
        raise ValueError(f"this is more than {OLDEST_UPLOAD.days} days ago, which is too old to record")
    return value


# When something happened in the field.
HappenedAt = Annotated[AwareDatetime, AfterValidator(_plausible_time)]
