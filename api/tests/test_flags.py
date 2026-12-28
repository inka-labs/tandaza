"""Two things a screen may not work out for itself, so the API says them: whether an order is fully
paid, and whether a pack has been sold."""

from tests.conftest import World


def _settled(world: World, order_id: str) -> tuple[bool, bool]:
    """The flag on the order itself, and on its row in the list: they must agree."""
    alone = world.admin.get(f"/orders/{order_id}")["settled"]
    listed = next(o["settled"] for o in world.admin.get("/orders")["items"] if o["id"] == order_id)
    return alone, listed


def test_an_order_is_settled_once_nothing_is_left_to_pay(world: World) -> None:
    order = world.rep.post("/orders", world.van_sale(world.packets("2")))  # 2 x 110.00 + 16% = 255.20
    assert order["total"] == "255.20" and order["settled"] is False
    assert _settled(world, order["id"]) == (False, False)

    def pay(amount: str) -> dict[str, str]:
        return world.rep.post(  # type: ignore[no-any-return]
            "/payments",
            {
                "customer_id": world.customer["id"],
                "amount": amount,
                "method": "cash",
                "allocations": [{"order_id": order["id"], "amount": amount}],
            },
        )

    pay("200.00")
    assert _settled(world, order["id"]) == (False, False)

    last = pay("55.20")
    assert _settled(world, order["id"]) == (True, True)
    assert world.admin.get(f"/orders/{order['id']}")["outstanding"] == "0.00"

    # A rejected payment puts what it paid back on the order, so the order is no longer settled.
    world.accountant.post(f"/payments/{last['id']}/reject", {"note": "Cash short on banking."}, expect=200)
    assert _settled(world, order["id"]) == (False, False)


def test_a_draft_and_a_cancelled_order_are_never_settled(world: World) -> None:
    draft = world.rep.post("/orders", {**world.van_sale(world.packets("1")), "confirm": False})
    assert draft["settled"] is False and draft["outstanding"] is None
    cancelled = world.rep.post(f"/orders/{draft['id']}/cancel", expect=200)
    assert cancelled["settled"] is False


def test_a_pack_says_whether_it_has_been_sold(world: World) -> None:
    def sold() -> dict[str, bool]:
        units = world.admin.get(f"/catalog/products/{world.product['id']}")["units"]
        return {unit["name"]: unit["sold"] for unit in units}

    assert sold() == {"Packet": False, "Carton": False}
    listed = world.admin.get("/catalog/products")["items"][0]["units"]
    assert [unit["sold"] for unit in listed] == [False, False]

    # A draft counts: the pack is on an order line, which is what stops it being resized or removed.
    world.rep.post("/orders", {**world.van_sale(world.packets("1")), "confirm": False})
    assert sold() == {"Packet": True, "Carton": False}

    # The flag agrees with what the API then allows: an unsold pack can be resized, a sold one cannot.
    resized = world.admin.patch(
        f"/catalog/products/{world.product['id']}/units/{world.carton}", {"factor": "12"}
    )
    assert {unit["name"]: unit["factor"] for unit in resized["units"]}["Carton"] == "12.000"

    world.rep.post("/orders", {**world.van_sale(world.cartons("1")), "confirm": False})
    assert sold() == {"Packet": True, "Carton": True}
    stuck = world.admin.refused(
        "PATCH", f"/catalog/products/{world.product['id']}/units/{world.carton}", {"factor": "24"}, status=409
    )
    assert stuck["code"] == "unit_in_use"
