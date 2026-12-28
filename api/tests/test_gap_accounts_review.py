"""Review of the accounts gaps: attempts to break unallocated, totals, ageing, statement and invoices."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, event

from tests.conftest import Company, World
from tests.test_gap_accounts import add, age, everything, make_route, pay


@contextmanager
def counting() -> Iterator[list[str]]:
    seen: list[str] = []

    def before(conn: Any, cursor: Any, statement: str, *rest: Any) -> None:
        if statement.lstrip().upper().startswith("SELECT") and "set_config" not in statement:
            seen.append(statement)

    event.listen(Engine, "before_cursor_execute", before)
    try:
        yield seen
    finally:
        event.remove(Engine, "before_cursor_execute", before)


def many_customers(world: World, owner_engine: Engine, n: int, start: int = 0) -> None:
    for i in range(start, start + n):
        c = world.admin.post(
            "/customers", {"code": f"K{i:03}", "name": f"Shop {i}", "credit_limit": "100000"}
        )
        o = world.rep.post("/orders", world.van_sale(world.packets("1"), customer_id=c["id"]))
        age(owner_engine, o["number"], 40)
        pay(world.rep, c, "10.00", (o["id"], "10.00"))


def test_lists_do_not_run_a_query_per_row(world: World, owner_engine: Engine) -> None:
    many_customers(world, owner_engine, 3)
    paths = ("/payments", "/balances", "/balances/invoices")

    def run(limit: int) -> dict[str, int]:
        out = {}
        for path in paths:
            with counting() as seen:
                world.accountant.get(path, limit=limit, owing_only=False) if path == "/balances" else (
                    world.accountant.get(path, limit=limit)
                )
            out[path] = len(seen)
        return out

    small = run(1)
    many_customers(world, owner_engine, 8, start=10)
    big = run(50)
    for path in paths:
        assert big[path] == small[path], (path, small, big)


def test_unallocated_on_every_route_that_returns_a_payment(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.cartons("1")))
    created = pay(world.rep, world.customer, "1000.00", (order["id"], "300.00"))
    assert created["unallocated"] == "700.00"
    confirmed = world.accountant.post(f"/payments/{created['id']}/confirm", expect=200)
    assert confirmed["unallocated"] == "700.00"
    assert world.accountant.get(f"/payments/{created['id']}")["unallocated"] == "700.00"
    # Several payments on one page each get their own figure.
    other = pay(world.rep, world.customer, "20.00")
    by_number = {p["number"]: p["unallocated"] for p in world.accountant.get("/payments")["items"]}
    assert by_number == {created["number"]: "700.00", other["number"]: "20.00"}


def test_cancelled_and_draft_orders_are_never_overdue(world: World, owner_engine: Engine) -> None:
    sold = world.rep.post("/orders", world.van_sale(world.cartons("1")))
    draft = world.rep.post("/orders", {**world.van_sale(world.packets("1")), "confirm": False})
    cancelled = world.rep.post("/orders", {**world.van_sale(world.packets("2")), "confirm": False})
    world.rep.post(f"/orders/{cancelled['id']}/cancel", {"reason": "Wrong customer"}, expect=200)
    for o in (sold, draft, cancelled):
        age(owner_engine, o["number"], 60)
    bal = world.accountant.get("/balances", owing_only=False, overdue_only=True)
    assert bal["totals"] == {"customers": 1, "balance": "2784.00", "overdue": "2784.00"}
    inv = world.accountant.get("/balances/invoices", overdue_only=True)
    assert [r["number"] for r in inv["items"]] == [sold["number"]]
    assert inv["totals"] == {"invoices": 1, "outstanding": "2784.00"}
    [row] = bal["items"]
    assert row["oldest_unpaid_at"] == inv["items"][0]["ordered_at"]


def test_empty_and_single_row_totals(world: World) -> None:
    assert world.accountant.get("/payments")["total"] == 0
    assert world.accountant.get("/balances/invoices")["total"] == 0
    # The customer exists and owes nothing: one row, so there are sums, and they are zero.
    assert world.accountant.get("/balances", owing_only=False)["totals"]["balance"] == "0.00"
    # With nothing listed there is nothing to add up, and the API says so with no sums at all.
    assert world.accountant.get("/balances")["totals"] is None
    assert world.accountant.get("/payments")["totals"] is None
    assert world.accountant.get("/balances/invoices")["totals"] is None
    path = f"/balances/customers/{world.customer['id']}/statement"
    empty = world.accountant.get(path, newest_first=True)
    assert empty["items"] == [] and empty["balance"] == "0.00" and empty["total"] == 0
    order = world.rep.post("/orders", world.van_sale(world.packets("1")))
    one = world.accountant.get(path, newest_first=True)
    assert [x["balance"] for x in one["items"]] == ["127.60"] and one["balance"] == "127.60"
    assert world.accountant.get("/balances/invoices")["totals"] == {"invoices": 1, "outstanding": "127.60"}
    assert order["total"] == "127.60"


def test_statement_in_both_orders_with_ties_and_sums(world: World) -> None:
    o1 = world.rep.post("/orders", world.van_sale(world.packets("1")))
    o2 = world.rep.post("/orders", world.van_sale(world.packets("2")))
    pay(world.rep, world.customer, "50.00", (o1["id"], "50.00"))
    path = f"/balances/customers/{world.customer['id']}/statement"
    asc = everything(world.accountant, path)["items"]
    desc = everything(world.accountant, path, newest_first=True)["items"]
    assert [x["id"] for x in desc] == [x["id"] for x in reversed(asc)]
    assert asc[-1]["balance"] == world.accountant.get(path)["balance"]
    assert add(asc, "amount") == Decimal(asc[-1]["balance"])
    # Paged walk in newest-first order reproduces the whole.
    walked: list[str] = []
    for off in range(0, len(desc)):
        walked += [
            x["id"] for x in world.accountant.get(path, newest_first=True, limit=1, offset=off)["items"]
        ]
    assert walked == [x["id"] for x in desc]
    del o2


def test_other_companys_order_and_customer_in_statement_and_payments(
    world: World, make_company: Callable[[str], Company]
) -> None:
    admin = make_company("rival").sign_in()
    foreign = admin.post("/customers", {"code": "Z1", "name": "Foreign", "credit_limit": "10"})
    ghost = "00000000-0000-4000-8000-000000000001"
    a = world.accountant.refused("GET", f"/balances/customers/{foreign['id']}/statement", status=404)
    b = world.accountant.refused("GET", f"/balances/customers/{ghost}/statement", status=404)
    assert a == b
    page = world.accountant.get("/payments", customer_id=foreign["id"])
    assert page["items"] == [] and page["totals"] is None
    # The other company's money never leaks into this company's sums.
    pay(admin, foreign, "5000.00")
    assert world.accountant.get("/payments")["totals"] is None
    assert world.accountant.get("/balances", owing_only=False)["totals"]["customers"] == 1


def test_payment_totals_for_a_person_without_view_all_with_filters(world: World) -> None:
    other = world.company.add_user("Sales Rep", "rep3@acme.example.com")
    mine = pay(world.rep, world.customer, "10.00")
    theirs = pay(other, world.customer, "7.00")
    world.accountant.post(f"/payments/{theirs['id']}/confirm", expect=200)
    page = world.rep.get("/payments", status="confirmed")
    assert page["total"] == 0 and page["totals"] is None
    assert world.rep.get("/payments", q=mine["number"])["totals"]["waiting_amount"] == "10.00"
    full = everything(world.rep, "/payments")
    assert add(full["items"], "amount") == Decimal(full["totals"]["amount"]) == Decimal("10.00")


def test_unknown_parameters_still_refused(world: World) -> None:
    for path in ("/balances", "/balances/invoices", "/payments"):
        world.accountant.refused("GET", path, status=422, overdue="true")
    world.accountant.refused("GET", "/balances/invoices", status=422, newest_first="true")


def test_each_balance_and_invoice_filter_works_on_its_own(world: World, owner_engine: Engine) -> None:
    north = make_route(world.admin, "North")
    world.admin.patch(f"/customers/{world.customer['id']}", {"route_id": north["id"]})
    fresh = world.admin.post("/customers", {"code": "C009", "name": "Fresh Shop", "credit_limit": "1000"})
    old = world.rep.post("/orders", world.van_sale(world.packets("1")))
    new = world.rep.post("/orders", world.van_sale(world.packets("2"), customer_id=fresh["id"]))
    age(owner_engine, old["number"], 40)
    age(owner_engine, new["number"], 3)
    get = world.accountant.get

    both = get("/balances")
    assert {r["code"] for r in both["items"]} == {"C001", "C009"}
    late = get("/balances", overdue_only=True)
    assert [r["code"] for r in late["items"]] == ["C001"]
    assert late["totals"] == {"customers": 1, "balance": "127.60", "overdue": "127.60"}
    on_route = get("/balances", route_id=north["id"])
    assert [r["code"] for r in on_route["items"]] == ["C001"]
    assert on_route["totals"]["balance"] == "127.60"

    invoices = get("/balances/invoices", route_id=north["id"])
    assert [r["number"] for r in invoices["items"]] == [old["number"]]
    assert invoices["totals"] == {"invoices": 1, "outstanding": "127.60"}
    assert get("/balances/invoices", customer_id=fresh["id"])["totals"]["invoices"] == 1
