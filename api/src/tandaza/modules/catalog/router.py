from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import exists, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, selectinload

from tandaza.core.crud import (
    Limit,
    Offset,
    Search,
    check_references,
    crud_routes,
    get_or_404,
    paginate,
    paginate_rows,
    reject_nulls,
    search_filter,
    update_row,
)
from tandaza.core.deps import TenantSession, require
from tandaza.core.errors import ConflictError, NotFoundError, UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.core.schemas import Page
from tandaza.modules.catalog import schemas as s
from tandaza.modules.catalog.models import PriceList, PriceListItem, Product, ProductCategory, ProductUnit
from tandaza.modules.sales.models import OrderLine

router = APIRouter(prefix="/catalog", tags=["catalog"])

VIEW = [require(Permission.CATALOG_VIEW)]
MANAGE = [require(Permission.CATALOG_MANAGE)]

crud_routes(
    router,
    "/categories",
    name="product_categories",
    singular="product_category",
    model=ProductCategory,
    read=s.ProductCategoryRead,
    create=s.ProductCategoryCreate,
    update=s.ProductCategoryUpdate,
    view=Permission.CATALOG_VIEW,
    manage=Permission.CATALOG_MANAGE,
    search=[ProductCategory.name],
    order_by=ProductCategory.name,
    filters=[ProductCategory.is_active],
)

# --- products ----------------------------------------------------------------------------------------


@router.get("/products", response_model=Page[s.ProductRead], dependencies=VIEW, operation_id="list_products")
def list_products(
    session: TenantSession,
    q: Search = None,
    category_id: UUID | None = None,
    is_active: bool | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    stmt = select(Product).options(selectinload(Product.category)).order_by(Product.name, Product.id)
    if q:
        stmt = stmt.where(search_filter([Product.name, Product.sku], q))
    if category_id is not None:
        stmt = stmt.where(Product.category_id == category_id)
    if is_active is not None:
        stmt = stmt.where(Product.is_active == is_active)
    return paginate(session, stmt, limit, offset)


@router.post(
    "/products",
    response_model=s.ProductRead,
    status_code=201,
    dependencies=MANAGE,
    operation_id="create_product",
)
def create_product(payload: s.ProductCreate, session: TenantSession) -> Any:
    values = payload.model_dump(exclude={"units"})
    check_references(session, Product, values)
    product = Product(**values, units=[ProductUnit(name=u.name, factor=u.factor) for u in payload.units])
    session.add(product)
    session.flush()
    return product


@router.get(
    "/products/{product_id}", response_model=s.ProductRead, dependencies=VIEW, operation_id="read_product"
)
def read_product(product_id: UUID, session: TenantSession) -> Any:
    return get_or_404(session, Product, product_id)


@router.patch(
    "/products/{product_id}", response_model=s.ProductRead, dependencies=MANAGE, operation_id="update_product"
)
def update_product(product_id: UUID, payload: s.ProductUpdate, session: TenantSession) -> Any:
    return update_row(session, get_or_404(session, Product, product_id), payload)


@router.post(
    "/products/{product_id}/units",
    response_model=s.ProductRead,
    status_code=201,
    dependencies=MANAGE,
    operation_id="add_product_unit",
)
def add_product_unit(product_id: UUID, payload: s.ProductUnitInput, session: TenantSession) -> Any:
    """Add a pack size. A pack's factor is fixed once created, because stock records depend on it."""
    product = get_or_404(session, Product, product_id)
    if payload.factor == 1:
        raise UnprocessableError("This product already has the pack stock is counted in.")
    if any(u.name.lower() == payload.name.lower() for u in product.units):
        raise UnprocessableError(f"This product already has a pack called {payload.name}.")
    product.units.append(ProductUnit(name=payload.name, factor=payload.factor))
    session.flush()
    session.refresh(product)
    return product


def _own_unit(session: Session, product: Product, unit_id: UUID) -> ProductUnit:
    """One of this product's packs. A pack of another product, or another company, is simply not found."""
    unit = session.get(ProductUnit, unit_id)
    if unit is None or unit.product_id != product.id:
        raise NotFoundError("Product unit not found.")
    return unit


def _has_been_sold(session: Session, unit: ProductUnit) -> bool:
    return bool(session.scalar(select(exists().where(OrderLine.product_unit_id == unit.id))))


@router.patch(
    "/products/{product_id}/units/{unit_id}",
    response_model=s.ProductRead,
    dependencies=MANAGE,
    operation_id="update_product_unit",
)
def update_product_unit(
    product_id: UUID, unit_id: UUID, payload: s.ProductUnitUpdate, session: TenantSession
) -> Any:
    """Rename a pack or change its size. The size can change only while no order has sold the pack."""
    product = get_or_404(session, Product, product_id)
    unit = _own_unit(session, product, unit_id)
    values = payload.model_dump(exclude_unset=True)
    reject_nulls(ProductUnit, values)
    if (name := values.get("name")) is not None and any(
        u.id != unit.id and u.name.lower() == name.lower() for u in product.units
    ):
        raise UnprocessableError(
            f"This product already has a pack called {name}.", code="duplicate_unit", field="name"
        )
    if (factor := values.get("factor")) is not None and factor != unit.factor:
        if unit.factor == 1:
            raise UnprocessableError(
                "The pack stock is counted in always holds 1.", code="base_unit", field="factor"
            )
        if factor == 1:
            raise UnprocessableError(
                "This product already has the pack stock is counted in.", code="base_unit", field="factor"
            )
        if _has_been_sold(session, unit):
            raise ConflictError("This pack has been sold, so its size cannot change.", code="unit_in_use")
    for key, value in values.items():
        setattr(unit, key, value)
    session.flush()
    session.refresh(product)
    return product


@router.delete(
    "/products/{product_id}/units/{unit_id}",
    status_code=204,
    dependencies=MANAGE,
    operation_id="remove_product_unit",
)
def remove_product_unit(product_id: UUID, unit_id: UUID, session: TenantSession) -> None:
    """Remove a pack that has never been sold; its prices go with it (the database cascades). The base
    unit cannot be removed."""
    product = get_or_404(session, Product, product_id)
    unit = _own_unit(session, product, unit_id)
    if unit.factor == 1:
        raise ConflictError("The pack stock is counted in cannot be removed.", code="base_unit")
    if _has_been_sold(session, unit):
        raise ConflictError(
            "This pack has been sold, so it stays. Remove its prices to stop selling it.", code="unit_in_use"
        )
    product.units.remove(unit)
    session.flush()


@router.get(
    "/products/{product_id}/prices",
    response_model=list[s.ProductPriceRead],
    dependencies=VIEW,
    operation_id="list_product_prices",
)
def list_product_prices(product_id: UUID, session: TenantSession) -> Any:
    """The product's price on every active price list, pack by pack; null where a pack has no price."""
    get_or_404(session, Product, product_id)
    rows = session.execute(
        select(PriceList, ProductUnit.id, ProductUnit.name, ProductUnit.factor, PriceListItem.price)
        .select_from(PriceList)
        .join(ProductUnit, ProductUnit.product_id == product_id)
        .outerjoin(
            PriceListItem,
            (PriceListItem.price_list_id == PriceList.id) & (PriceListItem.product_unit_id == ProductUnit.id),
        )
        .where(PriceList.is_active)
        .order_by(PriceList.name, ProductUnit.factor, ProductUnit.id)
    ).all()
    return [
        s.ProductPriceRead(
            price_list=s.PriceListRef.model_validate(price_list),
            product_unit_id=unit_id,
            unit_name=unit_name,
            factor=factor,
            price=price,
        )
        for price_list, unit_id, unit_name, factor, price in rows
    ]


# --- price lists -------------------------------------------------------------------------------------


def _clear_default(session: Session) -> None:
    """Only one price list can be the default, so the current one gives it up first."""
    session.execute(update(PriceList).where(PriceList.is_default).values(is_default=False))


@router.get(
    "/price-lists", response_model=list[s.PriceListRead], dependencies=VIEW, operation_id="list_price_lists"
)
def list_price_lists(session: TenantSession, q: Search = None, is_active: bool | None = None) -> Any:
    stmt = select(PriceList).order_by(PriceList.name, PriceList.id)
    if q:
        stmt = stmt.where(search_filter([PriceList.name], q))
    if is_active is not None:
        stmt = stmt.where(PriceList.is_active == is_active)
    return session.scalars(stmt).all()


@router.get(
    "/price-lists/{price_list_id}",
    response_model=s.PriceListRead,
    dependencies=VIEW,
    operation_id="read_price_list",
)
def read_price_list(price_list_id: UUID, session: TenantSession) -> Any:
    return get_or_404(session, PriceList, price_list_id)


@router.post(
    "/price-lists",
    response_model=s.PriceListRead,
    status_code=201,
    dependencies=MANAGE,
    operation_id="create_price_list",
)
def create_price_list(payload: s.PriceListCreate, session: TenantSession) -> Any:
    if payload.is_default:
        _clear_default(session)
    price_list = PriceList(**payload.model_dump())
    session.add(price_list)
    session.flush()
    return price_list


@router.patch(
    "/price-lists/{price_list_id}",
    response_model=s.PriceListRead,
    dependencies=MANAGE,
    operation_id="update_price_list",
)
def update_price_list(price_list_id: UUID, payload: s.PriceListUpdate, session: TenantSession) -> Any:
    price_list = get_or_404(session, PriceList, price_list_id)
    if payload.is_default and not price_list.is_default:
        _clear_default(session)
    return update_row(session, price_list, payload)


@router.get(
    "/price-lists/{price_list_id}/prices",
    response_model=Page[s.PriceRead],
    dependencies=VIEW,
    operation_id="list_prices",
)
def list_prices(
    price_list_id: UUID,
    session: TenantSession,
    q: Search = None,
    priced: bool | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Every pack of every product on sale, with its price on this list or null where it has none.
    `priced=false` shows only the packs still waiting for a price."""
    get_or_404(session, PriceList, price_list_id)
    stmt = (
        select(
            ProductUnit.id.label("product_unit_id"),
            Product.id.label("product_id"),
            Product.sku,
            Product.name.label("product_name"),
            ProductUnit.name.label("unit_name"),
            ProductUnit.factor,
            PriceListItem.price,
        )
        .join(Product, Product.id == ProductUnit.product_id)
        .outerjoin(
            PriceListItem,
            (PriceListItem.product_unit_id == ProductUnit.id)
            & (PriceListItem.price_list_id == price_list_id),
        )
        .where(Product.is_active)
        .order_by(Product.name, ProductUnit.factor, ProductUnit.id)
    )
    if q:
        stmt = stmt.where(search_filter([Product.name, Product.sku], q))
    if priced is not None:
        stmt = stmt.where(PriceListItem.price.is_not(None) if priced else PriceListItem.price.is_(None))
    return paginate_rows(session, stmt, s.PriceRead, limit, offset)


@router.put(
    "/price-lists/{price_list_id}/prices",
    status_code=204,
    dependencies=MANAGE,
    operation_id="set_prices",
)
def set_prices(price_list_id: UUID, payload: s.PricesUpdate, session: TenantSession) -> None:
    """Set the price of each listed pack on this price list, adding or replacing as needed."""
    get_or_404(session, PriceList, price_list_id)
    unit_ids = {p.product_unit_id for p in payload.prices}
    known = set(session.scalars(select(ProductUnit.id).where(ProductUnit.id.in_(unit_ids))))
    if unit_ids - known:
        raise UnprocessableError(
            "One of these packs does not exist. Read the list again.",
            code="unknown_reference",
            field="prices",
        )
    rows = [
        {"price_list_id": price_list_id, "product_unit_id": p.product_unit_id, "price": p.price}
        for p in {p.product_unit_id: p for p in payload.prices}.values()  # last one wins on repeats
    ]
    stmt = insert(PriceListItem)
    session.execute(
        stmt.on_conflict_do_update(
            index_elements=[PriceListItem.price_list_id, PriceListItem.product_unit_id],
            set_={"price": stmt.excluded.price},
        ),
        rows,
    )


@router.delete(
    "/price-lists/{price_list_id}/prices/{product_unit_id}",
    status_code=204,
    dependencies=MANAGE,
    operation_id="remove_price",
)
def remove_price(price_list_id: UUID, product_unit_id: UUID, session: TenantSession) -> None:
    """Take a pack's price off this list, so the pack can no longer be sold from it."""
    get_or_404(session, PriceList, price_list_id)
    item = session.scalar(
        select(PriceListItem).where(
            PriceListItem.price_list_id == price_list_id, PriceListItem.product_unit_id == product_unit_id
        )
    )
    if item is None:
        raise NotFoundError("That pack has no price on this list.")
    session.delete(item)
