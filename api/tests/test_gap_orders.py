"""Orders: who made, confirmed and cancelled them, who a sale is credited to, what has been paid,
and sums over a filtered list."""

import uuid
from decimal import Decimal
from typing import Any

from alembic import command
from sqlalchemy import Engine, text

from tests.conftest import Session_, World, alembic_config


def _me(session: Session_) -> dict[str, Any]:
    return {"id": session.get("/auth/me")["user"]["id"]}


def _draft(world: World, **extra: Any) -> dict[str, Any]:
    return world.van_sale(world.packets("1"), confirm=False, **extra)


def _quote_body(world: World) -> dict[str, Any]:
    return {"customer_id": world.customer["id"], "warehouse_id": world.van["id"], "lines": world.packets()}


# --- 1. the people on an order -------------------------------------------------------------------------


def test_an_order_names_who_created_confirmed_and_cancelled_it(world: World) -> None:
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com", "Sita Supervisor")

    draft = world.rep.post("/orders", _draft(world))
    assert draft["created_by"]["full_name"] == "Wanjiru Rep"
    assert (draft["confirmed_by"], draft["cancelled_at"], draft["cancelled_by"]) == (None, None, None)

    confirmed = supervisor.post(f"/orders/{draft['id']}/confirm", expect=200)
    assert confirmed["created_by"]["full_name"] == "Wanjiru Rep"
    assert confirmed["confirmed_by"]["full_name"] == "Sita Supervisor"
    assert confirmed["confirmed_at"] is not None and confirmed["rep"]["full_name"] == "Wanjiru Rep"

    # Confirming a confirmed order changes nothing, including who confirmed it.
    again = world.rep.post(f"/orders/{draft['id']}/confirm", expect=200)
    assert again["confirmed_by"]["full_name"] == "Sita Supervisor"

    # A van sale is confirmed by whoever sent it.
    van_sale = world.rep.post("/orders", world.van_sale(world.packets("1")))
    assert van_sale["confirmed_by"]["full_name"] == "Wanjiru Rep"

    other = world.rep.post("/orders", _draft(world))
    cancelled = supervisor.post(f"/orders/{other['id']}/cancel", expect=200)
    assert cancelled["status"] == "cancelled" and cancelled["cancelled_at"] is not None
    assert cancelled["cancelled_by"]["full_name"] == "Sita Supervisor"
    assert cancelled["confirmed_by"] is None
    # Cancelling again keeps the first cancellation.
    assert (
        world.rep.post(f"/orders/{other['id']}/cancel", expect=200)["cancelled_by"]
        == cancelled["cancelled_by"]
    )

    listed = {o["id"]: o for o in supervisor.get("/orders")["items"]}
    assert listed[draft["id"]]["confirmed_by"] == confirmed["confirmed_by"]
    assert listed[other["id"]]["cancelled_by"]["full_name"] == "Sita Supervisor"
    assert supervisor.get(f"/orders/{other['id']}")["cancelled_at"] == cancelled["cancelled_at"]


def test_orders_from_before_the_migration_get_their_people(world: World, owner_engine: Engine) -> None:
    confirmed = world.rep.post("/orders", world.van_sale(world.packets("1")))
    draft = world.rep.post("/orders", _draft(world))
    cancelled = world.rep.post("/orders", _draft(world))
    world.rep.post(f"/orders/{cancelled['id']}/cancel", expect=200)
    rep_id = confirmed["rep_id"]

    config = alembic_config()
    try:
        command.downgrade(config, "0002")  # to before 0003, whatever has come since
        with owner_engine.connect() as connection:
            columns = connection.scalars(
                text("SELECT column_name FROM information_schema.columns WHERE table_name = 'orders'")
            ).all()
            assert "created_by_id" not in columns
    finally:
        command.upgrade(config, "head")

    with owner_engine.begin() as connection:
        connection.execute(text("SELECT set_config('app.tenant_id', :t, true)"), {"t": str(world.company.id)})
        rows = {
            str(r.id): r
            for r in connection.execute(
                text("SELECT id, created_by_id, confirmed_by_id, cancelled_by_id, cancelled_at FROM orders")
            )
        }
    assert len(rows) == 3
    assert all(str(r.created_by_id) == rep_id for r in rows.values())
    assert str(rows[confirmed["id"]].confirmed_by_id) == rep_id
    assert rows[draft["id"]].confirmed_by_id is None
    assert rows[cancelled["id"]].cancelled_by_id is None and rows[cancelled["id"]].cancelled_at is None


# --- 2. crediting a sale to the person who made it -----------------------------------------------------


def test_office_staff_credit_a_sale_to_the_rep(world: World) -> None:
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com", "Sita Supervisor")
    rep_id = _me(world.rep)["id"]

    order = supervisor.post("/orders", world.van_sale(world.packets("2"), rep_id=rep_id))
    assert order["rep"]["full_name"] == "Wanjiru Rep"
    assert order["created_by"]["full_name"] == "Sita Supervisor"
    assert order["confirmed_by"]["full_name"] == "Sita Supervisor"

    assert [o["id"] for o in world.rep.get("/orders")["items"]] == [order["id"]]
    assert world.rep.get(f"/orders/{order['id']}")["id"] == order["id"]
    assert world.rep.get("/orders")["totals"]["total"] == order["total"]
    assert [o["id"] for o in supervisor.get("/orders", rep_id=rep_id)["items"]] == [order["id"]]
    assert supervisor.get("/orders", rep_id=_me(supervisor)["id"])["items"] == []

    # Without naming anyone, or naming yourself, the sale is yours.
    mine = supervisor.post("/orders", _draft(world))
    assert mine["rep"]["full_name"] == "Sita Supervisor"
    assert (
        supervisor.post("/orders", _draft(world, rep_id=_me(supervisor)["id"]))["rep"]["id"]
        == (_me(supervisor)["id"])
    )


def test_who_may_be_named_as_the_rep(world: World, make_company: Any) -> None:
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")
    colleague = world.company.add_user("Sales Rep", "rep2@acme.example.com", "Kamau Rep")
    storekeeper = world.company.add_user("Storekeeper", "store@acme.example.com", "Sam Store")
    leaver = world.company.add_user("Sales Rep", "rep3@acme.example.com", "Lina Leaver")

    # A rep may not record a sale for someone else.
    refused = world.rep.refused("POST", "/orders", _draft(world, rep_id=_me(colleague)["id"]), status=403)
    assert refused["code"] == "forbidden" and refused["detail"] == "You can only record your own sales."
    assert refused["fields"][0]["field"] == "rep_id"
    assert world.rep.get("/orders")["total"] == 0

    # Another company's user is as unknown as an id that never existed.
    stranger = make_company("zeta").sign_in()
    for unknown in (_me(stranger)["id"], str(uuid.uuid4())):
        error = supervisor.refused("POST", "/orders", _draft(world, rep_id=unknown))
        assert error["code"] == "unknown_reference" and error["detail"] == "That person does not exist."
        assert error["fields"][0]["field"] == "rep_id"

    # Someone who cannot sell, or no longer works here.
    error = supervisor.refused("POST", "/orders", _draft(world, rep_id=_me(storekeeper)["id"]))
    assert error["code"] == "cannot_sell" and error["detail"] == "Sam Store cannot make sales."
    assert error["fields"][0]["field"] == "rep_id"
    leaver_id = _me(leaver)["id"]
    world.admin.patch(f"/users/{leaver_id}", {"is_active": False})
    error = supervisor.refused("POST", "/orders", _draft(world, rep_id=leaver_id))
    assert error["code"] == "cannot_sell" and error["detail"] == "Lina Leaver cannot make sales."
    assert supervisor.get("/orders")["total"] == 0

    # The quote takes no rep.
    world.rep.refused("POST", "/orders/quote", {**_quote_body(world), "rep_id": _me(world.rep)["id"]})


def test_sending_an_order_again_returns_the_stored_one(world: World) -> None:
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")
    colleague = world.company.add_user("Sales Rep", "rep2@acme.example.com")
    order_id = str(uuid.uuid4())
    body = _draft(world, id=order_id, rep_id=_me(world.rep)["id"])
    first = supervisor.post("/orders", body)

    # The retry names someone else, and even someone who may not be named: the stored order comes back.
    retry = supervisor.post("/orders", {**body, "rep_id": _me(colleague)["id"]}, expect=200)
    assert retry == first
    assert supervisor.post("/orders", {**body, "rep_id": str(uuid.uuid4())}, expect=200) == first
    assert supervisor.get("/orders")["total"] == 1

    # An id that belongs to somebody else's upload is still a conflict.
    assert world.rep.refused("POST", "/orders", body, status=409)["code"] == "conflict"


# --- 3. what has been paid -----------------------------------------------------------------------------


def _pay(world: World, order: dict[str, Any], amount: str) -> dict[str, Any]:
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


def test_an_order_says_what_has_been_paid_and_what_is_left(world: World) -> None:
    unpaid = world.rep.post("/orders", world.van_sale(world.packets("1")))  # 127.60
    part = world.rep.post("/orders", world.van_sale(world.cartons("1")))  # 2784.00
    settled = world.rep.post("/orders", world.van_sale(world.packets("2")))  # 255.20
    rejected = world.rep.post("/orders", world.van_sale(world.packets("3")))  # 382.80
    draft = world.rep.post("/orders", _draft(world))
    cancelled = world.rep.post("/orders", _draft(world))
    world.rep.post(f"/orders/{cancelled['id']}/cancel", expect=200)

    _pay(world, part, "1000.00")
    _pay(world, part, "84.00")
    _pay(world, settled, "255.20")
    bounced = _pay(world, rejected, "382.80")
    world.accountant.post(f"/payments/{bounced['id']}/reject", {"note": "No such code"}, expect=200)

    shown = {o["id"]: o for o in world.rep.get("/orders")["items"]}
    assert len(shown) == 6
    assert (shown[unpaid["id"]]["paid"], shown[unpaid["id"]]["outstanding"]) == ("0.00", "127.60")
    assert (shown[part["id"]]["paid"], shown[part["id"]]["outstanding"]) == ("1084.00", "1700.00")
    assert (shown[settled["id"]]["paid"], shown[settled["id"]]["outstanding"]) == ("255.20", "0.00")
    assert (shown[rejected["id"]]["paid"], shown[rejected["id"]]["outstanding"]) == ("0.00", "382.80")
    for order in (draft, cancelled):
        assert (shown[order["id"]]["paid"], shown[order["id"]]["outstanding"]) == ("0.00", None)
    assert shown[part["id"]]["price_list"] == {
        "id": world.price_list["id"],
        "name": "Standard",
        "currency": "KES",
    }
    assert world.rep.get(f"/orders/{part['id']}")["outstanding"] == "1700.00"

    # The accounts module says the same about every invoice still open.
    invoices = world.accountant.get("/balances/invoices")["items"]
    assert len(invoices) == 3
    for invoice in invoices:
        order = shown[invoice["order_id"]]
        assert (order["paid"], order["outstanding"], order["total"]) == (
            invoice["paid"],
            invoice["outstanding"],
            invoice["total"],
        )


def test_a_page_of_orders_costs_no_query_per_order(world: World) -> None:
    from sqlalchemy import event

    from tandaza.core.db import get_sessionmaker

    for _ in range(3):
        world.rep.post("/orders", world.van_sale(world.packets("1")))

    def count_queries() -> int:
        engine = get_sessionmaker().kw["bind"]
        seen: list[str] = []

        def record(_: Any, __: Any, statement: str, *args: Any) -> None:
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            world.rep.get("/orders")
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(seen)

    few = count_queries()
    for _ in range(5):
        world.rep.post("/orders", world.van_sale(world.packets("1")))
    assert count_queries() == few


# --- 4. sums over a filtered list ----------------------------------------------------------------------


def test_totals_add_up_the_confirmed_orders_across_every_page(world: World) -> None:
    second = world.admin.post("/customers", {"code": "C002", "name": "Zuri Stores"})
    a = world.rep.post("/orders", world.van_sale(world.cartons("1")))  # 2784.00
    b = world.rep.post("/orders", world.van_sale(world.packets("5")))  # 638.00
    c = world.rep.post("/orders", {**world.van_sale(world.packets("2")), "customer_id": second["id"]})
    world.rep.post("/orders", _draft(world))  # a draft is not a sale
    gone = world.rep.post("/orders", _draft(world))
    world.rep.post(f"/orders/{gone['id']}/cancel", expect=200)
    _pay(world, a, "1000.00")
    bounced = _pay(world, b, "100.00")
    world.accountant.post(f"/payments/{bounced['id']}/reject", {"note": "Bounced"}, expect=200)

    def expected(rows: list[dict[str, Any]]) -> dict[str, Any]:
        confirmed = [o for o in rows if o["status"] == "confirmed"]
        total = sum((Decimal(o["total"]) for o in confirmed), Decimal(0))
        paid = sum((Decimal(o["paid"]) for o in confirmed), Decimal(0))
        return {
            "orders": len(confirmed),
            "subtotal": f"{sum((Decimal(o['subtotal']) for o in confirmed), Decimal(0)):.2f}",
            "tax_total": f"{sum((Decimal(o['tax_total']) for o in confirmed), Decimal(0)):.2f}",
            "total": f"{total:.2f}",
            "paid": f"{paid:.2f}",
            "outstanding": f"{total - paid:.2f}",
        }

    everything = world.rep.get("/orders", limit=200)
    assert everything["total"] == 5 and len(everything["items"]) == 5
    assert everything["totals"] == expected(everything["items"])
    assert everything["totals"] == {
        "orders": 3,
        "subtotal": "3170.00",
        "tax_total": "507.20",
        "total": "3677.20",
        "paid": "1000.00",
        "outstanding": "2677.20",
    }

    # One row per page gives the same sums as all of them on one page.
    one = world.rep.get("/orders", limit=1, offset=3)
    assert len(one["items"]) == 1 and one["total"] == 5 and one["totals"] == everything["totals"]

    # Each filter changes them.
    by_customer = world.rep.get("/orders", limit=200, customer_id=second["id"])
    assert by_customer["totals"] == expected(by_customer["items"]) and by_customer["totals"]["orders"] == 1
    assert by_customer["totals"]["total"] == c["total"]
    by_search = world.rep.get("/orders", q="Zuri")
    assert by_search["totals"]["total"] == c["total"]
    by_status = world.rep.get("/orders", status="draft")
    assert by_status["total"] == 1 and by_status["totals"]["orders"] == 0
    assert by_status["totals"]["total"] == "0.00" and by_status["totals"]["outstanding"] == "0.00"
    assert world.rep.get("/orders", status="confirmed")["totals"] == everything["totals"]
    by_warehouse = world.rep.get("/orders", warehouse_id=world.store["id"])
    assert by_warehouse["total"] == 0 and by_warehouse["totals"]["orders"] == 0
    by_day = world.rep.get("/orders", date_from="2000-01-01", date_to="2000-01-02")
    assert by_day["totals"]["orders"] == 0 and by_day["totals"]["paid"] == "0.00"


def test_totals_only_cover_the_orders_a_person_may_see(world: World) -> None:
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")
    colleague = world.company.add_user("Sales Rep", "rep2@acme.example.com")
    mine = world.rep.post("/orders", world.van_sale(world.packets("1")))
    _pay(world, mine, "50.00")
    theirs = supervisor.post("/orders", world.van_sale(world.cartons("1"), rep_id=_me(colleague)["id"]))

    assert world.rep.get("/orders")["totals"] == {
        "orders": 1,
        "subtotal": "110.00",
        "tax_total": "17.60",
        "total": "127.60",
        "paid": "50.00",
        "outstanding": "77.60",
    }
    assert colleague.get("/orders")["totals"]["total"] == theirs["total"]
    # Naming a rep in the filter cannot widen what a rep sees.
    assert world.rep.get("/orders", rep_id=_me(colleague)["id"])["totals"]["orders"] == 1
    everyone = supervisor.get("/orders")["totals"]
    assert everyone["orders"] == 2 and everyone["total"] == "2911.60"
    assert supervisor.get("/orders", rep_id=_me(colleague)["id"])["totals"]["total"] == theirs["total"]


# --- 5. the base unit beside stock figures -------------------------------------------------------------


def test_stock_figures_say_what_they_are_counted_in(world: World) -> None:
    quote = world.rep.post("/orders/quote", _quote_body(world), expect=200)
    assert [s["base_unit"] for s in quote["stock"]] == ["Packet"]
    items = world.rep.get("/orders/sellable", customer_id=world.customer["id"], warehouse_id=world.van["id"])[
        "items"
    ]
    assert len(items) == 2 and {i["base_unit"] for i in items} == {"Packet"}
    assert {i["unit_name"] for i in items} == {"Packet", "Carton"}
