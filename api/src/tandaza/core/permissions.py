"""Every permission in the system, and the roles a new tenant starts with.

Permissions are defined here in code and nowhere else. A role is a named set of them. The same codes
guard the API routes and filter the navigation the clients show, so a menu can never offer a page the
API would refuse.
"""

from enum import StrEnum


class Permission(StrEnum):
    USERS_VIEW = "users.view"
    USERS_MANAGE = "users.manage"
    ROLES_MANAGE = "roles.manage"

    GEOGRAPHY_VIEW = "geography.view"
    GEOGRAPHY_MANAGE = "geography.manage"

    CUSTOMERS_VIEW = "customers.view"
    CUSTOMERS_MANAGE = "customers.manage"

    CATALOG_VIEW = "catalog.view"
    CATALOG_MANAGE = "catalog.manage"

    INVENTORY_VIEW = "inventory.view"
    INVENTORY_MANAGE = "inventory.manage"  # warehouses, receipts, adjustments, transfers

    ORDERS_VIEW = "orders.view"  # own orders
    ORDERS_VIEW_ALL = "orders.view_all"  # everyone's
    ORDERS_CREATE = "orders.create"  # create, confirm and cancel own orders

    PAYMENTS_VIEW = "payments.view"  # own collections
    PAYMENTS_VIEW_ALL = "payments.view_all"
    PAYMENTS_CREATE = "payments.create"
    PAYMENTS_CONFIRM = "payments.confirm"  # confirm or reject a collected payment

    BALANCES_VIEW = "balances.view"  # customer balances and statements


ALL_PERMISSIONS: frozenset[Permission] = frozenset(Permission)

P = Permission

# Created for every new tenant. Tenants can edit these and add their own; only "Administrator" is fixed.
ADMIN_ROLE = "Administrator"
DEFAULT_ROLES: dict[str, frozenset[Permission]] = {
    ADMIN_ROLE: ALL_PERMISSIONS,
    "Supervisor": frozenset(
        {
            P.USERS_VIEW,
            P.GEOGRAPHY_VIEW,
            P.GEOGRAPHY_MANAGE,
            P.CUSTOMERS_VIEW,
            P.CUSTOMERS_MANAGE,
            P.CATALOG_VIEW,
            P.INVENTORY_VIEW,
            P.ORDERS_VIEW,
            P.ORDERS_VIEW_ALL,
            P.ORDERS_CREATE,
            P.PAYMENTS_VIEW,
            P.PAYMENTS_VIEW_ALL,
            P.BALANCES_VIEW,
        }
    ),
    "Sales Rep": frozenset(
        {
            P.GEOGRAPHY_VIEW,
            P.CUSTOMERS_VIEW,
            P.CATALOG_VIEW,
            P.INVENTORY_VIEW,
            P.ORDERS_VIEW,
            P.ORDERS_CREATE,
            P.PAYMENTS_VIEW,
            P.PAYMENTS_CREATE,
            P.BALANCES_VIEW,
        }
    ),
    "Accountant": frozenset(
        {
            P.CUSTOMERS_VIEW,
            P.CATALOG_VIEW,
            P.ORDERS_VIEW,
            P.ORDERS_VIEW_ALL,
            P.PAYMENTS_VIEW,
            P.PAYMENTS_VIEW_ALL,
            P.PAYMENTS_CREATE,
            P.PAYMENTS_CONFIRM,
            P.BALANCES_VIEW,
        }
    ),
    "Storekeeper": frozenset({P.CATALOG_VIEW, P.INVENTORY_VIEW, P.INVENTORY_MANAGE}),
}
