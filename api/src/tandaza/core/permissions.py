"""Every permission in the system, and the roles a new tenant starts with.

Permissions are defined here in code and nowhere else. A role is a named set of them. The same codes
guard the API routes and filter the navigation the clients show, so a menu can never offer a page the
API would refuse.
"""

from collections.abc import Iterable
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
    ORDERS_CREATE = "orders.create"  # create orders; confirm and cancel any order the user can see

    PAYMENTS_VIEW = "payments.view"  # own collections
    PAYMENTS_VIEW_ALL = "payments.view_all"
    PAYMENTS_CREATE = "payments.create"
    PAYMENTS_CONFIRM = "payments.confirm"  # confirm or reject a collected payment

    BALANCES_VIEW = "balances.view"  # every customer's balance, unpaid invoices and statement


ALL_PERMISSIONS: frozenset[Permission] = frozenset(Permission)

P = Permission

# A permission that is useless without others. Saving a role adds what its permissions need, so a
# role can never hold "see everyone's orders" without "see orders", nor "make sales" without being able
# to look up customers, stock and products.
REQUIRES: dict[Permission, tuple[Permission, ...]] = {
    P.USERS_MANAGE: (P.USERS_VIEW,),
    P.ROLES_MANAGE: (P.USERS_VIEW,),
    P.GEOGRAPHY_MANAGE: (P.GEOGRAPHY_VIEW,),
    P.CUSTOMERS_MANAGE: (P.CUSTOMERS_VIEW,),
    P.CATALOG_MANAGE: (P.CATALOG_VIEW,),
    P.INVENTORY_MANAGE: (P.INVENTORY_VIEW, P.CATALOG_VIEW),
    P.ORDERS_VIEW_ALL: (P.ORDERS_VIEW,),
    P.ORDERS_CREATE: (P.ORDERS_VIEW, P.CUSTOMERS_VIEW, P.INVENTORY_VIEW, P.CATALOG_VIEW),
    P.PAYMENTS_VIEW_ALL: (P.PAYMENTS_VIEW,),
    P.PAYMENTS_CREATE: (P.PAYMENTS_VIEW, P.CUSTOMERS_VIEW, P.BALANCES_VIEW),
    P.PAYMENTS_CONFIRM: (P.PAYMENTS_VIEW_ALL,),
    P.BALANCES_VIEW: (P.CUSTOMERS_VIEW,),
}


def with_required(permissions: Iterable[Permission]) -> frozenset[Permission]:
    """The given permissions plus everything they need, followed through (confirm -> view all -> view)."""
    result = set(permissions)
    pending = list(result)
    while pending:
        for needed in REQUIRES.get(pending.pop(), ()):
            if needed not in result:
                result.add(needed)
                pending.append(needed)
    return frozenset(result)


# For the screen where a role is edited: (group, short label, what it lets someone do).
DESCRIPTIONS: dict[Permission, tuple[str, str, str]] = {
    P.USERS_VIEW: ("People", "See users and roles", "Open the list of users and see what each role allows."),
    P.USERS_MANAGE: (
        "People",
        "Add and change users",
        "Add users, change their details and role, reset passwords, switch them off.",
    ),
    P.ROLES_MANAGE: ("People", "Change roles", "Create roles and choose what each one allows."),
    P.GEOGRAPHY_VIEW: ("Territories", "See regions and routes", "Open regions, territories and routes."),
    P.GEOGRAPHY_MANAGE: (
        "Territories",
        "Change regions and routes",
        "Add and change regions, territories and routes, and who works each route.",
    ),
    P.CUSTOMERS_VIEW: ("Customers", "See customers", "Open the customer list and each customer's details."),
    P.CUSTOMERS_MANAGE: (
        "Customers",
        "Add and change customers",
        "Add customers and change their details, route, price list and credit limit.",
    ),
    P.CATALOG_VIEW: ("Products", "See products and prices", "Open products, pack sizes and price lists."),
    P.CATALOG_MANAGE: (
        "Products",
        "Change products and prices",
        "Add and change products, pack sizes, price lists and prices.",
    ),
    P.INVENTORY_VIEW: (
        "Stock",
        "See stock",
        "See what is in each warehouse and van, and every stock movement.",
    ),
    P.INVENTORY_MANAGE: (
        "Stock",
        "Record and move stock",
        "Add warehouses and vans, record deliveries and corrections, and load vans.",
    ),
    P.ORDERS_VIEW: ("Sales", "See own orders", "See the orders this person made."),
    P.ORDERS_VIEW_ALL: ("Sales", "See everyone's orders", "See every order, whoever made it."),
    P.ORDERS_CREATE: (
        "Sales",
        "Make sales",
        "Create orders, and confirm or cancel any order this person can see.",
    ),
    P.PAYMENTS_VIEW: ("Collections", "See own payments", "See the payments this person collected."),
    P.PAYMENTS_VIEW_ALL: (
        "Collections",
        "See everyone's payments",
        "See every payment, whoever collected it.",
    ),
    P.PAYMENTS_CREATE: ("Collections", "Record payments", "Record money collected from a customer."),
    P.PAYMENTS_CONFIRM: (
        "Collections",
        "Confirm or reject payments",
        "Check a collected payment against the bank or M-Pesa and confirm or reject it.",
    ),
    P.BALANCES_VIEW: (
        "Collections",
        "See what customers owe",
        "Open balances, unpaid invoices and statements for every customer, whoever sold to them.",
    ),
}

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
