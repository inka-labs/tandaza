"""Shared building blocks for the plain list / create / read / update resources.

`crud_routes` adds the four routes for one table. Documents with behaviour of their own (orders,
payments, stock) write their routes by hand and use only the helpers.
"""

import inspect
import re
from collections.abc import Callable, Sequence
from datetime import date
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query, Request
from fastapi.dependencies.models import Dependant
from fastapi.dependencies.utils import get_validation_alias
from pydantic import BaseModel
from sqlalchemy import ColumnElement, Select, func, or_, select
from sqlalchemy.orm import InstrumentedAttribute, Session
from sqlalchemy.sql.base import ExecutableOption

from tandaza.core.deps import TenantSession, require
from tandaza.core.errors import NotFoundError, UnprocessableError
from tandaza.core.models import Base
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page

Limit = Annotated[int, Query(ge=1, le=200, description="Page size")]
Offset = Annotated[int, Query(ge=0, le=10_000_000, description="Rows to skip")]
Search = Annotated[str | None, Query(max_length=100, description="Text to search for")]
# Calendar days in filters. The bounds only keep date arithmetic from overflowing on absurd input.
_FIRST_DAY, _LAST_DAY = date(2000, 1, 1), date(2200, 1, 1)
Day = Annotated[date, Query(ge=_FIRST_DAY, le=_LAST_DAY)]
DayFilter = Annotated[date | None, Query(ge=_FIRST_DAY, le=_LAST_DAY)]


def label(model: type[Base]) -> str:
    """A model's name as plain words: PriceList -> 'price list'."""
    return re.sub(r"(?<!^)(?=[A-Z])", " ", model.__name__).lower()


def get_or_404[M: Base](session: Session, model: type[M], item_id: UUID) -> M:
    """The row, if it exists in the current tenant. Other tenants' rows are invisible, so they are 404."""
    obj = session.get(model, item_id)
    if obj is None:
        raise NotFoundError(f"{label(model).capitalize()} not found.")
    return obj


def _models_by_table() -> dict[str, type[Base]]:
    return {m.class_.__tablename__: m.class_ for m in Base.registry.mappers}


def check_references(session: Session, model: type[Base], values: dict[str, Any]) -> None:
    """Make sure every id in `values` that points at another table points at a row in this tenant.

    Foreign keys alone are not enough: Postgres checks them without row-level security, so a guessed id
    from another tenant would be accepted. Reading the row through the session applies the policy.
    """
    targets = _models_by_table()
    for column in model.__table__.columns:
        value = values.get(column.key)
        if value is None:
            continue
        for fk in column.foreign_keys:
            target = targets.get(fk.column.table.name)
            if target is not None and session.get(target, value) is None:
                raise UnprocessableError(
                    f"That {label(target)} does not exist.", code="unknown_reference", field=column.key
                )


def reject_nulls(model: type[Base], values: dict[str, Any]) -> None:
    """Refuse an explicit null for a column the database requires.

    Update schemas make every field optional so a PATCH can send just what changed, which also lets a
    client send `"name": null`. Left alone that reaches the database as a NOT NULL failure.
    """
    columns = model.__table__.columns
    for key, value in values.items():
        if value is None and key in columns and not columns[key].nullable:
            raise UnprocessableError("This cannot be empty.", code="invalid_request", field=key)


def create_row[M: Base](session: Session, model: type[M], payload: BaseModel, **extra: Any) -> M:
    values = {**payload.model_dump(), **extra}
    check_references(session, model, values)
    obj = model(**values)
    session.add(obj)
    session.flush()
    session.refresh(obj)  # pick up what the database filled in or rounded, and the related rows
    return obj


def update_row[M: Base](
    session: Session, obj: M, payload: BaseModel, check: Callable[[M], None] | None = None
) -> M:
    """Apply only the fields the client sent. `check` then sees the whole record as it would be saved,
    for rules about how fields go together that a partial update cannot judge from its own fields."""
    values = payload.model_dump(exclude_unset=True)
    reject_nulls(type(obj), values)
    check_references(session, type(obj), values)
    for key, value in values.items():
        setattr(obj, key, value)
    if check is not None:
        check(obj)
    session.flush()
    session.refresh(obj)
    return obj


def known_query_only(request: Request) -> None:
    """Refuse query parameters the route does not declare.

    Without this a misspelt filter (`?is_actve=false`) is ignored and the caller gets the whole list
    back, believing it was filtered.
    """
    route = request.scope.get("route")
    dependant = getattr(route, "dependant", None)
    if not isinstance(dependant, Dependant):
        return
    known = _QUERY_NAMES.get(id(route))
    if known is None:
        known = _QUERY_NAMES[id(route)] = _declared_query_names(dependant)
    for name in request.query_params:
        if name not in known:
            raise UnprocessableError(
                "This is not a parameter this request accepts.", code="unknown_parameter", field=name
            )


_QUERY_NAMES: dict[int, frozenset[str]] = {}


def _declared_query_names(dependant: Dependant) -> frozenset[str]:
    """Every query parameter a route reads, including those read by its dependencies."""
    names: set[str] = set()
    pending = [dependant]
    while pending:
        current = pending.pop()
        names.update(get_validation_alias(param) for param in current.query_params)
        pending.extend(current.dependencies)
    return frozenset(names)


def paginate[T](session: Session, stmt: Select[T], limit: int, offset: int) -> Page[T]:
    total = session.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    items = session.scalars(stmt.limit(limit).offset(offset)).unique().all()
    return Page(items=list(items), total=total, limit=limit, offset=offset)


def paginate_rows[S: BaseModel](
    session: Session, stmt: Select[*tuple[Any, ...]], schema: type[S], limit: int, offset: int
) -> Page[S]:
    """Like `paginate`, for queries that select columns (joins, sums) instead of whole table rows."""
    total = session.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = session.execute(stmt.limit(limit).offset(offset)).mappings().all()
    return Page(items=[schema.model_validate(dict(r)) for r in rows], total=total, limit=limit, offset=offset)


def search_filter(columns: Sequence[InstrumentedAttribute[Any]], q: str) -> ColumnElement[bool]:
    """Rows where any of `columns` contains `q`, ignoring case. What the user typed is matched
    literally: a %, _ or backslash in it is not a wildcard."""
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return or_(*(c.ilike(f"%{escaped}%", escape="\\") for c in columns))


def _expose_filters(func: Callable[..., Any], filters: Sequence[InstrumentedAttribute[Any]]) -> None:
    """Replace the function's `**params` with one optional query parameter per filter column, typed
    from the column, so FastAPI validates and documents each one."""
    signature = inspect.signature(func)
    parameters = [p for p in signature.parameters.values() if p.kind is not inspect.Parameter.VAR_KEYWORD]
    for column in filters:
        parameters.append(
            inspect.Parameter(
                column.key,
                inspect.Parameter.KEYWORD_ONLY,
                default=None,
                annotation=column.type.python_type | None,
            )
        )
    func.__signature__ = signature.replace(parameters=parameters)  # type: ignore[attr-defined]


def crud_routes[M: Base](
    router: APIRouter,
    path: str,
    *,
    name: str,
    singular: str,
    model: type[M],
    read: type[BaseModel],
    create: type[BaseModel],
    update: type[BaseModel],
    view: Permission,
    manage: Permission,
    search: Sequence[InstrumentedAttribute[Any]] = (),
    order_by: InstrumentedAttribute[Any],
    filters: Sequence[InstrumentedAttribute[Any]] = (),
    load: Sequence[ExecutableOption] = (),
    check: Callable[[M], None] | None = None,
) -> None:
    """Add list, create, read and update routes for `model` under `path`.

    `name` and `singular` (e.g. "territories", "territory") name the operations in the API schema,
    which is what the generated web and mobile clients call them.

    `filters` are id or flag columns a client may filter the list by, e.g. `?region_id=...`. There is
    no delete: rows other records point at are switched off with `is_active` instead.

    `load` names the related rows the read schema embeds (a route's territory, a customer's category),
    so a list fetches them in a few queries instead of one per row.

    `check` is run on a record after an update is applied and before it is saved; see `update_row`.
    """

    def list_items(
        session: TenantSession, q: Search = None, limit: Limit = 50, offset: Offset = 0, **params: Any
    ) -> Any:
        stmt = select(model).options(*load).order_by(order_by, model.__table__.c.id)
        if q and search:
            stmt = stmt.where(search_filter(search, q))
        for key, value in params.items():
            if value is not None:
                stmt = stmt.where(getattr(model, key) == value)
        return paginate(session, stmt, limit, offset)

    _expose_filters(list_items, filters)

    def create_item(payload: create, session: TenantSession) -> Any:  # type: ignore[valid-type]
        return create_row(session, model, payload)

    def read_item(item_id: UUID, session: TenantSession) -> Any:
        return get_or_404(session, model, item_id)

    def update_item(item_id: UUID, payload: update, session: TenantSession) -> Any:  # type: ignore[valid-type]
        return update_row(session, get_or_404(session, model, item_id), payload, check)

    page_model: Any = Page[read]  # type: ignore[valid-type]
    router.add_api_route(
        path,
        list_items,
        methods=["GET"],
        response_model=page_model,
        dependencies=[require(view)],
        operation_id=f"list_{name}",
        summary=f"List {name.replace('_', ' ')}",
    )
    router.add_api_route(
        path,
        create_item,
        methods=["POST"],
        response_model=read,
        status_code=201,
        dependencies=[require(manage)],
        operation_id=f"create_{singular}",
        summary=f"Create a {singular.replace('_', ' ')}",
    )
    router.add_api_route(
        f"{path}/{{item_id}}",
        read_item,
        methods=["GET"],
        response_model=read,
        dependencies=[require(view)],
        operation_id=f"read_{singular}",
        summary=f"Read a {singular.replace('_', ' ')}",
    )
    router.add_api_route(
        f"{path}/{{item_id}}",
        update_item,
        methods=["PATCH"],
        response_model=read,
        dependencies=[require(manage)],
        operation_id=f"update_{singular}",
        summary=f"Update a {singular.replace('_', ' ')}",
    )
