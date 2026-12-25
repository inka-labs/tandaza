"""The first slice end to end: stock in, load a van, sell from it, collect, and check every report agrees."""

import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta
from threading import Barrier
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from tandaza.main import app
from tests.conftest import Company, Session_

NAIROBI = ZoneInfo("Africa/Nairobi")  # new companies default to this zone; reports use it for day edges


@dataclass
class World:
    company: Company
    admin: Session_
    rep: Session_
    accountant: Session_
    customer: dict[str, Any]
    product: dict[str, Any]
    packet: str  # product unit ids
    carton: str
    store: dict[str, Any]
    van: dict[str, Any]


@pytest.fixture
def world(company: Company) -> World:
    """A tea product sold by the packet (110.00) or carton of 24 (2400.00), 16% tax.
    Ten cartons received into the main store, five of them loaded onto the rep's van."""
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@acme.example.com", "Wanjiru Rep")
    accountant = company.add_user("Accountant", "accounts@acme.example.com", "Otieno Accounts")
    rep_id = rep.get("/auth/me")["user"]["id"]

    product = admin.post(
        "/catalog/products",
        {
            "sku": "TEA-250",
            "name": "Highland Black Tea 250g",
            "units": [{"name": "Packet", "factor": "1"}, {"name": "Carton", "factor": "24"}],
        },
    )
    packet, carton = (unit["id"] for unit in product["units"])
    price_list = admin.post("/catalog/price-lists", {"name": "Standard", "is_default": True})
    admin.put(
        f"/catalog/price-lists/{price_list['id']}/prices",
        {
            "prices": [
                {"product_unit_id": packet, "price": "110.00"},
                {"product_unit_id": carton, "price": "2400.00"},
            ]
        },
    )
    store = admin.post("/inventory/warehouses", {"code": "MAIN", "name": "Main store"})
    van = admin.post(
        "/inventory/warehouses",
        {"code": "VAN1", "name": "Van KDA 001A", "kind": "van", "assigned_user_id": rep_id},
    )
    admin.post(
        "/inventory/entries",
        {
            "warehouse_id": store["id"],
            "product_id": product["id"],
            "product_unit_id": carton,
            "quantity": "10",
            "entry_type": "receipt",
        },
    )
    admin.post(
        "/inventory/transfers",
        {
            "from_warehouse_id": store["id"],
            "to_warehouse_id": van["id"],
            "lines": [{"product_id": product["id"], "quantity": "120"}],
        },
    )
    customer = admin.post("/customers", {"code": "C001", "name": "Baraka Mini Mart", "credit_limit": "50000"})
    return World(company, admin, rep, accountant, customer, product, packet, carton, store, van)


def on_hand(world: World, warehouse: dict[str, Any]) -> str:
    rows = world.admin.get("/inventory/balances", warehouse_id=warehouse["id"], include_zero=True)["items"]
    return str(rows[0]["quantity"]) if rows else "0.000"


def balance(world: World) -> str:
    rows = world.admin.get("/balances", owing_only=False)["items"]
    return str(next(r["balance"] for r in rows if r["customer_id"] == world.customer["id"]))


def van_sale(world: World, lines: list[dict[str, str]], **extra: Any) -> dict[str, Any]:
    return {
        "customer_id": world.customer["id"],
        "warehouse_id": world.van["id"],
        "lines": lines,
        "confirm": True,
        **extra,
    }


def test_loading_the_van_moves_stock_without_creating_any(world: World) -> None:
    assert on_hand(world, world.store) == "120.000"
    assert on_hand(world, world.van) == "120.000"

    # More than the store holds is refused, and nothing moves.
    refused = world.admin.post(
        "/inventory/transfers",
        {
            "from_warehouse_id": world.store["id"],
            "to_warehouse_id": world.van["id"],
            "lines": [{"product_id": world.product["id"], "quantity": "121"}],
        },
        expect=422,
    )
    assert refused["code"] == "insufficient_stock"
    assert "120" in refused["detail"]
    assert on_hand(world, world.store) == "120.000"


def test_van_sale_takes_stock_and_invoices_the_customer(world: World) -> None:
    order = world.rep.post(
        "/orders",
        van_sale(
            world,
            [
                {"product_unit_id": world.carton, "quantity": "2"},
                {"product_unit_id": world.packet, "quantity": "6"},
            ],
        ),
    )

    assert order["status"] == "confirmed"
    assert order["number"] == "SO-000001"
    # 2 x 2400.00 + 6 x 110.00 = 5460.00; tax 16% = 873.60
    assert (order["subtotal"], order["tax_total"], order["total"]) == ("5460.00", "873.60", "6333.60")
    carton_line = next(line for line in order["lines"] if line["unit_name"] == "Carton")
    assert carton_line["base_quantity"] == "48.000"
    assert carton_line["product_name"] == "Highland Black Tea 250g"

    assert on_hand(world, world.van) == "66.000"  # 120 - (48 + 6)
    assert on_hand(world, world.store) == "120.000"
    assert balance(world) == "6333.60"

    invoices = world.accountant.get("/balances/invoices")["items"]
    assert [(i["number"], i["paid"], i["outstanding"]) for i in invoices] == [
        ("SO-000001", "0.00", "6333.60")
    ]


def test_prices_come_from_the_server_not_the_client(world: World) -> None:
    line = {"product_unit_id": world.packet, "quantity": "1", "unit_price": "1.00"}
    world.rep.post("/orders", van_sale(world, [line]), expect=422)


def test_uploading_the_same_order_twice_sells_once(world: World) -> None:
    """A field device retries when it cannot tell whether an upload arrived."""
    body = van_sale(world, [{"product_unit_id": world.carton, "quantity": "1"}], id=str(uuid.uuid7()))

    first = world.rep.post("/orders", body, expect=201)
    second = world.rep.post("/orders", body, expect=200)

    assert second["id"] == first["id"] and second["number"] == first["number"]
    assert on_hand(world, world.van) == "96.000"
    assert balance(world) == "2784.00"
    assert world.rep.get("/orders")["total"] == 1
    # Confirming again is harmless too.
    world.rep.post(f"/orders/{first['id']}/confirm", expect=200)
    assert on_hand(world, world.van) == "96.000"


def test_a_sale_the_van_cannot_cover_is_refused_whole(world: World) -> None:
    refused = world.rep.post(
        "/orders", van_sale(world, [{"product_unit_id": world.carton, "quantity": "6"}]), expect=422
    )

    assert refused["code"] == "insufficient_stock"
    assert "Highland Black Tea 250g" in refused["detail"]
    assert world.rep.get("/orders")["total"] == 0  # not even a draft is left behind
    assert on_hand(world, world.van) == "120.000"
    assert balance(world) == "0.00"


def test_simultaneous_confirmations_cannot_oversell_the_van(world: World) -> None:
    """Four drafts of 2 cartons each are confirmed at the same instant; the van holds 5.

    Drafts are used on purpose. Creating an order takes the company's order-number lock, which would
    queue the requests by itself; confirming a draft does not, so this exercises the warehouse lock.
    """
    draft = van_sale(world, [{"product_unit_id": world.carton, "quantity": "2"}], confirm=False)
    order_ids = [world.rep.post("/orders", draft)["id"] for _ in range(4)]
    barrier = Barrier(len(order_ids))
    headers = {"Authorization": f"Bearer {world.rep.token}"}

    def confirm(order_id: str) -> int:
        with TestClient(app) as client:
            barrier.wait(timeout=10)
            return client.post(f"/api/v1/orders/{order_id}/confirm", headers=headers).status_code

    with ThreadPoolExecutor(max_workers=len(order_ids)) as pool:
        results = sorted(pool.map(confirm, order_ids))

    assert results == [200, 200, 422, 422]
    assert on_hand(world, world.van) == "24.000"  # 120 - 2 sales of 48, never negative
    assert balance(world) == "11136.00"  # exactly two invoices of 5568.00


def test_drafts_have_no_effect_until_confirmed(world: World) -> None:
    body = van_sale(world, [{"product_unit_id": world.packet, "quantity": "10"}], confirm=False)
    draft = world.rep.post("/orders", body)
    assert draft["status"] == "draft"
    assert on_hand(world, world.van) == "120.000"
    assert balance(world) == "0.00"

    cancelled = world.rep.post(f"/orders/{draft['id']}/cancel", expect=200)
    assert cancelled["status"] == "cancelled"
    world.rep.post(f"/orders/{draft['id']}/confirm", expect=422)

    confirmed = world.rep.post(
        "/orders", van_sale(world, [{"product_unit_id": world.packet, "quantity": "10"}])
    )
    world.rep.post(f"/orders/{confirmed['id']}/cancel", expect=422)  # needs a credit note


def test_orders_need_a_price_and_an_active_customer(world: World) -> None:
    unpriced = world.admin.post(
        "/catalog/products",
        {"sku": "NEW-1", "name": "Unpriced Item", "units": [{"name": "Piece", "factor": "1"}]},
    )
    line = {"product_unit_id": unpriced["units"][0]["id"], "quantity": "1"}
    assert world.rep.post("/orders", van_sale(world, [line]), expect=422)["code"] == "no_price"

    world.admin.patch(f"/customers/{world.customer['id']}", {"is_active": False})
    world.rep.post(
        "/orders", van_sale(world, [{"product_unit_id": world.packet, "quantity": "1"}]), expect=422
    )


def test_reps_see_their_own_orders_supervisors_see_all(world: World) -> None:
    order = world.rep.post("/orders", van_sale(world, [{"product_unit_id": world.packet, "quantity": "1"}]))
    other_rep = world.company.add_user("Sales Rep", "rep2@acme.example.com")
    supervisor = world.company.add_user("Supervisor", "sup@acme.example.com")

    assert other_rep.get("/orders")["total"] == 0
    other_rep.get(f"/orders/{order['id']}", expect=404)
    other_rep.post(f"/orders/{order['id']}/cancel", expect=404)
    assert supervisor.get("/orders")["total"] == 1
    assert supervisor.get(f"/orders/{order['id']}")["number"] == order["number"]


def test_collecting_allocating_and_rejecting_a_payment(world: World) -> None:
    order = world.rep.post("/orders", van_sale(world, [{"product_unit_id": world.carton, "quantity": "2"}]))
    assert order["total"] == "5568.00"

    def pay(amount: str, allocate: str, expect: int = 201, **extra: Any) -> Any:
        body = {
            "customer_id": world.customer["id"],
            "amount": amount,
            "method": "mpesa",
            "reference": "SLK4H7Q2XN",
            "allocations": [{"order_id": order["id"], "amount": allocate}],
            **extra,
        }
        return world.rep.post("/payments", body, expect=expect)

    payment = pay("4000.00", "4000.00")
    assert (payment["number"], payment["status"]) == ("RC-000001", "pending")
    assert balance(world) == "1568.00"
    invoice = world.accountant.get("/balances/invoices")["items"][0]
    assert (invoice["paid"], invoice["outstanding"]) == ("4000.00", "1568.00")

    # The order has 1568.00 left: allocating more than that is refused.
    assert pay("2000.00", "2000.00", expect=422)["code"] == "over_allocated"
    # An allocation larger than the payment itself never gets past validation.
    pay("100.00", "200.00", expect=422)
    # A non-cash payment must carry its reference.
    world.rep.post(
        "/payments", {"customer_id": world.customer["id"], "amount": "10.00", "method": "cheque"}, expect=422
    )

    # Reps collect; only accounts decide.
    world.rep.post(f"/payments/{payment['id']}/confirm", expect=403)
    world.accountant.post(f"/payments/{payment['id']}/reject", {}, expect=422)  # a reason is required
    rejected = world.accountant.post(
        f"/payments/{payment['id']}/reject", {"note": "Code not found on the till statement"}, expect=200
    )
    assert rejected["status"] == "rejected"
    assert balance(world) == "5568.00"
    assert world.accountant.get("/balances/invoices")["items"][0]["outstanding"] == "5568.00"

    # Rejecting twice changes nothing; confirming a rejected payment is refused.
    world.accountant.post(f"/payments/{payment['id']}/reject", {"note": "Again"}, expect=200)
    assert balance(world) == "5568.00"
    world.accountant.post(f"/payments/{payment['id']}/confirm", expect=422)

    # The full story stays on the statement, with a running balance.
    statement = world.accountant.get(f"/balances/customers/{world.customer['id']}/statement")["items"]
    assert [(line["entry_type"], line["amount"], line["balance"]) for line in statement] == [
        ("invoice", "5568.00", "5568.00"),
        ("payment", "-4000.00", "1568.00"),
        ("payment_reversal", "4000.00", "5568.00"),
    ]

    # Paying in full clears the invoice from the unpaid list.
    settled = pay("5568.00", "5568.00", method="cash", reference=None)
    world.accountant.post(f"/payments/{settled['id']}/confirm", expect=200)
    assert world.accountant.get("/balances/invoices")["total"] == 0
    assert world.accountant.get("/balances")["total"] == 0  # nobody owes anything
    assert balance(world) == "0.00"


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
    assert balance(world) == "-500.00"  # paid ahead


def test_stock_reports_are_views_of_one_ledger(world: World) -> None:
    yesterday = datetime.now(NAIROBI) - timedelta(days=1)
    world.rep.post("/orders", van_sale(world, [{"product_unit_id": world.carton, "quantity": "1"}]))
    # A count found two packets damaged.
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.van["id"],
            "product_id": world.product["id"],
            "quantity": "-2",
            "entry_type": "adjustment",
            "note": "Damaged in transit",
        },
    )
    world.admin.post(
        "/inventory/entries",
        {
            "warehouse_id": world.van["id"],
            "product_id": world.product["id"],
            "quantity": "-2",
            "entry_type": "receipt",
        },
        expect=422,
    )

    assert on_hand(world, world.van) == "94.000"  # 120 - 24 - 2

    statement = world.admin.get("/inventory/entries", warehouse_id=world.van["id"])["items"]
    assert sorted((e["entry_type"], e["quantity"]) for e in statement) == [
        ("adjustment", "-2.000"),
        ("sale", "-24.000"),
        ("transfer_in", "120.000"),
    ]
    assert sum(float(e["quantity"]) for e in statement) == 94.0

    today = datetime.now(NAIROBI).date().isoformat()
    movement = world.admin.get(
        "/inventory/movement", date_from=today, date_to=today, warehouse_id=world.van["id"]
    )
    row = movement["items"][0]
    assert (row["opening"], row["received"], row["issued"], row["closing"]) == (
        "0.000",
        "120.000",
        "26.000",
        "94.000",
    )
    # Looking only at yesterday, nothing had happened yet.
    day = yesterday.date().isoformat()
    earlier = world.admin.get("/inventory/movement", date_from=day, date_to=day, warehouse_id=world.van["id"])
    assert all(r["closing"] == "0.000" for r in earlier["items"])
    world.admin.get("/inventory/movement", date_from=today, date_to=day, expect=422)


def test_catalog_rules(world: World) -> None:
    admin = world.admin
    no_base = {"sku": "X1", "name": "No base", "units": [{"name": "Carton", "factor": "24"}]}
    admin.post("/catalog/products", no_base, expect=422)
    two_base = {
        "sku": "X2",
        "name": "Two",
        "units": [{"name": "A", "factor": "1"}, {"name": "B", "factor": "1"}],
    }
    admin.post("/catalog/products", two_base, expect=422)
    admin.post(
        "/catalog/products",
        {"sku": "TEA-250", "name": "Clash", "units": [{"name": "P", "factor": "1"}]},
        expect=409,
    )

    with_bale = admin.post(
        f"/catalog/products/{world.product['id']}/units", {"name": "Bale", "factor": "240"}
    )
    assert [u["name"] for u in with_bale["units"]] == ["Packet", "Carton", "Bale"]
    admin.post(
        f"/catalog/products/{world.product['id']}/units", {"name": "bale", "factor": "100"}, expect=422
    )

    # Only one price list is the default at a time.
    promo = admin.post("/catalog/price-lists", {"name": "Promo", "is_default": True})
    lists = {p["name"]: p["is_default"] for p in admin.get("/catalog/price-lists")}
    assert lists == {"Promo": True, "Standard": False}
    prices = admin.get(f"/catalog/price-lists/{promo['id']}/prices")
    assert prices["total"] == 0
    standard = next(p for p in admin.get("/catalog/price-lists") if p["name"] == "Standard")
    listed = admin.get(f"/catalog/price-lists/{standard['id']}/prices")["items"]
    assert [(p["unit_name"], p["price"]) for p in listed] == [("Packet", "110.00"), ("Carton", "2400.00")]
