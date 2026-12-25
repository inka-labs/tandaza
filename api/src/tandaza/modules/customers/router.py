from fastapi import APIRouter

from tandaza.core.crud import crud_routes
from tandaza.core.permissions import Permission
from tandaza.modules.customers import schemas as s
from tandaza.modules.customers.models import Customer, CustomerCategory

router = APIRouter(tags=["customers"])

_access = {"view": Permission.CUSTOMERS_VIEW, "manage": Permission.CUSTOMERS_MANAGE}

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
    **_access,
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
    **_access,
)
