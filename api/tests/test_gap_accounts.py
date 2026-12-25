"""Accounts gaps: what stayed on a payment, sums over lists, ageing, and the statement."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import Engine, text

from tests.conftest import Company, Session_, World


def age(owner_engine: Engine, number: str, days: int) -> None:
    """Make an order older. The ledgers cannot be rewritten through the API, so reach round it."""
    with owner_engine.begin() as connection:
        connection.execute(text("ALTER TABLE orders NO FORCE ROW LEVEL SECURITY"))
        connection.execute(
            text("UPDATE orders SET ordered_at = :then WHERE number = :n"),
            {"then": datetime.now(UTC) - timedelta(days=days), "n": number},
        )
        connection.execute(text("ALTER TABLE orders FORCE ROW LEVEL SECURITY"))


def make_route(admin: Session_, name: str) -> dict[str, Any]:
    region = admin.post("/geography/regions", {"name": f"{name} region"})
    territory = admin.post("/geography/territories", {"region_id": region["id"], "name": f"{name} territory"})
    route: dict[str, Any] = admin.post("/geography/routes", {"territory_id": territory["id"], "name": name})
    return route


def pay(
    who: Session_, customer: dict[str, Any], amount: str, *allocations: tuple[str, str], **extra: Any
) -> dict[str, Any]:
    body = {
        "customer_id": customer["id"],
        "amount": amount,
        "method": "cash",
        "allocations": [{"order_id": o, "amount": a} for o, a in allocations],
        **extra,
    }
    payment: dict[str, Any] = who.post("/payments", body)
    return payment


def everything(session: Session_, path: str, **params: Any) -> dict[str, Any]:
    result: dict[str, Any] = session.get(path, limit=200, **params)
    return result


def add(rows: list[dict[str, Any]], key: str) -> Decimal:
    return sum((Decimal(r[key]) for r in rows), Decimal("0"))


# --- 1. what stayed on a payment -----------------------------------------------------------------------


def test_unallocated_is_what_was_paid_ahead_and_nothing_once_rejected(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.cartons("1")))  # 2784.00
    payment = pay(world.rep, world.customer, "1000.00", (order["id"], "400.00"))
    assert payment["unallocated"] == "600.00"
    assert world.rep.get(f"/payments/{payment['id']}")["unallocated"] == "600.00"
    assert pay(world.rep, world.customer, "50.00")["unallocated"] == "50.00"
    assert pay(world.rep, world.customer, "70.00", (order["id"], "70.00"))["unallocated"] == "0.00"

    rejected = world.accountant.post(
        f"/payments/{payment['id']}/reject", {"note": "No such code"}, expect=200
    )
    assert rejected["unallocated"] == "0.00"
    listed = world.accountant.get("/payments")["items"]
    assert {p["number"]: p["unallocated"] for p in listed}[payment["number"]] == "0.00"


# --- 2. sums over the filtered payments ----------------------------------------------------------------


def test_payment_totals_cover_every_page_and_skip_rejected(world: World) -> None:
    first = pay(world.rep, world.customer, "100.00")
    second = pay(world.rep, world.customer, "250.50")
    third = pay(world.rep, world.customer, "40.00")
    world.accountant.post(f"/payments/{second['id']}/confirm", expect=200)
    world.accountant.post(f"/payments/{third['id']}/reject", {"note": "Bounced"}, expect=200)
    del first

    page = world.accountant.get("/payments", limit=1)
    assert len(page["items"]) == 1 and page["total"] == 3
    assert page["totals"] == {"payments": 2, "amount": "350.50", "waiting": 1, "waiting_amount": "100.00"}

    # The sums follow the filters, and equal the sum of the rows over all pages.
    confirmed = world.accountant.get("/payments", status="confirmed", limit=1)
    assert confirmed["totals"] == {
        "payments": 1,
        "amount": "250.50",
        "waiting": 0,
        "waiting_amount": "0.00",
    }
    rejected = world.accountant.get("/payments", status="rejected")
    assert rejected["total"] == 1
    assert rejected["totals"] == {"payments": 0, "amount": "0.00", "waiting": 0, "waiting_amount": "0.00"}
    rows = everything(world.accountant, "/payments")["items"]
    live = [r for r in rows if r["status"] != "rejected"]
    assert add(live, "amount") == Decimal(page["totals"]["amount"])
    assert add([r for r in rows if r["status"] == "pending"], "amount") == Decimal(
        page["totals"]["waiting_amount"]
    )


def test_payment_totals_hold_only_what_a_person_collected(world: World) -> None:
    other_rep = world.company.add_user("Sales Rep", "rep2@acme.example.com")
    pay(world.rep, world.customer, "100.00")
    pay(other_rep, world.customer, "999.00")

    mine = world.rep.get("/payments")
    assert mine["total"] == 1
    assert mine["totals"] == {"payments": 1, "amount": "100.00", "waiting": 1, "waiting_amount": "100.00"}
    assert world.accountant.get("/payments")["totals"]["amount"] == "1099.00"
    # Asking for someone else's payments by id changes nothing for a person without view-all.
    other_id = other_rep.get("/auth/me")["user"]["id"]
    assert world.rep.get("/payments", received_by_id=other_id)["totals"]["amount"] == "100.00"


# --- 3. balances and ageing ----------------------------------------------------------------------------


def two_customers(world: World, owner_engine: Engine) -> dict[str, Any]:
    """Baraka (on route North): an old order SO-1 and a new one SO-2. Duka (no route): one old order."""
    north = make_route(world.admin, "North")
    world.admin.patch(f"/customers/{world.customer['id']}", {"route_id": north["id"]})
    duka = world.admin.post("/customers", {"code": "C002", "name": "Duka Moja", "credit_limit": "1000"})
    old = world.rep.post("/orders", world.van_sale(world.cartons("1")))  # 2784.00
    new = world.rep.post("/orders", world.van_sale(world.packets("10")))  # 1276.00
    other = world.rep.post("/orders", world.van_sale(world.packets("5"), customer_id=duka["id"]))  # 638.00
    age(owner_engine, old["number"], 45)
    age(owner_engine, new["number"], 5)
    age(owner_engine, other["number"], 31)
    return {"north": north, "duka": duka, "old": old, "new": new, "other": other}


def test_balances_say_how_old_what_is_owed_is(world: World, owner_engine: Engine) -> None:
    d = two_customers(world, owner_engine)
    pay(world.rep, world.customer, "1000.00", (d["old"]["id"], "1000.00"))

    page = world.accountant.get("/balances", owing_only=False)
    rows = {r["code"]: r for r in page["items"]}
    baraka, duka = rows["C001"], rows["C002"]
    assert baraka["route"] == {"id": d["north"]["id"], "name": "North"} and duka["route"] is None
    assert baraka["balance"] == "3060.00"  # 2784 + 1276 - 1000
    assert baraka["overdue"] == "1784.00"  # the old order, less what was set against it
    assert duka["overdue"] == "638.00"
    assert datetime.fromisoformat(baraka["oldest_unpaid_at"]) < datetime.now(UTC) - timedelta(days=44)
    assert page["totals"] == {"customers": 2, "balance": "3698.00", "overdue": "2422.00"}

    only = world.accountant.get("/balances", overdue_only=True, route_id=d["north"]["id"])
    assert [r["code"] for r in only["items"]] == ["C001"]
    assert only["totals"] == {"customers": 1, "balance": "3060.00", "overdue": "1784.00"}


def test_a_customer_with_nothing_unpaid_has_no_oldest_date(world: World) -> None:
    pay(world.rep, world.customer, "50.00")  # paid ahead
    [row] = world.accountant.get("/balances", owing_only=False)["items"]
    assert (row["balance"], row["overdue"], row["oldest_unpaid_at"], row["route"]) == (
        "-50.00",
        "0.00",
        None,
        None,
    )


def test_balance_totals_equal_the_rows_over_all_pages(world: World, owner_engine: Engine) -> None:
    two_customers(world, owner_engine)
    small = world.accountant.get("/balances", owing_only=False, limit=1)
    assert len(small["items"]) == 1
    big = everything(world.accountant, "/balances", owing_only=False)
    assert small["totals"] == big["totals"]
    assert add(big["items"], "balance") == Decimal(big["totals"]["balance"])
    assert add(big["items"], "overdue") == Decimal(big["totals"]["overdue"])


def test_overdue_means_what_the_home_screen_means(world: World, owner_engine: Engine) -> None:
    d = two_customers(world, owner_engine)
    pay(world.rep, world.customer, "500.00", (d["old"]["id"], "500.00"))
    rejected = pay(world.rep, world.customer, "2000.00", (d["old"]["id"], "2000.00"))
    world.accountant.post(f"/payments/{rejected['id']}/reject", {"note": "Bounced"}, expect=200)

    home = world.accountant.get("/overview")["attention"]["overdue"]
    listed = world.accountant.get("/balances", overdue_only=True, owing_only=False)
    assert listed["totals"]["customers"] == home["count"] == 2
    assert (
        listed["totals"]["overdue"] == home["amount"] == "2922.00"
    )  # 2284 + 638: the rejected one no longer counts


def test_other_companys_ids_find_nothing(
    world: World, make_company: Callable[[str], Company], owner_engine: Engine
) -> None:
    d = two_customers(world, owner_engine)
    stranger = make_company("other")
    admin = stranger.sign_in()
    foreign_customer = admin.post("/customers", {"code": "X1", "name": "Foreign", "credit_limit": "10"})
    foreign_route = make_route(admin, "Elsewhere")

    nothing = {"customers": 0, "balance": "0.00", "overdue": "0.00"}
    # Each company asking with the other's ids gets an empty list, the same as for an id that is nobody's.
    for asker, params in (
        (world.accountant, {"customer_id": foreign_customer["id"]}),
        (world.accountant, {"route_id": foreign_route["id"]}),
        (world.accountant, {"customer_id": foreign_customer["id"], "route_id": foreign_route["id"]}),
        (admin, {"customer_id": d["duka"]["id"]}),
        (admin, {"route_id": d["north"]["id"]}),
        (admin, {"customer_id": uuid4()}),
    ):
        result = asker.get("/balances", owing_only=False, **params)
        assert result["items"] == [] and result["totals"] == nothing

    # Someone else's customer, order or route in the unpaid-invoice list: empty, not an error.
    for params in (
        {"customer_id": d["duka"]["id"]},
        {"order_id": d["old"]["id"]},
        {"route_id": d["north"]["id"]},
    ):
        result = admin.get("/balances/invoices", **params)
        assert result["items"] == [] and result["totals"] == {"invoices": 0, "outstanding": "0.00"}
    for params in (
        {"customer_id": foreign_customer["id"]},
        {"order_id": foreign_customer["id"]},
        {"route_id": foreign_route["id"]},
    ):
        result = world.accountant.get("/balances/invoices", **params)
        assert result["items"] == [] and result["totals"] == {"invoices": 0, "outstanding": "0.00"}
    world.accountant.get(f"/balances/customers/{foreign_customer['id']}/statement", expect=404)


# --- 4. the statement ----------------------------------------------------------------------------------


def test_the_statement_can_run_newest_first_and_says_whose_it_is(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.cartons("1")))
    payment = pay(world.rep, world.customer, "1000.00", (order["id"], "1000.00"))
    world.accountant.post(f"/payments/{payment['id']}/reject", {"note": "Bounced"}, expect=200)
    path = f"/balances/customers/{world.customer['id']}/statement"

    oldest = world.accountant.get(path)
    newest = world.accountant.get(path, newest_first=True)
    assert [(line["id"], line["balance"]) for line in newest["items"]] == [
        (line["id"], line["balance"]) for line in reversed(oldest["items"])
    ]
    assert [line["balance"] for line in newest["items"]] == ["2784.00", "1784.00", "2784.00"]
    for page in (oldest, newest):
        assert page["customer"]["code"] == "C001" and page["customer"]["name"] == "Baraka Mini Mart"
        assert page["balance"] == "2784.00" and page["total"] == 3

    # Paging works the same way in both orders.
    second = world.accountant.get(path, newest_first=True, limit=1, offset=1)
    assert [line["id"] for line in second["items"]] == [newest["items"][1]["id"]]
    assert second["balance"] == "2784.00"


# --- 5. unpaid invoices --------------------------------------------------------------------------------


def test_open_invoices_can_be_searched_and_summed(world: World, owner_engine: Engine) -> None:
    d = two_customers(world, owner_engine)
    pay(world.rep, world.customer, "1000.00", (d["old"]["id"], "1000.00"))
    get = world.accountant.get

    everyone = get("/balances/invoices", limit=1)
    assert everyone["total"] == 3 and everyone["totals"] == {"invoices": 3, "outstanding": "3698.00"}
    [first] = everyone["items"]
    assert first["number"] == d["old"]["number"] and first["overdue"] is True
    assert first["customer"] == {
        "id": world.customer["id"],
        "code": "C001",
        "name": "Baraka Mini Mart",
        "channel": "general_trade",
    }
    assert first["customer_id"] == world.customer["id"] and first["customer_name"] == "Baraka Mini Mart"
    assert first["outstanding"] == "1784.00"

    rows = everything(world.accountant, "/balances/invoices")["items"]
    assert add(rows, "outstanding") == Decimal("3698.00")
    assert {r["number"]: r["overdue"] for r in rows} == {
        d["old"]["number"]: True,
        d["new"]["number"]: False,
        d["other"]["number"]: True,
    }

    late = get("/balances/invoices", overdue_only=True)
    assert late["totals"] == {"invoices": 2, "outstanding": "2422.00"}
    assert get("/balances/invoices", order_id=d["new"]["id"])["totals"] == {
        "invoices": 1,
        "outstanding": "1276.00",
    }
    assert get("/balances/invoices", route_id=d["north"]["id"])["totals"]["invoices"] == 2
    assert get("/balances/invoices", q="duka")["totals"] == {"invoices": 1, "outstanding": "638.00"}
    assert get("/balances/invoices", q="C001")["totals"]["invoices"] == 2
    assert get("/balances/invoices", q=d["new"]["number"])["totals"]["invoices"] == 1


def test_a_rejected_payment_no_longer_reduces_what_is_outstanding(world: World, owner_engine: Engine) -> None:
    d = two_customers(world, owner_engine)
    payment = pay(world.rep, world.customer, "2784.00", (d["old"]["id"], "2784.00"))
    before = world.accountant.get("/balances/invoices", customer_id=world.customer["id"])
    assert before["totals"] == {"invoices": 1, "outstanding": "1276.00"}
    world.accountant.post(f"/payments/{payment['id']}/reject", {"note": "Bounced"}, expect=200)
    after = world.accountant.get("/balances/invoices", customer_id=world.customer["id"])
    assert after["totals"] == {"invoices": 2, "outstanding": "4060.00"}
    assert after["items"][0]["overdue"] is True


def test_these_routes_still_need_only_balances_view(world: World) -> None:
    keeper = world.company.add_user("Storekeeper", "stores@acme.example.com")
    for path in ("/balances", "/balances/invoices", f"/balances/customers/{world.customer['id']}/statement"):
        keeper.refused("GET", path, status=403)
    world.rep.get("/balances/invoices")
    world.accountant.get("/balances", overdue_only=False)
    world.accountant.refused("GET", "/balances", status=422, overdue="yes please")
