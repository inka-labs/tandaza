"""Every stock document is a numbered page of the company's book: a delivery, a transfer, a correction
and an opening count each carry a number of their own, as an order and a payment do."""

import uuid
from collections.abc import Callable
from typing import Any

from sqlalchemy import Engine, text

from tests.conftest import Company, World


def _receive(world: World, **extra: Any) -> list[dict[str, Any]]:
    body = {
        "warehouse_id": world.store["id"],
        "lines": [{"product_id": world.product["id"], "quantity": "10"}],
        **extra,
    }
    return world.admin.post("/inventory/receipts", body)  # type: ignore[no-any-return]


def test_each_kind_of_stock_document_is_numbered_in_its_own_run(world: World) -> None:
    # The fixture has already recorded one delivery (GR-000001) and one van loading (TR-000001).
    delivery = _receive(world)
    assert [entry["document_number"] for entry in delivery] == ["GR-000002"]
    assert _receive(world)[0]["document_number"] == "GR-000003"

    correction = world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.store["id"],
            "product_id": world.product["id"],
            "entry_type": "adjustment",
            "quantity": "-1",
        },
    )
    assert correction["document_number"] == "AJ-000001"

    moved = world.admin.post(
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "5"}],
        },
    )
    # A transfer's two halves are one document, so they carry one number.
    assert moved["number"] == "TR-000002"
    assert {entry["document_number"] for entry in moved["entries"]} == {"TR-000002"}
    assert {entry["entry_type"] for entry in moved["entries"]} == {"transfer_out", "transfer_in"}


def test_a_delivery_of_several_products_is_one_number(world: World) -> None:
    other = world.admin.post(
        "/catalog/products",
        {"sku": "TEA-GRN-025", "name": "Savanna Green Tea 25s", "units": [{"name": "Packet", "factor": "1"}]},
    )
    delivery = world.admin.post(
        "/inventory/receipts",
        {
            "warehouse_id": world.store["id"],
            "lines": [
                {"product_id": world.product["id"], "quantity": "10"},
                {"product_id": other["id"], "quantity": "4"},
            ],
        },
    )
    assert len(delivery) == 2 and len({entry["document_number"] for entry in delivery}) == 1

    listed = world.admin.get("/inventory/entries", reference_id=delivery[0]["reference_id"])
    assert {entry["document_number"] for entry in listed["items"]} == {delivery[0]["document_number"]}


def test_sending_a_document_again_keeps_its_number_and_uses_up_no_other(world: World) -> None:
    client_id = str(uuid.uuid7())
    first = _receive(world, id=client_id)
    again = world.admin.post(
        "/inventory/receipts",
        {
            "id": client_id,
            "warehouse_id": world.store["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "10"}],
        },
        expect=200,
    )
    assert again[0]["document_number"] == first[0]["document_number"]
    # The next delivery takes the very next number: the repeat consumed none.
    following = int(_receive(world)[0]["document_number"].removeprefix("GR-"))
    assert following == int(first[0]["document_number"].removeprefix("GR-")) + 1


def test_a_refused_document_uses_up_no_number(world: World) -> None:
    before = _receive(world)[0]["document_number"]
    world.admin.refused(
        "POST",
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "999999"}],
        },
    )
    moved = world.admin.post(
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "1"}],
        },
    )
    assert moved["number"] == "TR-000002"
    assert before.startswith("GR-")


def test_a_sale_has_the_orders_number_and_none_of_its_own(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets("2")))
    sold = world.admin.get("/inventory/entries", reference_id=order["id"])["items"]
    assert sold and all(entry["document_number"] is None for entry in sold)
    assert {entry["reference_number"] for entry in sold} == {order["number"]}


def test_each_company_has_its_own_run_of_numbers(
    world: World, make_company: Callable[[str], Company]
) -> None:
    other = make_company("beta").sign_in()
    product = other.post(
        "/catalog/products", {"sku": "X-1", "name": "Other Tea", "units": [{"name": "Packet", "factor": "1"}]}
    )
    store = other.post("/inventory/warehouses", {"code": "MAIN", "name": "Main store"})
    theirs = other.post(
        "/inventory/receipts",
        {"warehouse_id": store["id"], "lines": [{"product_id": product["id"], "quantity": "3"}]},
    )
    # The other company starts its own run at one, whatever number ours has reached.
    assert theirs[0]["document_number"] == "GR-000001"
    assert _receive(world)[0]["document_number"] == "GR-000002"


def test_the_days_book_shows_the_number_of_each_stock_document(world: World) -> None:
    delivery = _receive(world)
    keeper = world.company.add_user("Storekeeper", "stores@acme.example.com")
    book = keeper.get("/overview/book")["items"]
    numbers = {entry["id"]: entry["number"] for entry in book}
    assert numbers[delivery[0]["reference_id"]] == delivery[0]["document_number"]
    # Nothing in a storekeeper's day book is without a number.
    assert len(book) == 3 and all(entry["number"] for entry in book)
    assert {entry["number"][:2] for entry in book} == {"GR", "TR"}


def test_stock_from_before_is_numbered_in_the_order_it_happened(world: World, owner_engine: Engine) -> None:
    """Undo the migration, then apply it again over the fixture's documents: they are numbered per
    kind in the order they happened, and the counters carry on from there."""
    from alembic import command

    from tests.conftest import alembic_config

    later = _receive(world)[0]
    config = alembic_config()
    command.downgrade(config, "-1")
    command.upgrade(config, "head")

    with owner_engine.begin() as connection:
        connection.execute(
            text("SELECT set_config('app.tenant_id', :id, true)"), {"id": str(world.company.id)}
        )
        rows = connection.execute(
            text(
                "SELECT document_number, min(occurred_at) FROM stock_entries "
                "WHERE reference_type <> 'order' GROUP BY reference_id, document_number ORDER BY 2, 1"
            )
        ).all()
        counters: dict[str, int] = {
            key: value
            for key, value in connection.execute(
                text("SELECT key, value FROM document_counters WHERE key LIKE 'stock_%'")
            )
        }
    deliveries = [number for number, _ in rows if number.startswith("GR-")]
    assert deliveries == sorted(deliveries) and deliveries[-1] == later["document_number"]
    assert all(number for number, _ in rows)
    assert counters["stock_receipt"] == len(deliveries)
    # The next delivery carries on from where the old ones were numbered to.
    assert _receive(world)[0]["document_number"] == f"GR-{len(deliveries) + 1:06d}"
