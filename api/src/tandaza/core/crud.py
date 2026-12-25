"""Shared building blocks for the plain list / create / read / update resources.

`crud_routes` adds the four routes for one table. Documents with behaviour of their own (orders,
payments, stock) write their routes by hand and use only the helpers.
"""

import inspect
from collections.abc import Callable, Sequence
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import ColumnElement, Select, func, or_, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from tandaza.core.deps import TenantSession, require
from tandaza.core.errors import NotFoundError, UnprocessableError
from tandaza.core.models import Base
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page

Limit = Annotated[int, Query(ge=1, le=200, description="Page size")]
Offset = Annotated[int, Query(ge=0, description="Rows to skip")]
Search = Annotated[str | None, Query(max_length=100, description="Text to search for")]


def _label(model: type[Base]) -> str:
    return model.__name__


def get_or_404[M: Base](session: Session, model: type[M], item_id: UUID) -> M:
    """The row, if it exists in the current tenant. Other tenants' rows are invisible, so they are 404."""
    obj = session.get(model, item_id)
    if obj is None:
        raise NotFoundError(f"{_label(model)} not found.")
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
                raise UnprocessableError(f"{column.key}: no such {_label(target)}.", code="unknown_reference")


def create_row[M: Base](session: Session, model: type[M], payload: BaseModel, **extra: Any) -> M:
    values = {**payload.model_dump(), **extra}
    check_references(session, model, values)
    obj = model(**values)
    session.add(obj)
    session.flush()
    session.refresh(obj)  # pick up values the database filled in or rounded
    return obj


def update_row[M: Base](session: Session, obj: M, payload: BaseModel) -> M:
    """Apply only the fields the client sent."""
    values = payload.model_dump(exclude_unset=True)
    check_references(session, type(obj), values)
    for key, value in values.items():
        setattr(obj, key, value)
    session.flush()
    session.refresh(obj)
    return obj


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
    pattern = f"%{q.replace('%', r'\%').replace('_', r'\_')}%"
    return or_(*(c.ilike(pattern) for c in columns))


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
) -> None:
    """Add list, create, read and update routes for `model` under `path`.

    `name` and `singular` (e.g. "territories", "territory") name the operations in the API schema,
    which is what the generated web and mobile clients call them.

    `filters` are id or flag columns a client may filter the list by, e.g. `?region_id=...`. There is
    no delete: rows other records point at are switched off with `is_active` instead.
    """

    def list_items(
        session: TenantSession, q: Search = None, limit: Limit = 50, offset: Offset = 0, **params: Any
    ) -> Any:
        stmt = select(model).order_by(order_by)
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
        return update_row(session, get_or_404(session, model, item_id), payload)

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
