"""Review of the stock gap: attempts to break the delivery, the low-stock rule and the pack routes."""

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import event

from tandaza.core.db import get_engine
from tests.conftest import Session_, World
from tests.test_gap_stock import new_product, other_company, three_products


def adjust(
    world: World, warehouse: dict[str, Any], product: dict[str, Any], quantity: str, **extra: Any
) -> None:
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": warehouse["id"],
            "product_id": product["id"],
            "quantity": quantity,
            "entry_type": "adjustment",
            **extra,
        },
    )


def balance_low(world: World, warehouse: dict[str, Any], product: dict[str, Any]) -> bool:
    [row] = world.admin.get(
        "/inventory/balances", warehouse_id=warehouse["id"], product_id=product["id"], include_zero=True
    )["items"]
    return bool(row["low"])


def count_statements(call: Any) -> int:
    statements: list[str] = []

    def hook(_c: Any, _cur: Any, statement: str, *_: Any) -> None:
        statements.append(statement)

    event.listen(get_engine(), "before_cursor_execute", hook)
    try:
        call()
    finally:
        event.remove(get_engine(), "before_cursor_execute", hook)
    return len(statements)


def test_an_opening_count_is_still_taken_by_a_switched_off_warehouse(world: World) -> None:
    sugar, _, _ = three_products(world)
    world.admin.patch(f"/inventory/warehouses/{world.van['id']}", {"is_active": False})
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.van["id"],
            "product_id": sugar["id"],
            "quantity": "3",
            "entry_type": "opening",
        },
    )
    world.admin.refused(
        "POST",
        "/inventory/entries",
        {
            "warehouse_id": world.van["id"],
            "product_id": sugar["id"],
            "quantity": "3",
            "entry_type": "receipt",
        },
    )


def test_low_boundary_is_strict_and_the_window_is_seven_days(world: World) -> None:
    sugar = new_product(world.admin, "SUG-1", "Sugar")
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": sugar["id"],
            "quantity": "80",
            "entry_type": "opening",
        },
    )
    adjust(world, world.store, sugar, "-70")  # 70 out this week: 10 a day; 10 left
    assert balance_low(world, world.store, sugar) is False  # exactly one day's outflow is not below it
    adjust(world, world.store, sugar, "-0.001")
    assert balance_low(world, world.store, sugar) is True

    # Outflow older than a week does not count.
    old = new_product(world.admin, "OLD-1", "Old")
    when = (datetime.now(UTC) - timedelta(days=8)).isoformat()
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": old["id"],
            "quantity": "100",
            "entry_type": "opening",
            "occurred_at": when,
        },
    )
    adjust(world, world.store, old, "-99.5", occurred_at=when)
    assert balance_low(world, world.store, old) is False
    home = world.admin.get("/overview")["attention"]["low_stock"]
    assert "OLD-1" not in [r["product"]["sku"] for r in home]


def test_low_rule_matches_python_over_every_row_and_ignores_other_companys_stock(
    world: World, make_company: Any
) -> None:
    _, other_admin, their_wh, their_product = other_company(make_company)
    other_admin.post(
        "/inventory/entries",
        {
            "warehouse_id": their_wh["id"],
            "product_id": their_product["id"],
            "quantity": "1",
            "entry_type": "opening",
        },
    )
    other_admin.post(
        "/inventory/entries",
        {
            "warehouse_id": their_wh["id"],
            "product_id": their_product["id"],
            "quantity": "-1",
            "entry_type": "adjustment",
        },
    )
    page = world.admin.get("/inventory/balances", low_only=True, include_zero=True, limit=200)
    assert "OTH-1" not in {r["sku"] for r in page["items"]}
    everything = world.admin.get("/inventory/balances", include_zero=True, limit=200)
    assert {r["sku"] for r in everything["items"]} == {"TEA-250"}
    assert {r["sku"] for r in page["items"]} == {r["sku"] for r in everything["items"] if r["low"]}
    assert page["total"] == len(page["items"])
    assert sum(Decimal(r["quantity"]) for r in everything["items"]) == Decimal("240.000")


def test_a_switched_off_van_is_never_low(world: World) -> None:
    world.rep.post("/orders", world.van_sale(world.packets("100")))  # 20 left: under two cartons
    assert balance_low(world, world.van, world.product) is True
    world.admin.patch(f"/inventory/warehouses/{world.van['id']}", {"is_active": False})
    assert balance_low(world, world.van, world.product) is False
    assert world.admin.get("/inventory/balances", low_only=True, warehouse_id=world.van["id"])["total"] == 0


def test_entries_page_keeps_numbers_and_leaves_transfers_without_one(world: World) -> None:
    world.rep.post("/orders", world.van_sale(world.packets("2")))
    world.rep.post("/orders", world.van_sale(world.packets("1")))
    everything = world.admin.get("/inventory/entries", limit=200)["items"]
    for entry in everything:
        assert (entry["reference_number"] is not None) == (entry["reference_type"] == "order"), entry
        assert entry["base_unit"] == "Packet"
    page2 = world.admin.get("/inventory/entries", limit=2, offset=2)
    assert page2["offset"] == 2 and page2["limit"] == 2 and page2["total"] == len(everything)
    assert [e["id"] for e in page2["items"]] == [e["id"] for e in everything[2:4]]


def test_base_unit_follows_a_rename(world: World) -> None:
    path = f"/catalog/products/{world.product['id']}/units/{world.packet}"
    world.admin.patch(path, {"name": "Pkt"})
    entry = world.admin.get("/inventory/entries", limit=1)["items"][0]
    assert entry["base_unit"] == "Pkt"


def test_listing_statements_do_not_grow_with_the_page(world: World) -> None:
    for _ in range(6):
        world.rep.post("/orders", world.van_sale(world.packets("1")))
    small = count_statements(lambda: world.admin.get("/inventory/entries", limit=2))
    big = count_statements(lambda: world.admin.get("/inventory/entries", limit=20))
    assert small == big


def test_a_sold_pack_does_not_lock_its_siblings(world: World) -> None:
    sack = world.admin.post(
        f"/catalog/products/{world.product['id']}/units", {"name": "Sack", "factor": "12"}
    )
    sack_id = next(u["id"] for u in sack["units"] if u["name"] == "Sack")
    world.rep.post("/orders", world.van_sale(world.cartons("1")))  # the carton is sold, the sack is not
    path = f"/catalog/products/{world.product['id']}/units/{sack_id}"
    world.admin.patch(path, {"factor": "6"})
    assert world.admin.send("DELETE", path).status_code == 204


def test_removing_a_price_does_not_touch_another_lists_price_or_another_pack(world: World) -> None:
    trade = world.admin.post("/catalog/price-lists", {"name": "Trade"})
    world.admin.put(
        f"/catalog/price-lists/{trade['id']}/prices",
        {
            "prices": [
                {"product_unit_id": world.carton, "price": "2000.00"},
                {"product_unit_id": world.packet, "price": "90.00"},
            ]
        },
    )
    assert (
        world.admin.send("DELETE", f"/catalog/price-lists/{trade['id']}/prices/{world.carton}").status_code
        == 204
    )
    rows = world.admin.get(f"/catalog/products/{world.product['id']}/prices")
    got = {(r["price_list"]["name"], r["unit_name"]): r["price"] for r in rows}
    assert got == {
        ("Standard", "Packet"): "110.00",
        ("Standard", "Carton"): "2400.00",
        ("Trade", "Packet"): "90.00",
        ("Trade", "Carton"): None,
    }


def test_unknown_parameters_are_still_refused_on_the_new_filters(world: World) -> None:
    world.admin.refused(
        "GET", "/inventory/movement", status=422, date_from="2026-12-01", date_to="2026-12-02", sku="x"
    )
    world.admin.refused("GET", "/inventory/entries", status=422, document="x")
    world.admin.refused("GET", "/catalog/price-lists", status=422, name="x")
    world.admin.refused("GET", "/inventory/entries", status=422, reference_id="not-a-uuid")
    assert isinstance(uuid.uuid4(), uuid.UUID) and isinstance(world.admin, Session_)
