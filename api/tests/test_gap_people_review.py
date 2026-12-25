"""Second-engineer attempts to break the people area."""

from collections.abc import Callable
from typing import Any
from uuid import uuid4

from sqlalchemy import event

from tandaza.core.db import get_engine
from tests.conftest import PASSWORD, Company, World


def _count_statements(run: Callable[[], Any]) -> int:
    seen: list[str] = []

    def record(_c: Any, _cur: Any, statement: str, *_: Any) -> None:
        seen.append(statement)

    engine = get_engine()
    event.listen(engine, "before_cursor_execute", record)
    try:
        run()
    finally:
        event.remove(engine, "before_cursor_execute", record)
    return len(seen)


def test_people_with_the_same_name_page_in_a_stable_order(company: Company) -> None:
    admin = company.sign_in()
    role = next(r for r in admin.get("/roles") if r["name"] == "Sales Rep")
    ids = []
    for i in range(30):
        made = admin.post(
            "/users",
            {
                "email": f"t{i}@acme.example.com",
                "full_name": "Same Name",
                "password": PASSWORD,
                "role_id": role["id"],
            },
        )
        ids.append(made["id"])
    for user_id in reversed(ids):  # rewrite the rows so storage order differs from id order
        admin.patch(f"/users/{user_id}", {"phone": "+254 700 000 111"})
    paged = []
    for offset in range(0, 31, 7):
        paged += [p["id"] for p in admin.get("/people", q="Same Name", limit=7, offset=offset)["items"]]
    assert paged == sorted(ids)  # ties on the name are broken by id


def test_routes_is_active_filter_and_combinations(world: World) -> None:
    admin = world.admin
    rep_id = world.rep.get("/auth/me")["user"]["id"]
    region = admin.post("/geography/regions", {"name": "R"})
    territory = admin.post("/geography/territories", {"region_id": region["id"], "name": "T"})
    on = admin.post("/geography/routes", {"territory_id": territory["id"], "name": "On"})
    off = admin.post(
        "/geography/routes", {"territory_id": territory["id"], "name": "Off", "assigned_user_id": rep_id}
    )
    admin.patch(f"/geography/routes/{off['id']}", {"is_active": False})

    def names(**p: Any) -> list[str]:
        return [r["name"] for r in admin.get("/geography/routes", **p)["items"]]

    assert names(is_active=True) == [on["name"]]
    assert names(is_active=False) == ["Off"]
    assert names(is_active=False, unassigned=True) == []
    assert names(is_active=False, unassigned=False, assigned_user_id=rep_id) == ["Off"]
    assert names(assigned_user_id=rep_id, unassigned=True) == []
    assert admin.get("/geography/routes", is_active=True, unassigned=True)["total"] == 1


def test_another_companys_ids_on_routes_act_like_missing_ones(
    world: World, make_company: Callable[[str], Company]
) -> None:
    admin = world.admin
    beta = make_company("beta")
    b = beta.sign_in()
    region = b.post("/geography/regions", {"name": "B"})
    territory = b.post("/geography/territories", {"region_id": region["id"], "name": "BT"})
    route = b.post("/geography/routes", {"territory_id": territory["id"], "name": "BR"})
    bob = b.get("/people")["items"][0]["id"]
    missing = str(uuid4())
    keys: tuple[tuple[str, str], ...] = (
        ("territory_id", territory["id"]),
        ("assigned_user_id", bob),
        ("region_id", region["id"]),
    )
    for key, foreign in keys:
        theirs = admin.send("GET", "/geography/routes", **{key: foreign}).json()
        nothing = admin.send("GET", "/geography/routes", **{key: missing}).json()
        assert theirs == nothing and theirs["total"] == 0
    admin.refused("GET", f"/geography/routes/{route['id']}", status=404)
    admin.refused("PATCH", f"/geography/routes/{route['id']}", {"name": "x"}, status=404)
    mine = admin.post("/geography/regions", {"name": "A"})
    mine_t = admin.post("/geography/territories", {"region_id": mine["id"], "name": "AT"})
    for body in (
        {"territory_id": territory["id"], "name": "X"},
        {"territory_id": mine_t["id"], "name": "X", "assigned_user_id": bob},
    ):
        a = admin.refused("POST", "/geography/routes", body)
        gone = dict(body)
        gone["territory_id" if body["territory_id"] == territory["id"] else "assigned_user_id"] = missing
        assert a == admin.refused("POST", "/geography/routes", gone)
    q = admin.post("/geography/routes", {"territory_id": mine_t["id"], "name": "Q"})
    admin.refused("PATCH", f"/geography/routes/{q['id']}", {"assigned_user_id": bob})
    assert b.get(f"/geography/routes/{route['id']}")["name"] == "BR"


def test_route_permissions(world: World) -> None:
    world.accountant.refused(
        "POST", "/geography/routes", {"name": "x", "territory_id": str(uuid4())}, status=403
    )
    world.accountant.send("GET", "/geography/routes")  # must not crash


def test_delete_role_answers_204_with_no_body(company: Company) -> None:
    admin = company.sign_in()
    role = admin.post("/roles", {"name": "Temp", "permissions": []})
    response = admin.send("DELETE", f"/roles/{role['id']}")
    assert response.status_code == 204 and response.content == b""


def test_a_role_that_is_above_own_and_unused_is_forbidden_but_kept(company: Company) -> None:
    admin = company.sign_in()
    company.add_role("RM", ["roles.manage", "customers.view"])
    rm = company.add_user("RM", "rm@acme.example.com")
    big = admin.post("/roles", {"name": "Big", "permissions": ["catalog.manage"]})
    e = rm.refused("DELETE", f"/roles/{big['id']}", status=403)
    assert e["code"] == "role_above_own" and e["detail"]
    own = rm.get("/auth/me")["role"]["id"]
    assert rm.refused("DELETE", f"/roles/{own}", status=409)["code"] == "role_in_use"
    assert admin.get(f"/roles/{big['id']}")["name"] == "Big"


def test_read_role_counts_only_own_company(company: Company, make_company: Callable[[str], Company]) -> None:
    admin = company.sign_in()
    beta = make_company("beta")
    for i in range(3):
        beta.add_user("Sales Rep", f"r{i}@beta.example.com")
    rep_role = next(r for r in admin.get("/roles") if r["name"] == "Sales Rep")
    assert rep_role["users"] == 0
    assert admin.get(f"/roles/{rep_role['id']}")["users"] == 0


def test_update_me_only_touches_the_caller(world: World) -> None:
    before = {p["id"]: p["full_name"] for p in world.admin.get("/people")["items"]}
    me = world.rep.patch("/auth/me", {"full_name": "  New Name  "})
    assert me["user"]["full_name"] == "New Name"
    after = {p["id"]: p["full_name"] for p in world.admin.get("/people")["items"]}
    changed = {k for k in before if before[k] != after[k]}
    assert changed == {me["user"]["id"]}
    refused = world.rep.refused("PATCH", "/auth/me", {"full_name": "   "})
    assert refused["fields"][0]["field"] == "full_name"
    refused = world.rep.refused("PATCH", "/auth/me", {"password": "NewPassword123!"})
    assert refused["fields"][0]["field"] == "password"


def test_lists_do_not_grow_with_rows(company: Company) -> None:
    admin = company.sign_in()
    role = next(r for r in admin.get("/roles") if r["name"] == "Sales Rep")

    def add(n: int, tag: str) -> None:
        for i in range(n):
            admin.post(
                "/users",
                {
                    "email": f"{tag}{i}@acme.example.com",
                    "full_name": f"{tag}{i}",
                    "password": PASSWORD,
                    "role_id": role["id"],
                },
            )

    add(2, "a")
    paths = ("/users", "/people", "/roles")
    small = {p: _count_statements(lambda p=p: admin.get(p)) for p in paths}  # type: ignore[misc]
    add(15, "b")
    big = {p: _count_statements(lambda p=p: admin.get(p)) for p in paths}  # type: ignore[misc]
    assert small == big


def test_people_is_open_but_users_is_not_and_inactive_company_users_never_leak(
    company: Company, make_company: Callable[[str], Company]
) -> None:
    keeper = company.add_user("Storekeeper", "k@acme.example.com")
    beta = make_company("beta")
    beta.add_user("Storekeeper", "k2@beta.example.com", "Beta Keeper")
    for params in ({}, {"include_inactive": True}, {"can": "inventory.view"}, {"q": "Beta"}):
        page = keeper.get("/people", **params)
        assert all(p["full_name"] != "Beta Keeper" for p in page["items"])
        assert page["total"] == len(page["items"])
    keeper.refused("GET", "/roles", status=403)
