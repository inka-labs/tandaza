"""The home screen's data: one request, and each role gets its own day."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, text

from tests.conftest import World

NAIROBI = ZoneInfo("Africa/Nairobi")


def test_the_day_adds_up_and_each_role_sees_its_own(world: World, owner_engine: Engine) -> None:
    order = world.rep.post("/orders", world.van_sale(world.cartons("2")))  # 5568.00
    world.rep.post("/orders", world.van_sale(world.packets("5"), confirm=False))  # a draft: not a sale yet
    world.rep.post(
        "/payments",
        {
            "customer_id": world.customer["id"],
            "amount": "4000.00",
            "method": "cash",
            "allocations": [{"order_id": order["id"], "amount": "4000.00"}],
        },
    )
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")
    other_rep = world.company.add_user("Sales Rep", "rep2@acme.example.com")
    keeper = world.company.add_user("Storekeeper", "stores@acme.example.com")

    home = supervisor.get("/overview")
    day = home["day"]
    assert day["date"] == datetime.now(NAIROBI).date().isoformat()
    assert (day["sold"], day["collected"], day["out_on_credit"]) == ("5568.00", "4000.00", "1568.00")
    assert (day["orders"], day["vans"], day["payments"], day["payments_received"]) == (1, 1, 1, "4000.00")
    assert day["sold_yesterday_by_now"] == "0.00"
    assert len(day["history"]) == 14 and day["history"][-1] == {
        "date": day["date"],
        "sold": "5568.00",
        "collected": "4000.00",
    }
    assert all(point["sold"] == "0.00" for point in day["history"][:-1])

    [van] = home["vans"]
    assert van["warehouse"]["name"] == "Van KDA 001A" and van["rep"]["full_name"] == "Wanjiru Rep"
    assert (van["sold"], van["collected"], van["orders"]) == ("5568.00", "4000.00", 1)
    assert (van["loaded"], van["on_hand"], van["stock_left_percent"]) == ("120.000", "72.000", 60)
    assert van["low_products"] == 0 and van["loading_since"] is None and van["last_sale_at"] is not None

    attention = home["attention"]
    assert attention["payments_waiting"] == {"count": 1, "amount": "4000.00"}
    assert attention["rejected_payments"] == [] and attention["overdue"] == {
        "count": 0,
        "amount": "0.00",
        "after_days": 30,
    }

    # The rep who made the sale sees the same day; a rep who sold nothing sees an empty one, and no van.
    assert world.rep.get("/overview")["day"]["sold"] == "5568.00"
    theirs = other_rep.get("/overview")
    assert (theirs["day"]["sold"], theirs["day"]["orders"], theirs["vans"]) == ("0.00", 0, [])
    assert theirs["attention"]["payments_waiting"] == {"count": 0, "amount": "0.00"}

    # A storekeeper has no sales or collections to see, only stock. That includes every van's stock,
    # because a van running low is theirs to act on, but none of the money a van took.
    stores = keeper.get("/overview")
    assert stores["day"] is None
    [their_van] = stores["vans"]
    assert their_van["warehouse"]["id"] == van["warehouse"]["id"]
    assert (their_van["on_hand"], their_van["loaded"]) == (van["on_hand"], van["loaded"])
    assert (their_van["sold"], their_van["collected"], their_van["orders"], their_van["last_sale_at"]) == (
        None,
        None,
        None,
        None,
    )
    assert stores["attention"]["payments_waiting"] is None and stores["attention"]["overdue"] is None
    assert stores["attention"]["low_stock"] == []

    # Another day has its own figures.
    yesterday = (datetime.now(NAIROBI).date() - timedelta(days=1)).isoformat()
    past = supervisor.get("/overview", day=yesterday)["day"]
    assert (past["sold"], past["sold_yesterday_by_now"]) == ("0.00", None)


def test_what_needs_attention(world: World, owner_engine: Engine) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets("10")))
    payment = world.rep.post(
        "/payments",
        {
            "customer_id": world.customer["id"],
            "amount": "100.00",
            "method": "mpesa",
            "reference": "QJK4H7Q2XN",
        },
    )
    world.accountant.post(f"/payments/{payment['id']}/reject", {"note": "Code not found"}, expect=200)

    rejected = world.rep.get("/overview")["attention"]["rejected_payments"]
    assert [(p["number"], p["amount"], p["reason"], p["rejected_by"]["full_name"]) for p in rejected] == [
        ("RC-000001", "100.00", "Code not found", "Otieno Accounts")
    ]
    assert rejected[0]["customer"]["name"] == "Baraka Mini Mart"

    # The sale is aged 40 days. The ledgers cannot be rewritten through the API, which is the point,
    # so the test reaches round it as the database owner.
    with owner_engine.begin() as connection:
        connection.execute(text("ALTER TABLE orders NO FORCE ROW LEVEL SECURITY"))
        connection.execute(
            text("UPDATE orders SET ordered_at = :then"), {"then": datetime.now(UTC) - timedelta(days=40)}
        )
        connection.execute(text("ALTER TABLE orders FORCE ROW LEVEL SECURITY"))
    overdue = world.accountant.get("/overview")["attention"]["overdue"]
    assert overdue == {"count": 1, "amount": order["total"], "after_days": 30}

    # The main store received 240 packets and 120 went out to the van this week, about 17 a day.
    # With 12 left it is below a day's outflow.
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": world.product["id"],
            "quantity": "-108",
            "entry_type": "adjustment",
        },
    )
    [low] = world.admin.get("/overview")["attention"]["low_stock"]
    assert (low["warehouse"]["name"], low["product"]["sku"], low["on_hand"]) == (
        "Main store",
        "TEA-250",
        "12.000",
    )
    assert float(low["daily_need"]) > 12


def test_the_day_book_lists_what_the_role_may_see(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets("2")))
    world.rep.post("/payments", {"customer_id": world.customer["id"], "amount": "50.00", "method": "cash"})
    keeper = world.company.add_user("Storekeeper", "stores@acme.example.com")
    other_rep = world.company.add_user("Sales Rep", "rep2@acme.example.com")

    # An administrator sees everything, newest first: the payment, the order, then the stock that
    # was set up before them (a transfer and a delivery).
    book = world.admin.get("/overview/book")
    assert book["total"] == 4
    assert [(e["kind"], e["number"], e["status"]) for e in book["items"]] == [
        ("payment", "RC-000001", "pending"),
        ("order", "SO-000001", "confirmed"),
        ("transfer", "TR-000001", "recorded"),
        ("receipt", "GR-000001", "recorded"),
    ]
    payment, sale, transfer, receipt = book["items"]
    assert (payment["title"], payment["amount"], payment["method"]) == ("Baraka Mini Mart", "50.00", "cash")
    assert (sale["id"], sale["amount"], sale["by"]["full_name"]) == (
        order["id"],
        order["total"],
        "Wanjiru Rep",
    )
    assert (transfer["title"], transfer["quantity"], transfer["amount"]) == (
        "Main store to Van KDA 001A",
        "120.000",
        None,
    )
    assert (receipt["title"], receipt["quantity"]) == ("Main store", "240.000")

    # A rep sees their own documents and stock; a storekeeper only stock; another rep only stock.
    assert [e["kind"] for e in world.rep.get("/overview/book")["items"]] == [
        "payment",
        "order",
        "transfer",
        "receipt",
    ]
    assert [e["kind"] for e in keeper.get("/overview/book")["items"]] == ["transfer", "receipt"]
    assert [e["kind"] for e in other_rep.get("/overview/book")["items"]] == ["transfer", "receipt"]

    # It pages like every other list.
    page = world.admin.get("/overview/book", limit=2, offset=1)
    assert page["total"] == 4 and [e["kind"] for e in page["items"]] == ["order", "transfer"]
    yesterday = (datetime.now(NAIROBI).date() - timedelta(days=1)).isoformat()
    assert world.admin.get("/overview/book", day=yesterday)["total"] == 0
