"""Review of the orders gap: another company, own versus everyone's, sums, names, queries."""

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import event

from tandaza.core.db import get_sessionmaker
from tests.conftest import Company, Session_, World


def _me(session: Session_) -> str:
    return str(session.get("/auth/me")["user"]["id"])


def _other_company_with_an_order(make_company: Any) -> dict[str, Any]:
    """A second company with its own rep, customer, van and a confirmed order worth money."""
    company: Company = make_company("zeta")
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@zeta.example.com", "Zed Rep")
    product = admin.post(
        "/catalog/products",
        {"sku": "Z-1", "name": "Zed Item", "units": [{"name": "Each", "factor": "1"}]},
    )
    unit = product["units"][0]["id"]
    price_list = admin.post("/catalog/price-lists", {"name": "Zed", "is_default": True})
    admin.put(
        f"/catalog/price-lists/{price_list['id']}/prices",
        {"prices": [{"product_unit_id": unit, "price": "500.00"}]},
    )
    van = admin.post(
        "/inventory/warehouses",
        {"code": "ZV", "name": "Zed van", "kind": "van", "assigned_user_id": _me(rep)},
    )
    admin.post(
        "/inventory/entries",
        {
            "warehouse_id": van["id"],
            "product_id": product["id"],
            "product_unit_id": unit,
            "quantity": "10",
            "entry_type": "receipt",
        },
    )
    customer = admin.post("/customers", {"code": "Z1", "name": "Zed Customer", "credit_limit": "50000"})
    order = rep.post(
        "/orders",
        {
            "customer_id": customer["id"],
            "warehouse_id": van["id"],
            "lines": [{"product_unit_id": unit, "quantity": "3"}],
            "confirm": True,
        },
    )
    return {"rep": rep, "customer": customer, "van": van, "order": order, "rep_id": _me(rep), "admin": admin}


def test_another_companys_ids_match_nothing_and_add_nothing(world: World, make_company: Any) -> None:
    other = _other_company_with_an_order(make_company)
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")
    mine = world.rep.post("/orders", world.van_sale(world.packets("1")))
    assert other["order"]["total"] == "1740.00"

    for who in (supervisor, world.rep):
        for param, value in (
            ("customer_id", other["customer"]["id"]),
            ("warehouse_id", other["van"]["id"]),
            ("rep_id", other["rep_id"]),
        ):
            if who is world.rep and param == "rep_id":
                continue  # a rep's own list ignores the rep filter, and shows only their own
            result = who.get("/orders", **{param: value})
            assert result["items"] == [] and result["total"] == 0, param
            assert result["totals"]["orders"] == 0 and result["totals"]["total"] == "0.00", param

    # Unfiltered, nothing of the other company is in the list or the sums.
    everything = supervisor.get("/orders", limit=200)
    assert [o["id"] for o in everything["items"]] == [mine["id"]]
    assert everything["totals"]["total"] == mine["total"] and everything["totals"]["orders"] == 1

    # Reading, confirming or cancelling the other company's order is as if it did not exist.
    for method, path in (
        ("GET", f"/orders/{other['order']['id']}"),
        ("POST", f"/orders/{other['order']['id']}/confirm"),
        ("POST", f"/orders/{other['order']['id']}/cancel"),
    ):
        assert supervisor.refused(method, path, status=404)["code"] == "not_found"

    # The other company's customer and warehouse in a new order read like ids that do not exist.
    for field, value in (("customer_id", other["customer"]["id"]), ("warehouse_id", other["van"]["id"])):
        missing = {**world.van_sale(world.packets("1")), field: str(uuid.uuid4())}
        foreign = {**world.van_sale(world.packets("1")), field: value}
        a = supervisor.refused("POST", "/orders", missing)
        b = supervisor.refused("POST", "/orders", foreign)
        assert a == b

    # Naming the other company's user as the rep is the same as an id that never existed.
    a = supervisor.refused("POST", "/orders", world.van_sale(world.packets("1"), rep_id=other["rep_id"]))
    b = supervisor.refused("POST", "/orders", world.van_sale(world.packets("1"), rep_id=str(uuid.uuid4())))
    assert a == b and a["code"] == "unknown_reference"

    # Retrying with the other company's order id must not return that order.
    clash = supervisor.send("POST", "/orders", world.van_sale(world.packets("1"), id=other["order"]["id"]))
    assert other["order"]["number"] not in clash.text and clash.status_code != 200


def test_a_rep_without_view_all_sees_only_their_own_flags_and_sums(world: World) -> None:
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")
    colleague = world.company.add_user("Sales Rep", "rep2@acme.example.com", "Kamau Rep")
    mine = world.rep.post("/orders", world.van_sale(world.packets("1")))
    theirs = supervisor.post("/orders", world.van_sale(world.packets("4"), rep_id=_me(colleague)))
    seen = world.rep.get("/orders", limit=200)
    assert [o["id"] for o in seen["items"]] == [mine["id"]]
    assert seen["totals"]["total"] == mine["total"] and seen["totals"]["orders"] == 1
    assert world.rep.refused("GET", f"/orders/{theirs['id']}", status=404)["code"] == "not_found"
    assert world.rep.refused("POST", f"/orders/{theirs['id']}/cancel", status=404)["code"] == "not_found"
    # A status or search filter cannot widen it.
    assert world.rep.get("/orders", status="confirmed", q="SO")["totals"]["total"] == mine["total"]


def test_totals_match_decimal_arithmetic_over_every_row(world: World) -> None:
    # Zero rows.
    empty = world.rep.get("/orders")
    assert empty["totals"] == {
        "orders": 0,
        "subtotal": "0.00",
        "tax_total": "0.00",
        "total": "0.00",
        "paid": "0.00",
        "outstanding": "0.00",
    }
    # One row.
    first = world.rep.post("/orders", world.van_sale(world.packets("3")))
    one = world.rep.get("/orders")
    assert one["totals"]["total"] == first["total"] and one["totals"]["orders"] == 1
    assert one["totals"]["outstanding"] == first["total"]

    # Many rows, a part payment made twice (one rejected, one kept), a draft, a cancelled order.
    rows = [first] + [world.rep.post("/orders", world.van_sale(world.packets(str(n)))) for n in (1, 2, 5, 7)]
    world.rep.post("/orders", world.van_sale(world.packets("1"), confirm=False))
    gone = world.rep.post("/orders", world.van_sale(world.packets("1"), confirm=False))
    world.rep.post(f"/orders/{gone['id']}/cancel", expect=200)

    def pay(order: dict[str, Any], amount: str) -> dict[str, Any]:
        payment: dict[str, Any] = world.rep.post(
            "/payments",
            {
                "customer_id": world.customer["id"],
                "amount": amount,
                "method": "cash",
                "allocations": [{"order_id": order["id"], "amount": amount}],
            },
        )
        return payment

    pay(rows[1], "50.25")
    pay(rows[1], "10.10")
    bounced = pay(rows[2], "99.99")
    world.accountant.post(f"/payments/{bounced['id']}/reject", {"note": "Bounced"}, expect=200)
    pay(rows[3], "0.05")

    everything = world.rep.get("/orders", limit=200)
    confirmed = [o for o in everything["items"] if o["status"] == "confirmed"]
    assert len(confirmed) == 5 and everything["total"] == 7
    for field in ("subtotal", "tax_total", "total", "paid"):
        assert everything["totals"][field] == f"{sum((Decimal(o[field]) for o in confirmed), Decimal(0)):.2f}"
    assert everything["totals"]["paid"] == "60.40"
    assert Decimal(everything["totals"]["outstanding"]) == sum(
        (Decimal(o["outstanding"]) for o in confirmed), Decimal(0)
    )
    for limit, offset in ((1, 0), (2, 2), (3, 6), (200, 50)):
        page = world.rep.get("/orders", limit=limit, offset=offset)
        assert page["totals"] == everything["totals"]
    # Subtotal plus tax is the total.
    totals = everything["totals"]
    assert Decimal(totals["subtotal"]) + Decimal(totals["tax_total"]) == Decimal(totals["total"])


def test_a_page_of_twenty_orders_costs_the_same_queries_as_one(world: World) -> None:
    def queries(path: str, **params: Any) -> int:
        engine = get_sessionmaker().kw["bind"]
        seen: list[str] = []

        def record(_: Any, __: Any, statement: str, *a: Any) -> None:
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            world.rep.get(path, **params)
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(seen)

    world.rep.post("/orders", world.van_sale(world.packets("1")))
    one = queries("/orders")
    one_sellable = queries("/orders/sellable", customer_id=world.customer["id"], warehouse_id=world.van["id"])
    for _ in range(19):
        world.rep.post("/orders", world.van_sale(world.packets("1"), confirm=False))
    assert world.rep.get("/orders")["total"] == 20
    assert queries("/orders") == one
    assert (
        queries("/orders/sellable", customer_id=world.customer["id"], warehouse_id=world.van["id"])
        == one_sellable
    )


def test_the_names_in_the_contract(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets("1")))
    assert {
        "created_by",
        "confirmed_by",
        "cancelled_at",
        "cancelled_by",
        "price_list",
        "paid",
        "outstanding",
    } <= set(order)
    page = world.rep.get("/orders")
    assert set(page) == {"items", "total", "limit", "offset", "totals"}
    assert set(page["totals"]) == {"orders", "subtotal", "tax_total", "total", "paid", "outstanding"}
    assert set(order["price_list"]) == {"id", "name", "currency"}


def test_the_quote_does_not_take_a_rep(world: World) -> None:
    body = {
        "customer_id": world.customer["id"],
        "warehouse_id": world.van["id"],
        "lines": world.packets(),
        "rep_id": _me(world.rep),
    }
    error = world.rep.refused("POST", "/orders/quote", body)
    assert error["code"] == "invalid_request"
    assert error["fields"][0]["field"] == "rep_id"


def test_a_rep_may_name_themselves_and_a_bad_uuid_is_a_field_error(world: World) -> None:
    mine = world.rep.post("/orders", world.van_sale(world.packets("1"), rep_id=_me(world.rep)))
    assert mine["rep_id"] == _me(world.rep) and mine["created_by"]["id"] == _me(world.rep)
    error = world.rep.refused("POST", "/orders", world.van_sale(world.packets("1"), rep_id="not-a-uuid"))
    assert error["fields"][0]["field"] == "rep_id"
