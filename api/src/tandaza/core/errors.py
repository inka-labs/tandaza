"""Every error the API returns has one shape, so a client needs one way to read it:

    {"code": "insufficient_stock", "detail": "Not enough stock of ...", "fields": []}

`code` is for programs, `detail` is a sentence a person can be shown, and `fields` says which inputs
were wrong (dotted paths into the request body, or a query parameter's name), so a form can put each
message beside its field. That covers errors raised on purpose, request validation, and anything the
database refuses.
"""

import logging
from collections.abc import Iterable
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import UniqueConstraint
from sqlalchemy.exc import DataError, IntegrityError
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("tandaza")


class FieldProblem(BaseModel):
    field: str = Field(
        description="Dotted path in the request body, e.g. lines.0.quantity, or a parameter's name"
    )
    message: str
    type: str = Field(description="A stable name for the kind of problem, e.g. missing, already_exists")


class ErrorResponse(BaseModel):
    """The body of every error response."""

    code: str = Field(description="A stable name for the error, for programs")
    detail: str = Field(description="One sentence that can be shown to a person")
    fields: list[FieldProblem] = Field(default_factory=list, description="Which inputs were wrong, if any")


class DomainError(Exception):
    status_code = 400
    code = "invalid"

    def __init__(self, detail: str, *, code: str | None = None, field: str | None = None) -> None:
        super().__init__(detail)
        self.detail = detail
        if code is not None:
            self.code = code
        self.field = field

    def body(self) -> ErrorResponse:
        fields = [FieldProblem(field=self.field, message=self.detail, type=self.code)] if self.field else []
        return ErrorResponse(code=self.code, detail=self.detail, fields=fields)


class NotFoundError(DomainError):
    status_code = 404
    code = "not_found"


class ConflictError(DomainError):
    status_code = 409
    code = "conflict"


class UnauthorizedError(DomainError):
    status_code = 401
    code = "unauthorized"


class ForbiddenError(DomainError):
    status_code = 403
    code = "forbidden"


class UnprocessableError(DomainError):
    status_code = 422
    code = "unprocessable"


# Shown in the published schema on every route, so generated clients know the error body's type.
ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    status: {"model": ErrorResponse, "description": description}
    for status, description in {
        401: "Not signed in, or the token has expired",
        403: "The signed-in user's role does not allow this",
        404: "No such record in this company",
        409: "Conflicts with an existing record",
        422: "The request is understood but something in it is not valid",
    }.items()
}


def _respond(status_code: int, body: ErrorResponse, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(status_code=status_code, content=body.model_dump(), headers=headers)


# --- request validation ------------------------------------------------------------------------------

_LOCATIONS = {"body", "query", "path", "header", "cookie"}


def _plain_message(error: dict[str, Any]) -> str:
    """Pydantic's message, reworded for someone filling in a form."""
    kind: str = error["type"]
    ctx: dict[str, Any] = error.get("ctx") or {}
    match kind:
        case "missing":
            return "This is required."
        case "extra_forbidden":
            return "This field is not recognised."
        case "string_too_short":
            minimum = ctx.get("min_length")
            return "This cannot be empty." if minimum == 1 else f"Use at least {minimum} characters."
        case "string_too_long":
            return f"Use at most {ctx.get('max_length')} characters."
        case "string_pattern_mismatch":
            return "This is not in the expected format."
        case "greater_than":
            return f"Must be more than {ctx.get('gt')}."
        case "greater_than_equal":
            return f"Must be {ctx.get('ge')} or more."
        case "less_than":
            return f"Must be less than {ctx.get('lt')}."
        case "less_than_equal":
            return f"Must be {ctx.get('le')} or less."
        case "decimal_max_places":
            return f"Use at most {ctx.get('decimal_places')} decimal places."
        case "decimal_max_digits" | "decimal_whole_digits":
            return "This number is too large."
        case "decimal_parsing" | "decimal_type" | "float_parsing" | "float_type":
            return "Enter a number."
        case "int_parsing" | "int_type" | "int_from_float":
            return "Enter a whole number."
        case "bool_parsing" | "bool_type":
            return "Must be true or false."
        case "uuid_parsing" | "uuid_type":
            # An empty id in a form is a choice that was not made, and is said the way any other
            # missing value is. Anywhere else it is an id that could not be one.
            blank = error.get("input") in ("", None) and tuple(error["loc"])[:1] == ("body",)
            return "This is required." if blank else "This is not a valid id."
        case "enum" | "literal_error":
            # ctx["expected"] holds the values as code ('bank_transfer') or as Python's own repr of an
            # enum member, neither of which a person should read. The client offers the choices.
            return "Choose one of the options offered."
        case "too_short":
            return "Add at least one."
        case "too_long":
            return f"At most {ctx.get('max_length')} are allowed."
        case "value_error":
            message = str(error["msg"]).removeprefix("Value error, ")
            return message[:1].upper() + message[1:] + ("" if message.endswith(".") else ".")
        case _ if kind.startswith(("date", "time")):
            return "Enter a valid date or time."
        case _:
            return str(error["msg"])


def _validation_body(errors: Iterable[dict[str, Any]]) -> ErrorResponse:
    fields: list[FieldProblem] = []
    general: list[str] = []
    for error in errors:
        location = [str(part) for part in error["loc"]]
        path = ".".join(location[1:] if location and location[0] in _LOCATIONS else location)
        if error["type"] == "json_invalid":
            general.append("The request body is not valid JSON.")
        elif path:
            fields.append(FieldProblem(field=path, message=_plain_message(error), type=error["type"]))
        else:
            general.append(_plain_message(error))
    if general:
        detail = general[0]
    elif len(fields) == 1:
        detail = f"{field_words(fields[0].field)}: {fields[0].message}"
    else:
        detail = "Some values are not valid."
    return ErrorResponse(code="invalid_request", detail=detail, fields=fields)


# --- what the database refused ------------------------------------------------------------------------

_UNIQUE, _NOT_NULL, _FOREIGN_KEY, _CHECK = "23505", "23502", "23503", "23514"


def _words(name: str) -> str:
    return name.removesuffix("_id").replace("_", " ")


def field_words(path: str) -> str:
    """A field's dotted path as a person would name it: `amount` is "Amount", `customer_id` is
    "Customer", `lines.0.quantity` is "Quantity on line 1". For `detail`, which may be shown away from
    the field; `fields` keeps the path itself, for a form to find the field by."""
    parts = path.split(".")
    if parts[-1].isdigit():  # a whole line of a list: `lines.2`
        return f"Line {int(parts[-1]) + 1}"
    name = parts[-1]
    words = _PLAIN_NAMES.get(name) or _words(name).capitalize()
    line = next((part for part in reversed(parts) if part.isdigit()), None)
    return f"{words} on line {int(line) + 1}" if line is not None else words


# Names a person would not guess from the field's own.
_PLAIN_NAMES = {"q": "Search"}


def _singular(plural: str) -> str:
    """territories -> territory, price lists -> price list. The last word is the only one that changes."""
    return plural.removesuffix("ies") + "y" if plural.endswith("ies") else plural.removesuffix("s")


def _duplicate_message(table: str, field: str | None) -> str:
    return f"Another {_singular(_words(table))} already has this {_words(field or 'value')}."


def _unique_rules() -> dict[str, tuple[str, str | None, str | None]]:
    """Every unique constraint and unique index by name: (table, field to blame, custom message).

    The field is the last column that is not `tenant_id`. A constraint can say otherwise in its `info`:
    `"message"` for its own sentence when the general wording would mislead, and `"field"` to name a
    different field, or None when no single input is to blame.
    """
    from tandaza.core.models import Base

    rules: dict[str, tuple[str, str | None, str | None]] = {}

    def add(name: object, table: str, column_names: list[str], info: dict[Any, Any]) -> None:
        columns = [c for c in column_names if c != "tenant_id"]
        if name and columns:
            rules[str(name)] = (table, info["field"] if "field" in info else columns[-1], info.get("message"))

    for table in Base.metadata.tables.values():
        for constraint in table.constraints:
            if isinstance(constraint, UniqueConstraint):
                add(constraint.name, table.name, [c.name for c in constraint.columns], constraint.info)
        for index in table.indexes:
            if index.unique:
                add(index.name, table.name, [c.name for c in index.columns], index.info)
    return rules


def _integrity_body(exc: IntegrityError) -> tuple[int, ErrorResponse]:
    original = exc.orig
    sqlstate = getattr(original, "sqlstate", None)
    diag = getattr(original, "diag", None)
    if sqlstate == _UNIQUE:
        rule = _unique_rules().get(getattr(diag, "constraint_name", None) or "")
        if rule is None:  # a primary key: the client-made id is already taken
            return 409, ErrorResponse(code="conflict", detail="That id is already in use.")
        table, field, custom = rule
        message = custom or _duplicate_message(table, field)
        problems = [FieldProblem(field=field, message=message, type="already_exists")] if field else []
        return 409, ErrorResponse(code="already_exists", detail=message, fields=problems)
    if sqlstate == _NOT_NULL:
        field = getattr(diag, "column_name", None) or ""
        problem = FieldProblem(field=field, message="This is required.", type="missing")
        return 422, ErrorResponse(
            code="invalid_request", detail=f"{field_words(field)}: This is required.", fields=[problem]
        )
    if sqlstate == _FOREIGN_KEY:
        return 422, ErrorResponse(
            code="unknown_reference", detail="This refers to a record that does not exist."
        )
    if sqlstate == _CHECK:
        return 422, ErrorResponse(code="invalid_request", detail="A value is outside the allowed range.")
    return 409, ErrorResponse(code="conflict", detail="This conflicts with an existing record.")


_STATUS_CODES = {404: "not_found", 405: "method_not_allowed", 401: "unauthorized", 403: "forbidden"}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(DomainError)
    async def domain_error(_: Request, exc: DomainError) -> JSONResponse:
        headers = {"WWW-Authenticate": "Bearer"} if isinstance(exc, UnauthorizedError) else None
        return _respond(exc.status_code, exc.body(), headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = list(exc.errors())
        # Every part of an address after the collection is a record's id. One that could not be an id
        # names nothing, so the answer is the one an unknown id gets: a client has a single case to
        # handle for a link that leads nowhere, whether it was mistyped, cut off or out of date.
        if any(tuple(error["loc"])[:1] == ("path",) for error in errors):
            return _respond(404, ErrorResponse(code="not_found", detail="Nothing was found at this address."))
        return _respond(422, _validation_body(errors))

    @app.exception_handler(IntegrityError)
    async def integrity_error(_: Request, exc: IntegrityError) -> JSONResponse:
        # The database's own message stays in the server log; the client gets a plain sentence.
        status_code, body = _integrity_body(exc)
        return _respond(status_code, body)

    @app.exception_handler(DataError)
    async def data_error(_: Request, exc: DataError) -> JSONResponse:
        # A value Postgres cannot hold: too long, too large, or text with a NUL character in it.
        detail = "A value is too long, too large, or contains characters that cannot be stored."
        return _respond(422, ErrorResponse(code="invalid_value", detail=detail))

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        # Raised by the framework itself: an unknown path, a wrong method.
        code = _STATUS_CODES.get(exc.status_code, "error")
        return _respond(
            exc.status_code, ErrorResponse(code=code, detail=str(exc.detail)), dict(exc.headers or {})
        )

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
        body = ErrorResponse(code="server_error", detail="Something went wrong on the server.")
        return _respond(500, body)
