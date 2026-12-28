"""Selling and collecting, end to end: stock in, load a van, sell from it, collect, and check that
every report agrees. The `world` fixture (tests/conftest.py) sets up the company these tests trade in."""

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from tandaza.main import app
from tests.conftest import API, World

NAIROBI = ZoneInfo("Africa/Nairobi")  # new companies default to this zone; reports use it for day edges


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


# --- stock ---------------------------------------------------------------------------------------------


def test_loading_the_van_moves_stock_without_creating_any(world: World) -> None:
    assert world.on_hand(world.store) == "120.000"
    assert world.on_hand(world.van) == "120.000"

    # More than the store holds is refused, and nothing moves.
    refused = world.admin.refused(
        "POST",
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "121"}],
        },
    )
    assert refused["code"] == "insufficient_stock" and "120" in refused["detail"]
    assert world.on_hand(world.store) == "120.000"

    balance = world.admin.get("/inventory/balances", warehouse_id=world.store["id"])["items"][0]
    assert (balance["base_unit"], balance["pack_unit"], balance["pack_factor"]) == (
        "Packet",
        "Carton",
        "24.000",
    )
    assert (balance["whole_packs"], balance["loose"]) == (5, "0.000")

    # A van is loaded in the packs the storekeeper counts in; the server works out the base units.
    load = {
        "from_warehouse_id": world.store["id"],
        "to_warehouse_id": world.van["id"],
        "lines": [{"product_id": world.product["id"], "product_unit_id": world.carton, "quantity": "1.5"}],
    }
    moved = world.admin.post("/inventory/transfers", load)
    assert sorted(e["quantity"] for e in moved["entries"]) == ["-36.000", "36.000"]
    after = world.admin.get("/inventory/balances", warehouse_id=world.store["id"])["items"][0]
    assert (after["quantity"], after["whole_packs"], after["loose"]) == ("84.000", 3, "12.000")
    wrong_pack = {**load, "lines": [{**load["lines"][0], "product_unit_id": world.store["id"]}]}
    refusal = world.admin.refused("POST", "/inventory/transfers", wrong_pack)
    assert refusal["fields"][0]["field"] == "lines.0.product_unit_id"


def test_stock_reports_are_views_of_one_ledger(world: World) -> None:
    world.rep.post("/orders", world.van_sale(world.cartons("1")))
    adjustment = {
        "warehouse_id": world.van["id"],
        "product_id": world.product["id"],
        "quantity": "-2",
        "entry_type": "adjustment",
        "note": "Damaged in transit",
    }
    world.admin.post("/inventory/entries", adjustment)  # a count found two packets damaged
    world.admin.refused(
        "POST", "/inventory/entries", {**adjustment, "entry_type": "receipt"}
    )  # only a correction

    assert world.on_hand(world.van) == "94.000"  # 120 - 24 - 2

    statement = world.admin.get("/inventory/entries", warehouse_id=world.van["id"])["items"]
    assert sorted((e["entry_type"], e["quantity"]) for e in statement) == [
        ("adjustment", "-2.000"),
        ("sale", "-24.000"),
        ("transfer_in", "120.000"),
    ]
    assert {e["reference_type"] for e in statement} == {"manual", "order", "transfer"}

    today = datetime.now(NAIROBI).date()
    movement = world.admin.get(
        "/inventory/movement",
        date_from=today.isoformat(),
        date_to=today.isoformat(),
        warehouse_id=world.van["id"],
    )
    row = movement["items"][0]
    assert (row["opening"], row["received"], row["issued"], row["closing"], row["base_unit"]) == (
        "0.000",
        "120.000",
        "26.000",
        "94.000",
        "Packet",
    )
    # Looking only at yesterday, nothing had happened yet.
    day = (today - timedelta(days=1)).isoformat()
    earlier = world.admin.get("/inventory/movement", date_from=day, date_to=day, warehouse_id=world.van["id"])
    assert all(r["closing"] == "0.000" for r in earlier["items"])
    world.admin.refused("GET", "/inventory/movement", date_from=today.isoformat(), date_to=day)


def test_a_repeated_stock_entry_is_recorded_once(world: World) -> None:
    body = {
        "id": str(uuid.uuid7()),
        "warehouse_id": world.store["id"],
        "product_id": world.product["id"],
        "quantity": "24",
        "entry_type": "receipt",
    }
    first = world.admin.post("/inventory/entries", body, expect=201)
    assert world.admin.post("/inventory/entries", body, expect=200)["id"] == first["id"]
    assert world.on_hand(world.store) == "144.000"

    # Four copies of a new entry arriving at the same instant are still one entry.
    same = {**body, "id": str(uuid.uuid7())}
    statuses = at_once(
        4, lambda client, _: client.post(f"{API}/inventory/entries", json=same, headers=world.admin.headers)
    )
    assert statuses == [200, 200, 200, 201]
    assert world.on_hand(world.store) == "168.000"


def test_stock_cannot_be_recorded_in_amounts_that_do_not_fit(world: World) -> None:
    entry = {"warehouse_id": world.store["id"], "product_id": world.product["id"], "entry_type": "receipt"}
    too_large = world.admin.refused(
        "POST",
        "/inventory/entries",
        {**entry, "product_unit_id": world.carton, "quantity": "99999999999.999"},
    )
    assert too_large["code"] == "invalid_quantity" and too_large["fields"][0]["field"] == "quantity"
    world.admin.refused("POST", "/inventory/entries", {**entry, "quantity": "0"})

    # A pack holds at least one base unit: the base unit is the smallest amount sold.
    product = {"sku": "MIL", "name": "Mil", "units": [{"name": "Base", "factor": "1"}]}
    world.admin.refused(
        "POST",
        "/catalog/products",
        {**product, "units": [*product["units"], {"name": "Milli", "factor": "0.001"}]},
    )


def test_stock_must_have_been_there_when_the_sale_happened(world: World) -> None:
    """A sale uploaded late carries the time it happened. It cannot be dated to before its goods
    arrived, or the history would show less than nothing on the van."""
    an_hour_ago = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    refused = world.rep.refused("POST", "/orders", world.van_sale(world.packets(), ordered_at=an_hour_ago))
    assert refused["code"] == "insufficient_stock"  # the van was loaded seconds ago, not an hour ago

    # Dates beyond what can be honest are refused outright.
    for when in ("2001-01-01T00:00:00Z", (datetime.now(UTC) + timedelta(days=400)).isoformat()):
        error = world.rep.refused("POST", "/orders", world.van_sale(world.packets(), ordered_at=when))
        assert error["fields"][0]["field"] == "ordered_at"
    for when in ("0001-01-01T00:00:00+05:00", "9999-12-31T23:59:59-05:00", "2026-12-01T10:00:00"):
        world.rep.refused("POST", "/orders", world.van_sale(world.packets(), ordered_at=when))
    future_receipt = {
        "warehouse_id": world.van["id"],
        "product_id": world.product["id"],
        "quantity": "1000",
        "entry_type": "receipt",
        "occurred_at": (datetime.now(UTC) + timedelta(days=30)).isoformat(),
    }
    world.admin.refused("POST", "/inventory/entries", future_receipt)
    world.rep.refused(
        "POST",
        "/payments",
        {
            "customer_id": world.customer["id"],
            "amount": "5.00",
            "method": "cash",
            "received_at": "2001-01-01T00:00:00Z",
        },
    )


# --- orders --------------------------------------------------------------------------------------------


def test_van_sale_takes_stock_and_invoices_the_customer(world: World) -> None:
    lines = [*world.cartons("2"), *world.packets("6")]
    order = world.rep.post("/orders", world.van_sale(lines))

    assert order["status"] == "confirmed"
    assert order["number"] == "SO-000001"
    # 2 x 2400.00 + 6 x 110.00 = 5460.00; tax 16% = 873.60
    assert (order["subtotal"], order["tax_total"], order["total"]) == ("5460.00", "873.60", "6333.60")
    carton_line = next(line for line in order["lines"] if line["unit_name"] == "Carton")
    assert carton_line["base_quantity"] == "48.000"
    assert carton_line["product_name"] == "Highland Black Tea 250g"

    assert world.on_hand(world.van) == "66.000"  # 120 - (48 + 6)
    assert world.on_hand(world.store) == "120.000"
    assert world.balance() == "6333.60"

    invoices = world.accountant.get("/balances/invoices")["items"]
    assert [(i["number"], i["paid"], i["outstanding"]) for i in invoices] == [
        ("SO-000001", "0.00", "6333.60")
    ]


def test_the_preview_and_the_saved_order_cannot_differ(world: World) -> None:
    draft = {
        "customer_id": world.customer["id"],
        "warehouse_id": world.van["id"],
        "lines": [*world.cartons("2"), *world.packets("6")],
    }
    quote = world.rep.post("/orders/quote", draft, expect=200)

    assert (quote["subtotal"], quote["tax_total"], quote["total"]) == ("5460.00", "873.60", "6333.60")
    assert quote["price_list"]["name"] == "Standard"
    assert quote["stock"] == [
        {
            "product_id": world.product["id"],
            "product_name": "Highland Black Tea 250g",
            "base_unit": "Packet",
            "on_hand": "120.000",
            "needed": "54.000",
            "enough": True,
        }
    ]
    assert quote["can_confirm"] is True
    assert (
        world.rep.get("/orders")["total"] == 0 and world.on_hand(world.van) == "120.000"
    )  # nothing was saved

    saved = world.rep.post("/orders", {**draft, "confirm": True})
    assert (saved["subtotal"], saved["tax_total"], saved["total"]) == (
        quote["subtotal"],
        quote["tax_total"],
        quote["total"],
    )
    for quoted, line in zip(quote["lines"], saved["lines"], strict=True):
        assert {k: line[k] for k in quoted} == quoted

    # More than the van now holds: the preview says so instead of failing, and names the shortfall.
    short = world.rep.post("/orders/quote", {**draft, "lines": world.cartons("5")}, expect=200)
    assert short["can_confirm"] is False
    assert (short["stock"][0]["on_hand"], short["stock"][0]["needed"]) == ("66.000", "120.000")


def test_what_can_be_sold_lists_prices_and_what_the_van_holds(world: World) -> None:
    world.admin.post(
        "/catalog/products",
        {"sku": "NEW-1", "name": "Unpriced Item", "units": [{"name": "Piece", "factor": "1"}]},
    )
    params = {"customer_id": world.customer["id"], "warehouse_id": world.van["id"]}

    items = world.rep.get("/orders/sellable", **params)["items"]
    assert [(i["unit_name"], i["price"], i["on_hand"], i["packs_available"]) for i in items] == [
        ("Packet", "110.00", "120.000", 120),
        ("Carton", "2400.00", "120.000", 5),
    ]  # the unpriced product is not offered

    world.rep.post("/orders", world.van_sale(world.packets("100")))
    after = world.rep.get("/orders/sellable", **params, in_stock_only=True, q="highland")["items"]
    assert [(i["unit_name"], i["packs_available"]) for i in after] == [("Packet", 20)]  # no whole carton left
    world.rep.refused("GET", "/orders/sellable", customer_id=world.customer["id"])  # a warehouse is required


def test_prices_come_from_the_server_not_the_client(world: World) -> None:
    line = {"product_unit_id": world.packet, "quantity": "1", "unit_price": "1.00"}
    error = world.rep.refused("POST", "/orders", world.van_sale([line]))
    assert error["fields"][0]["field"] == "lines.0.unit_price"


def test_uploading_the_same_order_twice_sells_once(world: World) -> None:
    """A field device retries when it cannot tell whether an upload arrived."""
    body = world.van_sale(world.cartons("1"), id=str(uuid.uuid7()))

    first = world.rep.post("/orders", body, expect=201)
    second = world.rep.post("/orders", body, expect=200)

    assert second["id"] == first["id"] and second["number"] == first["number"]
    assert world.on_hand(world.van) == "96.000"
    assert world.balance() == "2784.00"
    assert world.rep.get("/orders")["total"] == 1
    # Confirming again is harmless too.
    world.rep.post(f"/orders/{first['id']}/confirm", expect=200)
    assert world.on_hand(world.van) == "96.000"


def test_a_retry_that_overlaps_the_first_upload_gets_the_stored_record(world: World) -> None:
    """The phone times out and retries while its first request is still being handled."""
    for _ in range(3):
        order = world.van_sale(world.packets(), id=str(uuid.uuid7()), confirm=False)
        statuses = at_once(
            4,
            lambda client, _, body=order: client.post(f"{API}/orders", json=body, headers=world.rep.headers),
        )
        assert statuses == [200, 200, 200, 201]

        payment = {
            "id": str(uuid.uuid7()),
            "customer_id": world.customer["id"],
            "amount": "10.00",
            "method": "cash",
        }
        statuses = at_once(
            4,
            lambda client, _, body=payment: client.post(
                f"{API}/payments", json=body, headers=world.rep.headers
            ),
        )
        assert statuses == [200, 200, 200, 201]
    assert world.rep.get("/orders")["total"] == 3
    assert world.balance() == "-30.00"


def test_a_sale_the_van_cannot_cover_is_refused_whole(world: World) -> None:
    refused = world.rep.refused("POST", "/orders", world.van_sale(world.cartons("6")))

    assert refused["code"] == "insufficient_stock"
    assert "Highland Black Tea 250g" in refused["detail"]
    assert world.rep.get("/orders")["total"] == 0  # not even a draft is left behind
    assert world.on_hand(world.van) == "120.000"
    assert world.balance() == "0.00"


def test_simultaneous_confirmations_cannot_oversell_the_van(world: World) -> None:
    """Four drafts of 2 cartons each are confirmed at the same instant; the van holds 5.

    Drafts are used on purpose. Creating an order takes the company's order-number lock, which would
    queue the requests by itself; confirming a draft does not, so this exercises the warehouse lock.
    """
    draft = world.van_sale(world.cartons("2"), confirm=False)
    order_ids = [world.rep.post("/orders", draft)["id"] for _ in range(4)]

    statuses = at_once(
        4, lambda client, i: client.post(f"{API}/orders/{order_ids[i]}/confirm", headers=world.rep.headers)
    )

    assert statuses == [200, 200, 422, 422]
    assert world.on_hand(world.van) == "24.000"  # 120 - 2 sales of 48, never negative
    assert world.balance() == "11136.00"  # exactly two invoices of 5568.00


def test_drafts_have_no_effect_until_confirmed(world: World) -> None:
    draft = world.rep.post("/orders", world.van_sale(world.packets("10"), confirm=False))
    assert draft["status"] == "draft"
    assert world.on_hand(world.van) == "120.000"
    assert world.balance() == "0.00"

    cancelled = world.rep.post(f"/orders/{draft['id']}/cancel", expect=200)
    assert cancelled["status"] == "cancelled"
    assert world.rep.refused("POST", f"/orders/{draft['id']}/confirm")["code"] == "wrong_status"

    confirmed = world.rep.post("/orders", world.van_sale(world.packets("10")))
    world.rep.refused("POST", f"/orders/{confirmed['id']}/cancel")  # needs a credit note


def test_confirming_checks_again_that_everything_is_still_in_use(world: World) -> None:
    """A draft can sit for days. What it sells, to whom and from where may have been switched off."""
    for path, code in [
        (f"/customers/{world.customer['id']}", "inactive_customer"),
        (f"/inventory/warehouses/{world.van['id']}", "inactive_warehouse"),
        (f"/catalog/products/{world.product['id']}", "inactive_product"),
    ]:
        draft = world.rep.post("/orders", world.van_sale(world.packets(), confirm=False))
        world.admin.patch(path, {"is_active": False})
        assert world.rep.refused("POST", f"/orders/{draft['id']}/confirm")["code"] == code
        world.admin.patch(path, {"is_active": True})
        world.rep.post(f"/orders/{draft['id']}/confirm", expect=200)


def test_orders_need_a_price_and_an_active_customer(world: World) -> None:
    unpriced = world.admin.post(
        "/catalog/products",
        {"sku": "NEW-1", "name": "Unpriced Item", "units": [{"name": "Piece", "factor": "1"}]},
    )
    line = {"product_unit_id": unpriced["units"][0]["id"], "quantity": "1"}
    error = world.rep.refused("POST", "/orders", world.van_sale([*world.packets(), line]))
    assert error["code"] == "no_price"
    assert error["fields"][0]["field"] == "lines.1.product_unit_id"  # the form can mark the right row

    world.admin.patch(f"/customers/{world.customer['id']}", {"is_active": False})
    assert (
        world.rep.refused("POST", "/orders", world.van_sale(world.packets()))["code"] == "inactive_customer"
    )


def test_goods_given_at_no_charge_move_stock_but_not_money(world: World) -> None:
    world.admin.put(
        f"/catalog/price-lists/{world.price_list['id']}/prices",
        {"prices": [{"product_unit_id": world.packet, "price": "0.00"}]},
    )
    sample = world.rep.post("/orders", world.van_sale(world.packets("3")))
    assert (sample["status"], sample["total"]) == ("confirmed", "0.00")
    assert world.on_hand(world.van) == "117.000"
    assert world.balance() == "0.00"
    assert world.accountant.get(f"/balances/customers/{world.customer['id']}/statement")["total"] == 0


def test_amounts_too_large_to_record_are_refused_by_line(world: World) -> None:
    product = world.admin.post(
        "/catalog/products", {"sku": "BIG", "name": "Big", "units": [{"name": "Piece", "factor": "1"}]}
    )
    unit = product["units"][0]["id"]
    world.admin.put(
        f"/catalog/price-lists/{world.price_list['id']}/prices",
        {"prices": [{"product_unit_id": unit, "price": "999999999999.99"}]},
    )
    line = {"product_unit_id": unit, "quantity": "99999999999.999"}
    error = world.rep.refused("POST", "/orders", world.van_sale([line], confirm=False))
    assert error["code"] == "too_large" and error["fields"][0]["field"] == "lines.0.quantity"
    draft = {"customer_id": world.customer["id"], "warehouse_id": world.van["id"], "lines": [line]}
    assert world.rep.refused("POST", "/orders/quote", draft)["code"] == "too_large"


def test_reps_see_their_own_orders_supervisors_see_all(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets()))
    draft = world.rep.post("/orders", world.van_sale(world.packets(), confirm=False))
    other_rep = world.company.add_user("Sales Rep", "rep2@acme.example.com")
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")

    assert other_rep.get("/orders")["total"] == 0
    other_rep.refused("GET", f"/orders/{order['id']}", status=404)
    other_rep.refused("POST", f"/orders/{draft['id']}/cancel", status=404)
    assert supervisor.get("/orders")["total"] == 2
    assert supervisor.get(f"/orders/{order['id']}")["number"] == order["number"]
    assert supervisor.get("/orders", q="baraka")["total"] == 2  # found by the customer's name
    assert supervisor.get("/orders", q="SO-000001", status="confirmed")["total"] == 1
    # Someone who sees every order and may make sales can finish a rep's draft for them.
    assert supervisor.post(f"/orders/{draft['id']}/confirm", expect=200)["status"] == "confirmed"


# --- payments ------------------------------------------------------------------------------------------


def test_collecting_allocating_and_rejecting_a_payment(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.cartons("2")))
    assert order["total"] == "5568.00"

    def payment(amount: str, allocate: str, **extra: Any) -> dict[str, Any]:
        return {
            "customer_id": world.customer["id"],
            "amount": amount,
            "method": "mpesa",
            "reference": "SLK4H7Q2XN",
            "allocations": [{"order_id": order["id"], "amount": allocate}],
            **extra,
        }

    paid = world.rep.post("/payments", payment("4000.00", "4000.00"))
    assert (paid["number"], paid["status"]) == ("RC-000001", "pending")
    assert (
        paid["customer"]["name"] == "Baraka Mini Mart" and paid["received_by"]["full_name"] == "Wanjiru Rep"
    )
    assert paid["allocations"] == [
        {"order_id": order["id"], "order": {"id": order["id"], "number": "SO-000001"}, "amount": "4000.00"}
    ]
    assert world.balance() == "1568.00"
    invoice = world.accountant.get("/balances/invoices")["items"][0]
    assert (invoice["paid"], invoice["outstanding"]) == ("4000.00", "1568.00")

    # The order has 1568.00 left: allocating more than that is refused, on the line that asks for it.
    over = world.rep.refused("POST", "/payments", payment("2000.00", "2000.00"))
    assert over["code"] == "over_allocated" and over["fields"][0]["field"] == "allocations.0.amount"
    world.rep.refused("POST", "/payments", payment("100.00", "200.00"))  # more allocated than paid
    world.rep.refused(
        "POST", "/payments", {"customer_id": world.customer["id"], "amount": "10.00", "method": "cheque"}
    )

    # Reps collect; only accounts decide.
    world.rep.refused("POST", f"/payments/{paid['id']}/confirm", status=403)
    world.accountant.refused("POST", f"/payments/{paid['id']}/reject", {})  # a reason is required
    rejected = world.accountant.post(
        f"/payments/{paid['id']}/reject", {"note": "Code not found on the till statement"}, expect=200
    )
    assert rejected["status"] == "rejected" and rejected["reviewed_by"]["full_name"] == "Otieno Accounts"
    assert world.balance() == "5568.00"
    assert world.accountant.get("/balances/invoices")["items"][0]["outstanding"] == "5568.00"

    # Rejecting twice changes nothing; confirming a rejected payment is refused.
    world.accountant.post(f"/payments/{paid['id']}/reject", {"note": "Again"}, expect=200)
    assert world.balance() == "5568.00"
    assert world.accountant.refused("POST", f"/payments/{paid['id']}/confirm", {})["code"] == "wrong_status"

    # The full story stays on the statement, with a running balance and each document's number.
    statement = world.accountant.get(f"/balances/customers/{world.customer['id']}/statement")["items"]
    assert [
        (line["entry_type"], line["reference_number"], line["amount"], line["balance"]) for line in statement
    ] == [
        ("invoice", "SO-000001", "5568.00", "5568.00"),
        ("payment", "RC-000001", "-4000.00", "1568.00"),
        ("payment_reversal", "RC-000001", "4000.00", "5568.00"),
    ]

    # Paying in full clears the invoice from the unpaid list.
    settled = world.rep.post("/payments", payment("5568.00", "5568.00", method="cash", reference=None))
    world.accountant.post(f"/payments/{settled['id']}/confirm", expect=200)
    assert world.accountant.get("/balances/invoices")["total"] == 0
    assert world.accountant.get("/balances")["total"] == 0  # nobody owes anything
    assert world.balance() == "0.00"
    assert world.accountant.get("/payments", q="baraka", status="confirmed")["total"] == 1


def test_uploading_the_same_payment_twice_collects_once(world: World) -> None:
    body = {
        "id": str(uuid.uuid7()),
        "customer_id": world.customer["id"],
        "amount": "500.00",
        "method": "cash",
    }
    first = world.rep.post("/payments", body, expect=201)
    second = world.rep.post("/payments", body, expect=200)
    assert first["number"] == second["number"]
    assert world.balance() == "-500.00"  # paid ahead


def test_six_payments_cannot_settle_the_same_invoice(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets("10")))
    body = {
        "customer_id": world.customer["id"],
        "amount": order["total"],
        "method": "cash",
        "allocations": [{"order_id": order["id"], "amount": order["total"]}],
    }
    statuses = at_once(
        6, lambda client, _: client.post(f"{API}/payments", json=body, headers=world.rep.headers)
    )
    assert statuses == [201, 422, 422, 422, 422, 422]


def test_collections_are_by_customer_whoever_made_the_sale(world: World) -> None:
    """By design: someone who may see what customers owe sees every unpaid invoice of a customer and
    can collect against it, even when another rep made the sale. Their order details stay private."""
    order = world.rep.post("/orders", world.van_sale(world.packets("2")))
    relief = world.company.add_user("Sales Rep", "relief@acme.example.com")

    relief.refused("GET", f"/orders/{order['id']}", status=404)
    assert [i["number"] for i in relief.get("/balances/invoices")["items"]] == ["SO-000001"]
    collected = relief.post(
        "/payments",
        {
            "customer_id": world.customer["id"],
            "amount": order["total"],
            "method": "cash",
            "allocations": [{"order_id": order["id"], "amount": order["total"]}],
        },
    )
    assert collected["received_by"]["full_name"] == "Test User"
    assert world.rep.get("/payments")["total"] == 0  # a rep's payment list is what they collected
    assert world.balance() == "0.00"


@pytest.mark.parametrize("field", ["units", "sku"])
def test_catalog_rules(world: World, field: str) -> None:
    admin = world.admin
    if field == "units":
        no_base = {"sku": "X1", "name": "No base", "units": [{"name": "Carton", "factor": "24"}]}
        admin.refused("POST", "/catalog/products", no_base)
        two_base = {
            "sku": "X2",
            "name": "Two",
            "units": [{"name": "A", "factor": "1"}, {"name": "B", "factor": "1"}],
        }
        admin.refused("POST", "/catalog/products", two_base)
        with_bale = admin.post(
            f"/catalog/products/{world.product['id']}/units", {"name": "Bale", "factor": "240"}
        )
        assert [u["name"] for u in with_bale["units"]] == ["Packet", "Carton", "Bale"]
        admin.refused(
            "POST", f"/catalog/products/{world.product['id']}/units", {"name": "bale", "factor": "100"}
        )
        return

    clash = admin.refused(
        "POST",
        "/catalog/products",
        {"sku": "TEA-250", "name": "Clash", "units": [{"name": "P", "factor": "1"}]},
        status=409,
    )
    assert clash["fields"][0] == {
        "field": "sku",
        "message": "Another product already has this sku.",
        "type": "already_exists",
    }

    # Only one price list is the default at a time.
    promo = admin.post("/catalog/price-lists", {"name": "Promo", "is_default": True})
    assert {p["name"]: p["is_default"] for p in admin.get("/catalog/price-lists")} == {
        "Promo": True,
        "Standard": False,
    }
    listed = admin.get(f"/catalog/price-lists/{world.price_list['id']}/prices")["items"]
    assert [(p["unit_name"], p["price"]) for p in listed] == [("Packet", "110.00"), ("Carton", "2400.00")]
    # A new list shows every pack, unpriced, ready to be given its price.
    waiting = admin.get(f"/catalog/price-lists/{promo['id']}/prices", priced=False)["items"]
    assert [(p["unit_name"], p["factor"], p["price"]) for p in waiting] == [
        ("Packet", "1.000", None),
        ("Carton", "24.000", None),
    ]
    assert admin.get(f"/catalog/price-lists/{promo['id']}/prices", priced=True)["total"] == 0
