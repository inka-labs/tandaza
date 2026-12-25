"""The menu, defined once, each entry with the permission that opens it.

Clients ask for the menu and get only what the signed-in user can open. The permission named here is
the same one the page's API routes require.
"""

from dataclasses import dataclass

from tandaza.core.permissions import Permission as P
from tandaza.modules.org.models import User
from tandaza.modules.org.schemas import NavItem, NavSection


@dataclass(frozen=True)
class _Item:
    key: str
    label: str
    path: str
    permission: P | None  # None: every signed-in user


_MENU: list[tuple[str, str, list[_Item]]] = [
    ("today", "Today", [_Item("today", "Today", "/", None)]),
    (
        "sales",
        "Sales",
        [
            _Item("orders", "Orders", "/orders", P.ORDERS_VIEW),
            _Item("customers", "Customers", "/customers", P.CUSTOMERS_VIEW),
        ],
    ),
    (
        "collections",
        "Collections",
        [
            _Item("payments", "Payments", "/payments", P.PAYMENTS_VIEW),
            _Item("balances", "Customer balances", "/balances", P.BALANCES_VIEW),
            _Item("open_invoices", "Unpaid invoices", "/balances/invoices", P.BALANCES_VIEW),
        ],
    ),
    (
        "inventory",
        "Inventory",
        [
            _Item("stock_balances", "Stock on hand", "/inventory/balances", P.INVENTORY_VIEW),
            _Item("stock_movement", "Stock movement", "/inventory/movement", P.INVENTORY_VIEW),
            _Item("stock_statement", "Stock statement", "/inventory/entries", P.INVENTORY_VIEW),
            _Item("warehouses", "Warehouses and vans", "/inventory/warehouses", P.INVENTORY_MANAGE),
        ],
    ),
    (
        "catalog",
        "Products",
        [
            _Item("products", "Products", "/catalog/products", P.CATALOG_VIEW),
            _Item("price_lists", "Price lists", "/catalog/price-lists", P.CATALOG_VIEW),
        ],
    ),
    (
        "territories",
        "Territories",
        [_Item("routes", "Regions and routes", "/geography", P.GEOGRAPHY_VIEW)],
    ),
    (
        "settings",
        "Settings",
        [
            _Item("users", "Users", "/settings/users", P.USERS_VIEW),
            _Item("roles", "Roles", "/settings/roles", P.ROLES_MANAGE),
        ],
    ),
]


def navigation_for(user: User) -> list[NavSection]:
    sections = []
    for key, label, items in _MENU:
        allowed = [
            NavItem(key=i.key, label=i.label, path=i.path)
            for i in items
            if i.permission is None or user.can(i.permission)
        ]
        if allowed:
            sections.append(NavSection(key=key, label=label, items=allowed))
    return sections
