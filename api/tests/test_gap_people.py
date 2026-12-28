"""People: permissions that need several others, colleagues' names, what the signed-in person may do with
a role or user, reading and removing roles, changing one's own details, the menu, routes, and the
duplicate-name sentence."""

from collections.abc import Callable
from typing import Any

from tandaza.core.errors import _duplicate_message, _unique_rules
from tandaza.core.permissions import DEFAULT_ROLES, REQUIRES, Permission, with_required
from tests.conftest import PASSWORD, Company, Session_, World

P = Permission


def role_id(session: Session_, name: str) -> str:
    return str(next(r["id"] for r in session.get("/roles") if r["name"] == name))


# --- 1. a permission can need several others ------------------------------------------------------------


def test_requires_lists_exactly_the_agreed_permissions() -> None:
    assert REQUIRES == {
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


def test_with_required_follows_every_step() -> None:
    # confirm -> view_all -> view; create -> balances.view -> customers.view
    assert with_required({P.PAYMENTS_CONFIRM}) == {P.PAYMENTS_CONFIRM, P.PAYMENTS_VIEW_ALL, P.PAYMENTS_VIEW}
    assert with_required({P.PAYMENTS_CREATE}) == {
        P.PAYMENTS_CREATE,
        P.PAYMENTS_VIEW,
        P.CUSTOMERS_VIEW,
        P.BALANCES_VIEW,
    }
    assert with_required({P.INVENTORY_MANAGE}) == {P.INVENTORY_MANAGE, P.INVENTORY_VIEW, P.CATALOG_VIEW}
    assert with_required(set()) == frozenset()


def test_every_default_role_equals_its_own_closure() -> None:
    for name, permissions in DEFAULT_ROLES.items():
        assert with_required(permissions) == permissions, name


def test_saving_a_role_adds_all_it_needs(company: Company) -> None:
    role = company.sign_in().post("/roles", {"name": "Seller", "permissions": ["orders.create"]})
    assert role["permissions"] == [
        "catalog.view",
        "customers.view",
        "inventory.view",
        "orders.create",
        "orders.view",
    ]


def test_permission_list_names_all_requirements_and_is_open_to_everyone(company: Company) -> None:
    keeper = company.add_user("Storekeeper", "stores@acme.example.com")
    listed = keeper.get("/roles/permissions")  # a storekeeper has no users.view
    by_code = {p["code"]: p for p in listed}
    assert by_code["orders.create"]["requires"] == [
        "orders.view",
        "customers.view",
        "inventory.view",
        "catalog.view",
    ]
    assert by_code["users.view"]["requires"] == []
    assert all(isinstance(p["requires"], list) for p in listed)


def test_permission_list_needs_sign_in(client: Any) -> None:
    assert client.get("/api/v1/roles/permissions").status_code == 401


# --- 2. list_people -------------------------------------------------------------------------------------


def test_anyone_signed_in_can_list_colleagues_without_contact_details(world: World) -> None:
    keeper = world.company.add_user("Storekeeper", "stores@acme.example.com", "Kamau Keeper")
    page = keeper.get("/people")
    assert page["total"] == 4
    assert [p["full_name"] for p in page["items"]] == [
        "Admin",
        "Kamau Keeper",
        "Otieno Accounts",
        "Wanjiru Rep",
    ]
    assert set(page["items"][0]) == {"id", "full_name", "role", "is_active"}
    assert page["items"][3]["role"] == "Sales Rep"
    # The same people cannot be listed with their emails.
    keeper.refused("GET", "/users", status=403)


def test_people_search_can_filter_inactive_and_paging(world: World) -> None:
    admin = world.admin
    assert [p["full_name"] for p in world.rep.get("/people", q="wanj")["items"]] == ["Wanjiru Rep"]
    sellers = world.rep.get("/people", can="orders.create")["items"]
    assert [p["full_name"] for p in sellers] == ["Admin", "Wanjiru Rep"]
    assert [p["full_name"] for p in world.rep.get("/people", can="payments.confirm")["items"]] == [
        "Admin",
        "Otieno Accounts",
    ]
    accountant_id = admin.get("/people", q="Otieno")["items"][0]["id"]
    admin.patch(f"/users/{accountant_id}", {"is_active": False})
    assert "Otieno Accounts" not in [p["full_name"] for p in world.rep.get("/people")["items"]]
    everyone = world.rep.get("/people", include_inactive=True)["items"]
    assert [(p["full_name"], p["is_active"]) for p in everyone if p["full_name"] == "Otieno Accounts"] == [
        ("Otieno Accounts", False)
    ]
    page = world.rep.get("/people", limit=1, offset=1)
    assert page["total"] == 2 and [p["full_name"] for p in page["items"]] == ["Wanjiru Rep"]
    world.rep.refused("GET", "/people", status=422, unknown=1)
    world.rep.refused("GET", "/people", status=422, can="orders.everything")


def test_can_follows_the_roles_stored_permissions(company: Company) -> None:
    company.add_role("Viewer", ["customers.view"])
    company.add_user("Viewer", "v@acme.example.com", "Vera Viewer")
    admin = company.sign_in()
    assert [p["full_name"] for p in admin.get("/people", can="customers.view")["items"]] == [
        "Admin",
        "Vera Viewer",
    ]
    assert [p["full_name"] for p in admin.get("/people", can="customers.manage")["items"]] == ["Admin"]


def test_people_never_include_another_company(make_company: Callable[[str], Company]) -> None:
    acme, beta = make_company("acme"), make_company("beta")
    beta.add_user("Sales Rep", "rep@beta.example.com", "Beta Rep")
    seen = acme.sign_in().get("/people", include_inactive=True)
    assert [p["full_name"] for p in seen["items"]] == ["Admin"] and seen["total"] == 1
    assert acme.sign_in().get("/people", q="Beta")["items"] == []


# --- 3. assignable and editable -------------------------------------------------------------------------


def test_assignable_and_editable_agree_with_what_the_api_allows(company: Company) -> None:
    admin = company.sign_in()
    # Someone who manages users and roles but is not an administrator.
    company.add_role("Lead", ["users.manage", "roles.manage", "customers.view", "orders.view"])
    lead = company.add_user("Lead", "lead@acme.example.com", "Lena Lead")
    # One user per role, made by the administrator.
    holders: dict[str, str] = {}
    for i, role in enumerate(admin.get("/roles")):
        created = admin.post(
            "/users",
            {
                "email": f"u{i}@acme.example.com",
                "full_name": f"U {i}",
                "password": PASSWORD,
                "role_id": role["id"],
            },
        )
        holders[role["name"]] = created["id"]

    roles = lead.get("/roles")
    assert {r["name"]: r["assignable"] for r in roles}["Administrator"] is False
    assert {r["name"]: r["assignable"] for r in roles}["Lead"] is True
    assert any(r["assignable"] for r in roles) and not all(r["assignable"] for r in roles)
    for i, role in enumerate(roles):
        body = {
            "email": f"new{i}@acme.example.com",
            "full_name": "N",
            "password": PASSWORD,
            "role_id": role["id"],
        }
        if role["assignable"]:
            lead.post("/users", body)
        else:
            assert lead.refused("POST", "/users", body, status=403)["code"] == "role_above_own"

    listed = {
        u["role"]["name"]: u for u in lead.get("/users", limit=200)["items"] if u["email"].startswith("u")
    }
    one = lead.get(f"/users/{holders['Lead']}")
    assert one["editable"] is True
    assert lead.get(f"/users/{holders['Administrator']}")["editable"] is False
    for name, user in listed.items():
        change = {"full_name": "Renamed"}
        if user["editable"]:
            assert lead.patch(f"/users/{user['id']}", change)["full_name"] == "Renamed"
        else:
            assert (
                lead.refused("PATCH", f"/users/{user['id']}", change, status=403)["code"] == "user_above_own"
            ), name
        assert any(u["editable"] for u in listed.values()) and not all(u["editable"] for u in listed.values())


def test_a_person_without_users_manage_edits_nobody(company: Company) -> None:
    company.add_role("Looker", ["users.view"])
    looker = company.add_user("Looker", "look@acme.example.com")
    users = looker.get("/users")["items"]
    assert users and all(u["editable"] is False for u in users)
    assert all(r["assignable"] is (set(r["permissions"]) <= {"users.view"}) for r in looker.get("/roles"))
    me = looker.get("/auth/me")
    assert me["user"]["editable"] is False and me["role"]["assignable"] is True


def test_role_and_user_views_say_the_same_everywhere(company: Company) -> None:
    admin = company.sign_in()
    me = admin.get("/auth/me")
    assert me["role"]["assignable"] is True and me["role"]["users"] == 1
    assert me["user"]["editable"] is True  # an administrator may change their own name and phone
    created = admin.post("/roles", {"name": "Empty", "permissions": ["customers.view"]})
    assert created["assignable"] is True and created["users"] == 0
    listed = {r["name"]: r for r in admin.get("/roles")}
    assert listed["Administrator"]["users"] == 1 and listed["Empty"]["users"] == 0
    user = admin.post(
        "/users",
        {"email": "x@acme.example.com", "full_name": "X", "password": PASSWORD, "role_id": created["id"]},
    )
    assert user["editable"] is True
    assert admin.get(f"/roles/{created['id']}")["users"] == 1
    admin.patch(f"/users/{user['id']}", {"is_active": False})  # switched-off people are counted too
    assert admin.patch(f"/roles/{created['id']}", {"name": "Renamed"})["users"] == 1
    assert admin.patch(f"/users/{user['id']}", {"full_name": "Y"})["editable"] is True


def test_role_counts_use_one_query_for_the_whole_list(company: Company) -> None:
    from sqlalchemy import event

    from tandaza.core.db import get_engine

    admin = company.sign_in()
    for i in range(5):
        company.add_role(f"R{i}", ["customers.view"])
    statements: list[str] = []

    def record(_c: Any, _cur: Any, statement: str, *_: Any) -> None:
        if "count(" in statement.lower():
            statements.append(statement)

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", record)
    try:
        admin.get("/roles")
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert len(statements) == 1


# --- 4. read and delete a role --------------------------------------------------------------------------


def test_read_role(company: Company, make_company: Callable[[str], Company]) -> None:
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@acme.example.com")
    keeper = company.add_user("Storekeeper", "stores@acme.example.com")
    rep_role = role_id(admin, "Sales Rep")
    keeper.refused("GET", f"/roles/{rep_role}", status=403)
    body = admin.get(f"/roles/{rep_role}")
    assert body["name"] == "Sales Rep" and body["users"] == 1 and "orders.create" in body["permissions"]
    other = make_company("beta")
    foreign = role_id(other.sign_in(), "Sales Rep")
    assert admin.refused("GET", f"/roles/{foreign}", status=404)["code"] == "not_found"
    assert admin.refused("GET", "/roles/not-an-id", status=404)["code"] == "not_found"
    assert rep.get("/auth/me")["role"]["name"] == "Sales Rep"


def test_delete_role(company: Company, make_company: Callable[[str], Company]) -> None:
    admin = company.sign_in()
    role = admin.post("/roles", {"name": "Temp", "permissions": ["customers.view"]})
    company.add_user("Sales Rep", "rep@acme.example.com")
    rep_session = company.sign_in("rep@acme.example.com")
    rep_session.refused("DELETE", f"/roles/{role['id']}", status=403)
    admin.send("DELETE", f"/roles/{role['id']}")
    assert all(r["name"] != "Temp" for r in admin.get("/roles"))
    admin.refused("DELETE", f"/roles/{role['id']}", status=404)


def test_delete_role_refusals_leave_the_role_in_place(
    company: Company, make_company: Callable[[str], Company]
) -> None:
    admin = company.sign_in()
    # The Administrator role.
    refused = admin.refused("DELETE", f"/roles/{role_id(admin, 'Administrator')}", status=409)
    assert (
        refused["code"] == "fixed_role" and refused["detail"] == "The Administrator role cannot be removed."
    )

    # A role someone holds: plural, then singular wording.
    role = admin.post("/roles", {"name": "Busy", "permissions": ["customers.view"]})
    for i in range(2):
        admin.post(
            "/users",
            {
                "email": f"b{i}@acme.example.com",
                "full_name": "B",
                "password": PASSWORD,
                "role_id": role["id"],
            },
        )
    refused = admin.refused("DELETE", f"/roles/{role['id']}", status=409)
    assert refused["code"] == "role_in_use"
    assert refused["detail"] == "2 people hold this role. Give them another role first."
    b0 = admin.get("/users", q="b0@")["items"][0]
    admin.patch(f"/users/{b0['id']}", {"role_id": role_id(admin, "Sales Rep"), "is_active": False})
    refused = admin.refused("DELETE", f"/roles/{role['id']}", status=409)
    assert refused["detail"] == "1 person holds this role. Give them another role first."
    # Switched-off people still count.
    b1 = admin.get("/users", q="b1@")["items"][0]
    admin.patch(f"/users/{b1['id']}", {"role_id": role_id(admin, "Sales Rep"), "is_active": False})

    # A role above the person's own.
    company.add_role("Role keeper", ["roles.manage", "customers.view"])
    keeper = company.add_user("Role keeper", "rk@acme.example.com")
    refused = keeper.refused("DELETE", f"/roles/{role_id(admin, 'Sales Rep')}", status=409)  # held by people
    assert refused["code"] == "role_in_use"
    big = admin.post("/roles", {"name": "Big", "permissions": ["users.manage"]})
    refused = keeper.refused("DELETE", f"/roles/{big['id']}", status=403)
    assert refused["code"] == "role_above_own"

    names = {r["name"] for r in admin.get("/roles")}
    assert {"Administrator", "Busy", "Sales Rep", "Big"} <= names

    # Another company's role behaves like a missing one, and survives.
    beta = make_company("beta")
    beta_role = beta.sign_in().post("/roles", {"name": "Theirs", "permissions": []})
    admin.refused("DELETE", f"/roles/{beta_role['id']}", status=404)
    assert any(r["name"] == "Theirs" for r in beta.sign_in().get("/roles"))

    # And once nobody holds it, it can go.
    admin.send("DELETE", f"/roles/{role['id']}")
    assert "Busy" not in {r["name"] for r in admin.get("/roles")}


# --- 5. changing your own name and phone ----------------------------------------------------------------


def test_update_me(company: Company) -> None:
    rep = company.add_user("Sales Rep", "rep@acme.example.com", "Wanjiru Rep")
    me = rep.patch("/auth/me", {"full_name": "Wanjiru K", "phone": "+254 700 000 001"})
    assert me["user"]["full_name"] == "Wanjiru K" and me["user"]["phone"] == "+254 700 000 001"
    assert me["role"]["name"] == "Sales Rep" and me["tenant"]["slug"] == "acme"
    assert rep.get("/auth/me")["user"]["full_name"] == "Wanjiru K"
    # Only what was sent changes; a null phone clears it.
    assert rep.patch("/auth/me", {"phone": None})["user"]["phone"] is None
    assert rep.patch("/auth/me", {})["user"]["full_name"] == "Wanjiru K"
    # A null name is refused like the other updates refuse it.
    refused = rep.refused("PATCH", "/auth/me", {"full_name": None})
    assert refused["code"] == "invalid_request" and refused["fields"][0]["field"] == "full_name"
    assert refused["detail"] == "This cannot be empty."  # the check in the route, not the database's
    # Nothing else about oneself can be changed here.
    for body in (
        {"role_id": role_id(company.sign_in(), "Administrator")},
        {"is_active": False},
        {"email": "a@b.co"},
    ):
        rep.refused("PATCH", "/auth/me", body)
    rep.refused("PATCH", "/auth/me", {"phone": "abc"})
    assert rep.get("/auth/me")["role"]["name"] == "Sales Rep"


def test_update_me_needs_sign_in(client: Any) -> None:
    assert client.patch("/api/v1/auth/me", json={"full_name": "X"}).status_code == 401


# --- 6. the menu ----------------------------------------------------------------------------------------


def test_menu_opens_roles_and_warehouses_with_the_view_permissions(company: Company) -> None:
    company.add_role("Looker", ["users.view"])
    looker = company.add_user("Looker", "look@acme.example.com")
    keeper = company.add_user("Storekeeper", "stores@acme.example.com")
    rep = company.add_user("Sales Rep", "rep@acme.example.com")

    def keys(session: Session_) -> list[str]:
        return [item["key"] for section in session.get("/auth/navigation") for item in section["items"]]

    assert "roles" in keys(looker) and "users" in keys(looker)
    assert "roles" not in keys(rep)
    assert "warehouses" in keys(keeper) and "warehouses" in keys(rep)
    assert "warehouses" not in keys(looker)
    # What the menu offers, the API lets them read.
    looker.get("/roles")
    rep.get("/inventory/warehouses")


# --- 7. routes ------------------------------------------------------------------------------------------


def test_routes_filter_by_region_and_by_whether_a_rep_works_them(world: World) -> None:
    admin = world.admin
    rep_id = world.rep.get("/auth/me")["user"]["id"]
    nairobi = admin.post("/geography/regions", {"name": "Nairobi"})
    coast = admin.post("/geography/regions", {"name": "Coast"})
    westlands = admin.post("/geography/territories", {"region_id": nairobi["id"], "name": "Westlands"})
    kilifi = admin.post("/geography/territories", {"region_id": coast["id"], "name": "Kilifi"})
    manned = admin.post(
        "/geography/routes",
        {"territory_id": westlands["id"], "name": "Parklands", "assigned_user_id": rep_id},
    )
    spare = admin.post("/geography/routes", {"territory_id": westlands["id"], "name": "Kangemi"})
    beach = admin.post("/geography/routes", {"territory_id": kilifi["id"], "name": "Beach"})

    def names(**params: Any) -> list[str]:
        return [r["name"] for r in admin.get("/geography/routes", **params)["items"]]

    assert names() == ["Beach", "Kangemi", "Parklands"]
    assert names(region_id=nairobi["id"]) == ["Kangemi", "Parklands"]
    assert names(region_id=coast["id"]) == ["Beach"]
    assert names(unassigned=True) == ["Beach", "Kangemi"]
    assert names(unassigned=False) == ["Parklands"]
    assert names(region_id=nairobi["id"], unassigned=True) == ["Kangemi"]
    assert names(region_id=nairobi["id"], unassigned=False, is_active=True, q="park") == ["Parklands"]
    assert names(territory_id=westlands["id"], unassigned=True) == ["Kangemi"]
    assert names(assigned_user_id=rep_id) == ["Parklands"]
    admin.patch(f"/geography/routes/{beach['id']}", {"is_active": False})
    assert names(region_id=coast["id"], is_active=False) == ["Beach"]
    assert spare["assigned_user"] is None and manned["assigned_user"]["full_name"] == "Wanjiru Rep"
    admin.refused("GET", "/geography/routes", status=422, unassigned="maybe")


def test_routes_filters_ignore_another_companys_region(
    world: World, make_company: Callable[[str], Company]
) -> None:
    beta = make_company("beta").sign_in()
    region = beta.post("/geography/regions", {"name": "Theirs"})
    territory = beta.post("/geography/territories", {"region_id": region["id"], "name": "T"})
    beta.post("/geography/routes", {"territory_id": territory["id"], "name": "Their route"})
    world.admin.post("/geography/regions", {"name": "Mine"})
    listing = world.admin.get("/geography/routes", region_id=region["id"])
    assert listing["items"] == [] and listing["total"] == 0


def test_a_routes_assigned_user_shows_whether_they_are_active(world: World) -> None:
    admin = world.admin
    rep_id = world.rep.get("/auth/me")["user"]["id"]
    region = admin.post("/geography/regions", {"name": "Nairobi"})
    territory = admin.post("/geography/territories", {"region_id": region["id"], "name": "Westlands"})
    route = admin.post(
        "/geography/routes",
        {"territory_id": territory["id"], "name": "Parklands", "assigned_user_id": rep_id},
    )
    assert route["assigned_user"] == {"id": rep_id, "full_name": "Wanjiru Rep", "is_active": True}
    admin.patch(f"/users/{rep_id}", {"is_active": False})
    listed = admin.get("/geography/routes")["items"][0]
    assert listed["assigned_user"] == {"id": rep_id, "full_name": "Wanjiru Rep", "is_active": False}
    assert admin.get(f"/geography/routes/{route['id']}")["assigned_user"]["is_active"] is False
    assert admin.get("/geography/routes", unassigned=False)["total"] == 1  # a switched-off rep is still a rep


# --- 8. the duplicate-name sentence ---------------------------------------------------------------------

EXPECTED_NOUN = {
    "account_entries": "account entry",
    "customer_categories": "customer category",
    "customers": "customer",
    "orders": "order",
    "payment_allocations": "payment allocation",
    "payments": "payment",
    "price_list_items": "price list item",
    "price_lists": "price list",
    "product_categories": "product category",
    "product_units": "product unit",
    "products": "product",
    "regions": "region",
    "roles": "role",
    "routes": "route",
    "stock_entries": "stock entry",
    "tenants": "tenant",
    "territories": "territory",
    "users": "user",
    "warehouses": "warehouse",
}


def test_duplicate_sentences_use_the_right_singular() -> None:
    rules = _unique_rules()
    assert {table for table, _, _ in rules.values()} == set(EXPECTED_NOUN)  # a new table needs a noun here
    for name, (table, field, _) in rules.items():
        sentence = _duplicate_message(table, field)
        assert sentence.startswith(f"Another {EXPECTED_NOUN[table]} already has this "), (name, sentence)
        assert not any(word.strip(".").endswith("ie") for word in sentence.split()), (name, sentence)


def test_a_duplicate_territory_and_category_read_properly(company: Company) -> None:
    admin = company.sign_in()
    region = admin.post("/geography/regions", {"name": "Nairobi"})
    body = {"region_id": region["id"], "name": "Westlands"}
    admin.post("/geography/territories", body)
    assert admin.refused("POST", "/geography/territories", body, status=409)["detail"] == (
        "Another territory already has this name."
    )
    admin.post("/catalog/categories", {"name": "Tea"})
    assert admin.refused("POST", "/catalog/categories", {"name": "Tea"}, status=409)["detail"] == (
        "Another product category already has this name."
    )
