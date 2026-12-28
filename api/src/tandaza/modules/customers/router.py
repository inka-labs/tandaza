from fastapi import APIRouter
from sqlalchemy.orm import selectinload

from tandaza.core.crud import crud_routes
from tandaza.core.errors import UnprocessableError
from tandaza.core.permissions import Permission
from tandaza.modules.customers import schemas as s
from tandaza.modules.customers.models import Customer, CustomerCategory

router = APIRouter(tags=["customers"])


def _whole_location(customer: Customer) -> None:
    """A customer has both coordinates or neither. Create enforces it on the request; an update can
    only be judged once its fields are merged with what is stored."""
    if (customer.latitude is None) != (customer.longitude is None):
        missing = "latitude" if customer.latitude is None else "longitude"
        raise UnprocessableError(
            "Latitude and longitude must be given together.", code="invalid_request", field=missing
        )


crud_routes(
    router,
    "/customer-categories",
    name="customer_categories",
    singular="customer_category",
    model=CustomerCategory,
    read=s.CustomerCategoryRead,
    create=s.CustomerCategoryCreate,
    update=s.CustomerCategoryUpdate,
    search=[CustomerCategory.name],
    order_by=CustomerCategory.name,
    filters=[CustomerCategory.is_active],
    view=Permission.CUSTOMERS_VIEW,
    manage=Permission.CUSTOMERS_MANAGE,
)
crud_routes(
    router,
    "/customers",
    name="customers",
    singular="customer",
    model=Customer,
    read=s.CustomerRead,
    create=s.CustomerCreate,
    update=s.CustomerUpdate,
    search=[Customer.name, Customer.code, Customer.phone],
    order_by=Customer.name,
    filters=[Customer.route_id, Customer.category_id, Customer.channel, Customer.is_active],
    load=[selectinload(Customer.category), selectinload(Customer.route), selectinload(Customer.price_list)],
    check=_whole_location,
    view=Permission.CUSTOMERS_VIEW,
    manage=Permission.CUSTOMERS_MANAGE,
)
