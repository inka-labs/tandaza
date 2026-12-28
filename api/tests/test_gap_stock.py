"""Stock: deliveries as one document, switched-off warehouses, entries that name their unit and order,
narrower lists, the low-stock rule, and packs and prices that can be corrected."""

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Barrier
from typing import Any
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from tandaza.main import app
from tests.conftest import API, Company, Session_, World

# --- helpers -------------------------------------------------------------------------------------------


def at_once(count: int, request: Any) -> list[int]:
    """Send `count` requests at the same instant, each on its own connection, and return the statuses."""
    barrier = Barrier(count)

    def go(index: int) -> int:
        with TestClient(app, raise_server_exceptions=False) as client:
            barrier.wait(timeout=10)
            status: int = request(client, index).status_code
            return status

    with ThreadPoolExecutor(max_workers=count) as pool:
        return sorted(pool.map(go, range(count)))


def new_product(admin: Session_, sku: str, name: str, *units: tuple[str, str]) -> dict[str, Any]:
    packs = units or (("Piece", "1"),)
    product: dict[str, Any] = admin.post(
        "/catalog/products",
        {"sku": sku, "name": name, "units": [{"name": n, "factor": f} for n, f in packs]},
    )
    return product


def delivery(world: World, products: list[dict[str, Any]], **extra: Any) -> dict[str, Any]:
    return {
        "warehouse_id": world.store["id"],
        "lines": [{"product_id": p["id"], "quantity": str(10 * (i + 1))} for i, p in enumerate(products)],
        **extra,
    }


def three_products(world: World) -> list[dict[str, Any]]:
    return [
        new_product(world.admin, "SUG-1", "Sugar 1kg"),
        new_product(world.admin, "RIC-1", "Rice 2kg"),
        new_product(world.admin, "OIL-1", "Cooking Oil 1L"),
    ]


def on_hand_of(world: World, warehouse: dict[str, Any], product: dict[str, Any]) -> str:
    rows = world.admin.get(
        "/inventory/balances", warehouse_id=warehouse["id"], product_id=product["id"], include_zero=True
    )["items"]
    return str(rows[0]["quantity"]) if rows else "0.000"


def other_company(make_company: Any) -> tuple[Company, Session_, dict[str, Any], dict[str, Any]]:
    other = make_company("other")
    admin = other.sign_in()
    warehouse = admin.post("/inventory/warehouses", {"code": "O1", "name": "Other store"})
    product = new_product(admin, "OTH-1", "Other Thing")
    return other, admin, warehouse, product


# --- 1. a delivery is one document ---------------------------------------------------------------------


def test_a_delivery_of_three_products_is_one_document(world: World) -> None:
    sugar, rice, oil = products = three_products(world)
    entries = world.admin.post("/inventory/receipts", delivery(world, products, note="Truck KDB 123"))

    assert len(entries) == 3
    assert {e["entry_type"] for e in entries} == {"receipt"}
    assert {e["reference_type"] for e in entries} == {"manual"}
    assert len({e["reference_id"] for e in entries}) == 1  # one reference: one document
    assert [(e["product"]["sku"], e["quantity"], e["note"]) for e in entries] == [
        ("SUG-1", "10.000", "Truck KDB 123"),
        ("RIC-1", "20.000", "Truck KDB 123"),
        ("OIL-1", "30.000", "Truck KDB 123"),
    ]
    assert [on_hand_of(world, world.store, p) for p in (sugar, rice, oil)] == ["10.000", "20.000", "30.000"]

    # The statement can show the whole delivery, and nothing else, from the shared reference.
    reference = entries[0]["reference_id"]
    page = world.admin.get("/inventory/entries", reference_id=reference)
    assert page["total"] == 3 and {e["id"] for e in page["items"]} == {e["id"] for e in entries}

    # The home screen's day book shows it as one line: the tea delivery and transfer from the world
    # fixture are the other two stock documents.
    book = world.admin.get("/overview/book")
    deliveries = [e for e in book["items"] if e["id"] == reference]
    assert len(deliveries) == 1
    assert (deliveries[0]["kind"], deliveries[0]["title"], deliveries[0]["quantity"]) == (
        "receipt",
        "Main store",
        "60.000",
    )
    assert book["total"] == 3


def test_a_delivery_counts_packs_and_names_the_bad_line(world: World) -> None:
    sugar, rice, oil = three_products(world)
    entries = world.admin.post(
        "/inventory/receipts",
        {
            "warehouse_id": world.store["id"],
            "lines": [
                {"product_id": world.product["id"], "product_unit_id": world.carton, "quantity": "2"},
                {"product_id": sugar["id"], "quantity": "5"},
            ],
        },
    )
    assert [e["quantity"] for e in entries] == ["48.000", "5.000"]  # two cartons of 24
    assert world.on_hand(world.store) == "168.000"

    body = {
        "warehouse_id": world.store["id"],
        "lines": [
            {"product_id": sugar["id"], "quantity": "5"},
            {"product_id": rice["id"], "quantity": "5"},
            {"product_id": oil["id"], "product_unit_id": world.carton, "quantity": "5"},  # not oil's pack
        ],
    }
    error = world.admin.refused("POST", "/inventory/receipts", body)
    assert (error["code"], error["fields"][0]["field"]) == ("unknown_reference", "lines.2.product_unit_id")

    body["lines"][2] = {"product_id": str(uuid.uuid4()), "quantity": "5"}
    error = world.admin.refused("POST", "/inventory/receipts", body)
    assert (error["code"], error["fields"][0]["field"]) == ("unknown_reference", "lines.2.product_id")

    body["lines"][2] = {
        "product_id": world.product["id"],
        "product_unit_id": world.carton,
        "quantity": "99999999999",
    }
    error = world.admin.refused("POST", "/inventory/receipts", body)
    assert (error["code"], error["fields"][0]["field"]) == ("invalid_quantity", "lines.2.quantity")

    # All or nothing: the two good lines before the bad one left nothing behind.
    assert on_hand_of(world, world.store, rice) == "0.000"
    assert on_hand_of(world, world.store, oil) == "0.000"
    assert on_hand_of(world, world.store, sugar) == "5.000"  # only the first, good delivery


def test_a_delivery_refuses_what_a_form_could_get_wrong(world: World) -> None:
    sugar, _, _ = three_products(world)
    line = {"product_id": sugar["id"], "quantity": "5"}
    stock = world.store["id"]

    twice = world.admin.refused("POST", "/inventory/receipts", {"warehouse_id": stock, "lines": [line, line]})
    assert twice["code"] == "invalid_request" and "one line only" in twice["detail"]
    world.admin.refused("POST", "/inventory/receipts", {"warehouse_id": stock, "lines": []})
    many = [{"product_id": str(uuid.uuid4()), "quantity": "1"} for _ in range(201)]
    world.admin.refused("POST", "/inventory/receipts", {"warehouse_id": stock, "lines": many})
    world.admin.refused(
        "POST", "/inventory/receipts", {"warehouse_id": stock, "lines": [{**line, "quantity": "-1"}]}
    )
    world.admin.refused(
        "POST", "/inventory/receipts", {"warehouse_id": stock, "lines": [{**line, "quantity": "0"}]}
    )

    unknown = world.admin.refused(
        "POST", "/inventory/receipts", {"warehouse_id": str(uuid.uuid4()), "lines": [line]}
    )
    assert (unknown["code"], unknown["fields"][0]["field"]) == ("unknown_reference", "warehouse_id")

    # A delivery may not be dated in the future.
    future = datetime.now(UTC).replace(year=datetime.now(UTC).year + 1).isoformat()
    world.admin.refused(
        "POST", "/inventory/receipts", {"warehouse_id": stock, "lines": [line], "occurred_at": future}
    )


def test_a_delivery_may_be_dated(world: World) -> None:
    sugar, _, _ = three_products(world)
    when = "2026-12-20T08:00:00Z"
    body = {"warehouse_id": world.store["id"], "lines": [{"product_id": sugar["id"], "quantity": "5"}]}
    entries = world.admin.post("/inventory/receipts", {**body, "occurred_at": when})
    assert entries[0]["occurred_at"].startswith("2026-12-20T08:00:00")


def test_sending_a_delivery_again_returns_what_was_stored(world: World) -> None:
    products = three_products(world)
    body = delivery(world, products, id=str(uuid.uuid7()))
    first = world.admin.post("/inventory/receipts", body)
    again = world.admin.post("/inventory/receipts", body, expect=200)
    assert [e["id"] for e in again] == [e["id"] for e in first]
    assert on_hand_of(world, world.store, products[0]) == "10.000"
    assert world.admin.get("/inventory/entries", reference_id=body["id"])["total"] == 3


def test_a_retry_that_overlaps_the_first_delivery_is_told_it_is_done(world: World) -> None:
    """Fails without the lock: the copies that arrive together all find nothing stored, and all but one
    then hit the once-per-document constraint instead of being told it is done."""
    products = three_products(world)
    for _ in range(3):
        body = delivery(world, products, id=str(uuid.uuid7()))
        statuses = at_once(
            4,
            lambda client, _, body=body: client.post(
                f"{API}/inventory/receipts", json=body, headers=world.admin.headers
            ),
        )
        assert statuses == [200, 200, 200, 201]
    assert on_hand_of(world, world.store, products[0]) == "30.000"


def test_receiving_needs_inventory_manage_and_another_companys_ids_are_unknown(
    world: World, make_company: Any
) -> None:
    sugar, _, _ = three_products(world)
    body = {"warehouse_id": world.store["id"], "lines": [{"product_id": sugar["id"], "quantity": "5"}]}
    for role, email in (("Sales Rep", "r2@acme.example.com"), ("Accountant", "acc2@acme.example.com")):
        error = world.company.add_user(role, email).refused("POST", "/inventory/receipts", body, status=403)
        assert error["code"] == "forbidden"
    keeper = world.company.add_user("Storekeeper", "keeper@acme.example.com")
    keeper.post("/inventory/receipts", body)

    _, _, their_warehouse, their_product = other_company(make_company)
    error = world.admin.refused(
        "POST", "/inventory/receipts", {**body, "warehouse_id": their_warehouse["id"]}
    )
    assert (error["code"], error["fields"][0]["field"]) == ("unknown_reference", "warehouse_id")
    error = world.admin.refused(
        "POST",
        "/inventory/receipts",
        {**body, "lines": [body["lines"][0], {"product_id": their_product["id"], "quantity": "1"}]},
    )
    assert (error["code"], error["fields"][0]["field"]) == ("unknown_reference", "lines.1.product_id")
    assert on_hand_of(world, world.store, sugar) == "5.000"  # the keeper's delivery only


# --- 2. a switched-off warehouse takes no more stock ---------------------------------------------------


def test_a_switched_off_warehouse_takes_no_more_stock(world: World) -> None:
    sugar, _, _ = three_products(world)
    world.admin.patch(f"/inventory/warehouses/{world.van['id']}", {"is_active": False})
    line = {"product_id": sugar["id"], "quantity": "5"}
    entry = {
        "warehouse_id": world.van["id"],
        "product_id": sugar["id"],
        "quantity": "5",
        "entry_type": "receipt",
    }

    for path, body in (
        ("/inventory/receipts", {"warehouse_id": world.van["id"], "lines": [line]}),
        ("/inventory/entries", entry),
    ):
        error = world.admin.refused("POST", path, body)
        assert error["code"] == "inactive_warehouse"
        assert error["detail"] == "Van KDA 001A is switched off."
        assert error["fields"][0]["field"] == "warehouse_id"

    # Moving stock into it is refused too, on the right field.
    to_van = {
        "from_warehouse_id": world.store["id"],
        "to_warehouse_id": world.van["id"],
        "lines": [{"product_id": world.product["id"], "quantity": "1"}],
    }
    error = world.admin.refused("POST", "/inventory/transfers", to_van)
    assert (error["code"], error["fields"][0]["field"]) == ("inactive_warehouse", "to_warehouse_id")
    assert world.on_hand(world.van) == "120.000" and world.on_hand(world.store) == "120.000"

    # It can still be emptied, and a count corrected.
    world.admin.post(
        "/inventory/transfers",
        {**to_van, "from_warehouse_id": world.van["id"], "to_warehouse_id": world.store["id"]},
    )
    assert world.on_hand(world.van) == "119.000"
    world.admin.post(
        "/inventory/entries",
        {**entry, "product_id": world.product["id"], "quantity": "-4", "entry_type": "adjustment"},
    )
    assert world.on_hand(world.van) == "115.000"

    # Switched on again, it takes stock.
    world.admin.patch(f"/inventory/warehouses/{world.van['id']}", {"is_active": True})
    world.admin.post("/inventory/receipts", {"warehouse_id": world.van["id"], "lines": [line]})


# --- 3. entries say their unit and their order ---------------------------------------------------------


def test_entries_name_their_unit_and_their_order(world: World) -> None:
    world.rep.post("/orders", world.van_sale(world.packets("3")))
    sale = world.admin.get("/inventory/entries", warehouse_id=world.van["id"], entry_type="sale")["items"]
    assert [(e["reference_number"], e["base_unit"], e["quantity"]) for e in sale] == [
        ("SO-000001", "Packet", "-3.000")
    ]

    # Entries that did not come from a sale carry no number, and still say their unit.
    others = world.admin.get("/inventory/entries", entry_type="receipt")["items"]
    assert [(e["reference_number"], e["base_unit"]) for e in others] == [(None, "Packet")]
    transfer = world.admin.get("/inventory/entries", entry_type="transfer_in")["items"]
    assert [(e["reference_number"], e["base_unit"]) for e in transfer] == [(None, "Packet")]

    # A product counted in kilos says kilos, whatever packs it also has.
    flour = new_product(world.admin, "FLR-1", "Flour", ("Kilo", "1"), ("Sack", "50"))
    [entry] = world.admin.post(
        "/inventory/receipts",
        {"warehouse_id": world.store["id"], "lines": [{"product_id": flour["id"], "quantity": "1"}]},
    )
    assert entry["base_unit"] == "Kilo"
    single = world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": flour["id"],
            "quantity": "2",
            "entry_type": "receipt",
        },
    )
    assert (single["base_unit"], single["reference_number"]) == ("Kilo", None)
    moved = world.admin.post(
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": flour["id"], "quantity": "1"}],
        },
    )
    assert {e["base_unit"] for e in moved["entries"]} == {"Kilo"}


def test_listing_entries_does_not_query_per_row(world: World) -> None:
    """The number of statements does not grow with the page: sales and deliveries are listed in one go."""
    from sqlalchemy import event

    from tandaza.core.db import get_engine

    for _ in range(4):
        world.rep.post("/orders", world.van_sale(world.packets("1")))
    counts: list[int] = []
    for size in (2, 8):
        statements: list[str] = []

        def count(
            _conn: Any, _cursor: Any, statement: str, *_: Any, statements: list[str] = statements
        ) -> None:
            statements.append(statement)

        event.listen(get_engine(), "before_cursor_execute", count)
        try:
            world.admin.get("/inventory/entries", limit=size)
        finally:
            event.remove(get_engine(), "before_cursor_execute", count)
        counts.append(len(statements))
    assert counts[0] == counts[1]


# --- 4. narrower stock lists ---------------------------------------------------------------------------


def test_entries_can_be_listed_by_document(world: World, make_company: Any) -> None:
    transfer = world.admin.post(
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "6"}],
        },
    )
    halves = world.admin.get("/inventory/entries", reference_id=transfer["id"])
    assert halves["total"] == 2
    assert {e["entry_type"] for e in halves["items"]} == {"transfer_out", "transfer_in"}

    order = world.rep.post("/orders", world.van_sale([*world.packets("2"), *world.cartons("1")]))
    lines = world.admin.get("/inventory/entries", reference_id=order["id"])
    assert lines["total"] == 1  # one product, so one entry for the whole sale
    assert (
        lines["items"][0]["quantity"] == "-26.000"
        and lines["items"][0]["reference_number"] == order["number"]
    )

    assert world.admin.get("/inventory/entries", reference_id=str(uuid.uuid4()))["total"] == 0
    # Another company's document is not there to be found.
    _, other_admin, warehouse, product = other_company(make_company)
    [theirs] = other_admin.post(
        "/inventory/receipts",
        {"warehouse_id": warehouse["id"], "lines": [{"product_id": product["id"], "quantity": "1"}]},
    )
    assert world.admin.get("/inventory/entries", reference_id=theirs["reference_id"])["total"] == 0


def test_the_movement_report_can_be_narrowed_to_a_product(world: World) -> None:
    sugar, rice, _ = three_products(world)
    world.admin.post(
        "/inventory/receipts",
        {
            "warehouse_id": world.store["id"],
            "lines": [
                {"product_id": sugar["id"], "quantity": "5"},
                {"product_id": rice["id"], "quantity": "7"},
            ],
        },
    )
    today = datetime.now(ZoneInfo("Africa/Nairobi")).date().isoformat()  # reports follow the company's zone
    period: dict[str, Any] = {"date_from": today, "date_to": today}

    everything = world.admin.get("/inventory/movement", **period)
    assert everything["total"] == 4  # tea in the store and on the van, sugar, rice

    def rows(**filters: Any) -> list[tuple[str, str, str]]:
        page = world.admin.get("/inventory/movement", **period, **filters)
        return [(r["sku"], r["warehouse_name"], r["closing"]) for r in page["items"]]

    assert rows(product_id=rice["id"]) == [("RIC-1", "Main store", "7.000")]
    assert rows(q="sugar") == [("SUG-1", "Main store", "5.000")]  # by name
    assert rows(q="RIC") == [("RIC-1", "Main store", "7.000")]  # by SKU
    assert rows(q="tea", warehouse_id=world.van["id"]) == [("TEA-250", "Van KDA 001A", "120.000")]
    assert rows(q="nothing like it") == []
    assert world.admin.get("/inventory/movement", **period, product_id=str(uuid.uuid4()))["total"] == 0


# --- 5. which stock is running low ---------------------------------------------------------------------


def low_rows(world: World, **filters: Any) -> list[tuple[str, str, bool]]:
    page = world.admin.get("/inventory/balances", low_only=True, **filters)
    return [(r["warehouse_name"], r["sku"], r["low"]) for r in page["items"]]


def test_low_stock_in_a_warehouse_agrees_with_the_home_screen(world: World) -> None:
    store = {"warehouse_id": world.store["id"]}

    def home() -> list[tuple[str, str]]:
        return [
            (row["warehouse"]["name"], row["product"]["sku"])
            for row in world.admin.get("/overview")["attention"]["low_stock"]
        ]

    # 120 left after 120 went out this week (about 17 a day): not low.
    [balance] = world.admin.get("/inventory/balances", **store)["items"]
    assert balance["low"] is False
    assert low_rows(world, **store) == [] and home() == []

    # 12 left is below a day's outflow: low, on both screens.
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": world.product["id"],
            "quantity": "-108",
            "entry_type": "adjustment",
        },
    )
    [balance] = world.admin.get("/inventory/balances", **store)["items"]
    assert balance["low"] is True
    assert low_rows(world, **store) == [("Main store", "TEA-250", True)] == [(*home()[0], True)]

    # The adjustment counts as outflow too: 228 left this week, 32.6 a day. 42 on hand is above that.
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": world.product["id"],
            "quantity": "30",
            "entry_type": "adjustment",
        },
    )
    assert low_rows(world, **store) == [] and home() == []

    # Sold out is the lowest there is. It is listed even though empty rows are normally hidden.
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": world.product["id"],
            "quantity": "-42",
            "entry_type": "adjustment",
        },
    )
    assert world.admin.get("/inventory/balances", **store)["items"] == []
    assert low_rows(world, **store) == [("Main store", "TEA-250", True)] == [(*home()[0], True)]
    assert world.admin.get("/inventory/balances", **store, low_only=True, include_zero=False)["total"] == 1

    # A product nothing has left recently is not low however little there is.
    sugar, _, _ = three_products(world)
    world.admin.post(
        "/inventory/receipts",
        {"warehouse_id": world.store["id"], "lines": [{"product_id": sugar["id"], "quantity": "1"}]},
    )
    assert low_rows(world, **store) == [("Main store", "TEA-250", True)]
    [sugar_row] = world.admin.get("/inventory/balances", **store, product_id=sugar["id"])["items"]
    assert sugar_row["low"] is False

    # A switched-off warehouse is not restocked, so nothing in it is low, and the home screen agrees.
    world.admin.patch(f"/inventory/warehouses/{world.store['id']}", {"is_active": False})
    assert low_rows(world, **store) == [] and home() == []
    assert world.admin.get("/inventory/balances", **store, include_zero=True)["items"][0]["low"] is False


def test_low_stock_on_a_van_means_less_than_two_of_the_largest_pack(world: World) -> None:
    van = {"warehouse_id": world.van["id"]}
    [balance] = world.admin.get("/inventory/balances", **van)["items"]
    assert balance["quantity"] == "120.000" and balance["low"] is False  # 5 cartons of 24

    world.rep.post("/orders", world.van_sale(world.cartons("3")))  # 48 left: two cartons, not fewer
    assert low_rows(world, **van) == []
    world.rep.post("/orders", world.van_sale(world.packets("1")))  # 47 left: under two cartons
    assert low_rows(world, **van) == [("Van KDA 001A", "TEA-250", True)]

    # Both kinds of place at once: the store is not low, the van is.
    assert low_rows(world) == [("Van KDA 001A", "TEA-250", True)]

    # Nothing on board is not "running low": there is nothing to be low about.
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.van["id"],
            "product_id": world.product["id"],
            "quantity": "-47",
            "entry_type": "adjustment",
        },
    )
    assert low_rows(world, **van) == []
    assert world.admin.get("/inventory/balances", **van, include_zero=True)["items"][0]["low"] is False

    # A product with no pack larger than its base unit is low below two of the base unit.
    gum = new_product(world.admin, "GUM-1", "Gum")
    world.admin.post(
        "/inventory/receipts",
        {"warehouse_id": world.van["id"], "lines": [{"product_id": gum["id"], "quantity": "1"}]},
    )
    assert low_rows(world, **van) == [("Van KDA 001A", "GUM-1", True)]
    world.admin.post(
        "/inventory/entries",
        {"warehouse_id": world.van["id"], "product_id": gum["id"], "quantity": "1", "entry_type": "receipt"},
    )
    assert low_rows(world, **van) == []


def test_low_only_pages_and_filters_like_the_rest(world: World) -> None:
    world.admin.get("/inventory/balances", low_only=True, limit=1, offset=0)
    world.admin.refused("GET", "/inventory/balances", status=422, low_only="sometimes")
    world.admin.refused(
        "GET", "/inventory/balances", status=422, lowest="yes"
    )  # unknown parameters stay refused


# --- 6. packs and prices that can be corrected ---------------------------------------------------------


def test_a_price_list_can_be_read_and_searched(world: World, make_company: Any) -> None:
    base = f"/catalog/price-lists/{world.price_list['id']}"
    assert world.rep.get(base) == world.price_list | {"is_active": True}
    wholesale = world.admin.post("/catalog/price-lists", {"name": "Wholesale"})
    world.admin.patch(f"/catalog/price-lists/{wholesale['id']}", {"is_active": False})

    def names(**filters: Any) -> list[str]:
        return [p["name"] for p in world.rep.get("/catalog/price-lists", **filters)]

    assert names() == ["Standard", "Wholesale"]
    assert names(is_active=True) == ["Standard"]
    assert names(is_active=False) == ["Wholesale"]
    assert names(q="whole") == ["Wholesale"] and names(q="STAND") == ["Standard"]
    assert names(q="whole", is_active=True) == []
    assert names(q="%") == []  # typed literally, not a wildcard

    world.admin.refused("GET", f"/catalog/price-lists/{uuid.uuid4()}", status=404)
    _, other_admin, _, _ = other_company(make_company)
    theirs = other_admin.post("/catalog/price-lists", {"name": "Theirs"})
    world.admin.refused("GET", f"/catalog/price-lists/{theirs['id']}", status=404)
    assert "Theirs" not in names()

    nobody = world.company.add_role("Only stock", ["inventory.view"])
    assert nobody["name"] == "Only stock"
    blocked = world.company.add_user("Only stock", "stock@acme.example.com")
    assert blocked.refused("GET", base, status=403)["code"] == "forbidden"


def test_removing_a_price_makes_the_pack_unsellable_on_that_list(world: World, make_company: Any) -> None:
    trade = world.admin.post("/catalog/price-lists", {"name": "Trade"})
    world.admin.put(
        f"/catalog/price-lists/{trade['id']}/prices",
        {"prices": [{"product_unit_id": world.carton, "price": "2000.00"}]},
    )

    def quote(price_list: dict[str, Any]) -> Any:
        body = {
            "customer_id": world.customer["id"],
            "warehouse_id": world.store["id"],
            "price_list_id": price_list["id"],
            "lines": world.cartons("1"),
        }
        return world.rep.send("POST", "/orders/quote", body)

    assert quote(trade).status_code == 200
    standard = f"/catalog/price-lists/{world.price_list['id']}/prices/{world.carton}"
    trade_carton = f"/catalog/price-lists/{trade['id']}/prices/{world.carton}"

    # Wrong role, then another company's list and pack, then the real thing.
    keeper = world.company.add_user("Storekeeper", "keeper@acme.example.com")
    assert keeper.refused("DELETE", trade_carton, status=403)["code"] == "forbidden"
    _, other_admin, _, other_product = other_company(make_company)
    theirs = other_admin.post("/catalog/price-lists", {"name": "Theirs"})
    their_unit = other_product["units"][0]["id"]
    other_admin.put(
        f"/catalog/price-lists/{theirs['id']}/prices",
        {"prices": [{"product_unit_id": their_unit, "price": "5.00"}]},
    )
    world.admin.refused("DELETE", f"/catalog/price-lists/{theirs['id']}/prices/{their_unit}", status=404)
    world.admin.refused("DELETE", f"/catalog/price-lists/{trade['id']}/prices/{their_unit}", status=404)
    assert quote(trade).status_code == 200

    assert world.admin.send("DELETE", trade_carton).status_code == 204
    refused = quote(trade)
    assert refused.status_code == 422 and refused.json()["code"] == "no_price"
    world.admin.refused("DELETE", trade_carton, status=404)  # nothing left to remove
    assert quote(world.price_list).status_code == 200  # the other list is untouched
    assert world.admin.get(f"/catalog/price-lists/{trade['id']}/prices", priced=True)["total"] == 0
    [waiting] = world.admin.get(f"/catalog/price-lists/{trade['id']}/prices", priced=False, q="Carton")[
        "items"
    ] or [None]
    assert waiting is None  # q searches products, not pack names
    unpriced = world.admin.get(f"/catalog/price-lists/{trade['id']}/prices", priced=False)["items"]
    assert world.carton in {r["product_unit_id"] for r in unpriced}
    standard_rows = world.admin.get(f"/catalog/price-lists/{world.price_list['id']}/prices")["items"]
    assert {r["unit_name"]: r["price"] for r in standard_rows} == {"Packet": "110.00", "Carton": "2400.00"}
    world.admin.refused("DELETE", f"/catalog/price-lists/{uuid.uuid4()}/prices/{world.carton}", status=404)
    assert world.admin.send("DELETE", standard).status_code == 204


def test_every_pack_on_every_active_price_list(world: World, make_company: Any) -> None:
    trade = world.admin.post("/catalog/price-lists", {"name": "Trade"})
    old = world.admin.post("/catalog/price-lists", {"name": "Old"})
    world.admin.patch(f"/catalog/price-lists/{old['id']}", {"is_active": False})
    world.admin.put(
        f"/catalog/price-lists/{trade['id']}/prices",
        {"prices": [{"product_unit_id": world.carton, "price": "2000.00"}]},
    )
    prices = world.rep.get(f"/catalog/products/{world.product['id']}/prices")
    assert [(p["price_list"]["name"], p["unit_name"], p["factor"], p["price"]) for p in prices] == [
        ("Standard", "Packet", "1.000", "110.00"),
        ("Standard", "Carton", "24.000", "2400.00"),
        ("Trade", "Packet", "1.000", None),
        ("Trade", "Carton", "24.000", "2000.00"),
    ]
    assert prices[0]["price_list"] == {"id": world.price_list["id"], "name": "Standard", "currency": "KES"}
    assert prices[1]["product_unit_id"] == world.carton

    # Another product's packs do not leak in; a product with no packs priced shows nulls.
    sugar = new_product(world.admin, "SUG-1", "Sugar")
    assert [p["price"] for p in world.rep.get(f"/catalog/products/{sugar['id']}/prices")] == [None, None]

    world.admin.refused("GET", f"/catalog/products/{uuid.uuid4()}/prices", status=404)
    _, _, _, other_product = other_company(make_company)
    world.admin.refused("GET", f"/catalog/products/{other_product['id']}/prices", status=404)
    nobody = world.company.add_role("Only stock", ["inventory.view"])
    assert nobody["name"] == "Only stock"
    blocked = world.company.add_user("Only stock", "stock@acme.example.com")
    blocked.refused("GET", f"/catalog/products/{world.product['id']}/prices", status=403)


def test_a_pack_that_has_not_been_sold_can_be_renamed_resized_and_removed(world: World) -> None:
    product = new_product(world.admin, "SUG-1", "Sugar", ("Packet", "1"))
    base = product["units"][0]["id"]
    sack = world.admin.post(
        f"/catalog/products/{product['id']}/units", {"name": "Sack", "factor": "12"}, expect=201
    )
    sack_id = next(u["id"] for u in sack["units"] if u["name"] == "Sack")
    path = f"/catalog/products/{product['id']}/units/{sack_id}"
    world.admin.put(
        f"/catalog/price-lists/{world.price_list['id']}/prices",
        {"prices": [{"product_unit_id": sack_id, "price": "900.00"}]},
    )

    renamed = world.admin.patch(path, {"name": "Bale"})
    assert [(u["name"], u["factor"]) for u in renamed["units"]] == [("Packet", "1.000"), ("Bale", "12.000")]
    resized = world.admin.patch(path, {"factor": "10"})
    assert [(u["name"], u["factor"]) for u in resized["units"]] == [("Packet", "1.000"), ("Bale", "10.000")]
    both = world.admin.patch(path, {"name": "Sack", "factor": "20"})
    assert [(u["name"], u["factor"]) for u in both["units"]] == [("Packet", "1.000"), ("Sack", "20.000")]
    world.admin.patch(path, {"name": "sack"})  # its own name, in other letters, is not a clash
    world.admin.patch(path, {})  # nothing to change

    # Names stay different from the product's other packs; sizes stay sensible.
    error = world.admin.refused("PATCH", path, {"name": "packet"})
    assert (error["code"], error["fields"][0]["field"]) == ("duplicate_unit", "name")
    assert world.admin.refused("PATCH", path, {"factor": "1"})["fields"][0]["field"] == "factor"
    assert world.admin.refused("PATCH", path, {"factor": "0.5"})["fields"][0]["field"] == "factor"
    world.admin.refused("PATCH", path, {"name": None})
    world.admin.refused("PATCH", path, {"factor": None})
    world.admin.refused("PATCH", path, {"unknown": 1})
    error = world.admin.refused("PATCH", f"/catalog/products/{product['id']}/units/{base}", {"factor": "2"})
    assert (error["code"], error["fields"][0]["field"]) == ("base_unit", "factor")
    world.admin.patch(f"/catalog/products/{product['id']}/units/{base}", {"factor": "1", "name": "Pkt"})

    # Removing it takes its prices with it.
    assert world.admin.send("DELETE", path).status_code == 204
    assert [u["name"] for u in world.admin.get(f"/catalog/products/{product['id']}")["units"]] == ["Pkt"]
    priced = world.admin.get(f"/catalog/price-lists/{world.price_list['id']}/prices", q="Sugar")["items"]
    assert [r["unit_name"] for r in priced] == ["Pkt"]
    world.admin.refused("DELETE", path, status=404)


def test_a_pack_that_has_been_sold_keeps_its_size_and_stays(world: World) -> None:
    world.rep.post("/orders", world.van_sale(world.cartons("1")))
    path = f"/catalog/products/{world.product['id']}/units/{world.carton}"

    error = world.admin.refused("PATCH", path, {"factor": "12"}, status=409)
    assert error["code"] == "unit_in_use"
    assert error["detail"] == "This pack has been sold, so its size cannot change."
    same = world.admin.patch(path, {"factor": "24"})  # not a change
    assert same["units"][1]["factor"] == "24.000"
    renamed = world.admin.patch(path, {"name": "Case"})  # a sold pack may be renamed
    assert renamed["units"][1]["name"] == "Case"

    error = world.admin.refused("DELETE", path, status=409)
    assert error["code"] == "unit_in_use"
    assert error["detail"] == "This pack has been sold, so it stays. Remove its prices to stop selling it."
    assert world.on_hand(world.van) == "96.000"
    [row] = world.admin.get(
        f"/catalog/price-lists/{world.price_list['id']}/prices", q="Highland", priced=True
    )["items"][1:]
    assert row["price"] == "2400.00"  # the failed removal took nothing with it

    # Even a draft that was cancelled counts: the pack is on an order line.
    world.rep.post("/orders", world.van_sale(world.packets("1"), confirm=False))
    packet_path = f"/catalog/products/{world.product['id']}/units/{world.packet}"
    error = world.admin.refused("DELETE", packet_path, status=409)
    assert error["code"] == "base_unit"  # the base unit is refused first, whatever else is true
    base = world.admin.refused("PATCH", packet_path, {"factor": "2"}, status=422)
    assert base["code"] == "base_unit"


def test_pack_routes_check_who_and_whose(world: World, make_company: Any) -> None:
    path = f"/catalog/products/{world.product['id']}/units/{world.carton}"
    keeper = world.company.add_user("Storekeeper", "keeper@acme.example.com")
    for method, body in (("PATCH", {"name": "Case"}), ("DELETE", None)):
        assert keeper.refused(method, path, body, status=403)["code"] == "forbidden"

    sugar = new_product(world.admin, "SUG-1", "Sugar", ("Packet", "1"))
    world.admin.refused(
        "PATCH", f"/catalog/products/{sugar['id']}/units/{world.carton}", {"name": "X"}, status=404
    )
    world.admin.refused("DELETE", f"/catalog/products/{sugar['id']}/units/{world.carton}", status=404)
    world.admin.refused(
        "PATCH", f"/catalog/products/{uuid.uuid4()}/units/{world.carton}", {"name": "X"}, status=404
    )

    _, other_admin, _, other_product = other_company(make_company)
    unit = other_product["units"][0]["id"]
    for method, body in (("PATCH", {"name": "X"}), ("DELETE", None)):
        world.admin.refused(method, f"/catalog/products/{other_product['id']}/units/{unit}", body, status=404)
        world.admin.refused(method, f"/catalog/products/{world.product['id']}/units/{unit}", body, status=404)
    assert other_admin.get(f"/catalog/products/{other_product['id']}")["units"][0]["name"] == "Piece"
