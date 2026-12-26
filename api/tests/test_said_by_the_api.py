"""Things the review of the screens found a page working out for itself. The API now says each of
them, so that no page compares money, reads a sign, tests a name or repeats a rule:

- how a balance stands (owes, paid ahead, nothing owed);
- after how many days an unpaid order is overdue;
- which of a product's packs is the one stock is counted in;
- why a role cannot be changed by the person looking at it;
- which way a stock correction goes, apart from how much;
- that an address with a malformed id in it leads nowhere, like any other unknown address.
"""

from collections.abc import Callable
from typing import Any

import pytest

from tandaza.modules.accounts import service as accounts
from tests.conftest import Company, Session_, World


def _pay(world: World, amount: str) -> dict[str, Any]:
    body = {"customer_id": world.customer["id"], "amount": amount, "method": "cash"}
    payment: dict[str, Any] = world.rep.post("/payments", body)
    return payment


def _standing(world: World) -> tuple[str, str, str]:
    """The balance, then the word for it on the customer's row and on their statement."""
    row = world.admin.get("/balances", owing_only=False, customer_id=world.customer["id"])["items"][0]
    statement = world.admin.get(f"/balances/customers/{world.customer['id']}/statement")
    assert statement["balance"] == row["balance"]
    return row["balance"], row["standing"], statement["standing"]


def test_a_balance_says_how_it_stands(world: World) -> None:
    assert _standing(world) == ("0.00", "nothing_owed", "nothing_owed")

    world.rep.post("/orders", world.van_sale(world.packets("2")))  # 255.20 with tax
    assert _standing(world) == ("255.20", "owes", "owes")

    _pay(world, "255.20")
    assert _standing(world) == ("0.00", "nothing_owed", "nothing_owed")

    _pay(world, "40.00")
    assert _standing(world) == ("-40.00", "paid_ahead", "paid_ahead")


def test_the_lists_that_speak_of_overdue_say_after_how_many_days(world: World) -> None:
    assert world.admin.get("/balances")["overdue_after_days"] == accounts.OVERDUE_AFTER_DAYS
    assert world.admin.get("/balances/invoices")["overdue_after_days"] == accounts.OVERDUE_AFTER_DAYS
    # The front page's line about overdue customers says it too, so its sentence can.
    assert world.admin.get("/overview")["attention"]["overdue"] == {
        "count": 0,
        "amount": "0.00",
        "after_days": accounts.OVERDUE_AFTER_DAYS,
    }


def test_one_pack_of_a_product_is_its_base(world: World) -> None:
    def bases(units: list[dict[str, Any]]) -> dict[str, bool]:
        return {unit["name"]: unit["is_base"] for unit in units}

    expected = {"Packet": True, "Carton": False}
    assert bases(world.product["units"]) == expected
    assert bases(world.admin.get(f"/catalog/products/{world.product['id']}")["units"]) == expected
    assert bases(world.admin.get("/catalog/products")["items"][0]["units"]) == expected

    # The order the packs were given in does not decide it: the one that holds 1 is the base.
    other = world.admin.post(
        "/catalog/products",
        {
            "sku": "SUGAR-1KG",
            "name": "Sugar 1kg",
            "units": [{"name": "Bale", "factor": "20"}, {"name": "Bag", "factor": "1"}],
        },
    )
    assert bases(other["units"]) == {"Bale": False, "Bag": True}


def _locked(session: Session_, name: str) -> str | None:
    role = next(r for r in session.get("/roles") if r["name"] == name)
    alone = session.get(f"/roles/{role['id']}")
    assert alone["locked"] == role["locked"], "the list and the role's own page must agree"
    locked: str | None = role["locked"]
    return locked


def test_a_role_says_why_it_cannot_be_changed(company: Company) -> None:
    admin = company.sign_in()
    company.add_role("Roles Clerk", ["users.view", "roles.manage", "customers.view"])
    clerk = company.add_user("Roles Clerk", "clerk@acme.example.com")
    company.add_role("Viewer", ["customers.view"])

    # The fixed role says so to everyone, its own holder included.
    fixed = "The Administrator role always has every permission and cannot be edited."
    assert _locked(admin, "Administrator") == fixed
    assert _locked(clerk, "Administrator") == fixed
    assert admin.get("/auth/me")["role"]["locked"] == fixed

    assert _locked(clerk, "Roles Clerk") == "You cannot change your own role."
    assert _locked(clerk, "Sales Rep") == "You cannot change a role that allows more than your own."
    assert _locked(clerk, "Viewer") is None
    assert _locked(admin, "Sales Rep") is None


@pytest.mark.parametrize("name", ["Administrator", "Roles Clerk", "Sales Rep", "Viewer"])
def test_the_reason_a_role_gives_is_the_refusal_a_change_gets(company: Company, name: str) -> None:
    """`locked` and `update_role` must be one rule: a sentence shown for a change that would go
    through, or none shown for one that is refused, would each mislead."""
    company.add_role("Roles Clerk", ["users.view", "roles.manage", "customers.view"])
    clerk = company.add_user("Roles Clerk", "clerk@acme.example.com")
    company.add_role("Viewer", ["customers.view"])

    role = next(r for r in clerk.get("/roles") if r["name"] == name)
    response = clerk.send("PATCH", f"/roles/{role['id']}", {"name": f"{name} renamed"})
    if role["locked"] is None:
        assert response.status_code == 200, response.text
    else:
        assert response.status_code in (403, 422), response.text
        assert response.json()["detail"] == role["locked"]


def _correct(world: World, **values: Any) -> dict[str, Any]:
    return {
        "warehouse_id": world.store["id"],
        "product_id": world.product["id"],
        "entry_type": "adjustment",
        **values,
    }


def test_a_correction_can_say_its_direction_apart_from_its_quantity(world: World) -> None:
    before = world.on_hand(world.store)  # 120 packets: ten cartons in, five loaded onto the van
    assert before == "120.000"

    out = world.admin.post("/inventory/entries", _correct(world, quantity="5", direction="out"))
    assert out["quantity"] == "-5.000" and world.on_hand(world.store) == "115.000"

    back = world.admin.post("/inventory/entries", _correct(world, quantity="2", direction="in"))
    assert back["quantity"] == "2.000" and world.on_hand(world.store) == "117.000"

    # Without a direction the quantity's own sign still says it, as before.
    signed = world.admin.post("/inventory/entries", _correct(world, quantity="-7"))
    assert signed["quantity"] == "-7.000" and world.on_hand(world.store) == "110.000"

    # A direction counts in packs too: one carton out is 24 packets out.
    carton = world.admin.post(
        "/inventory/entries",
        _correct(world, quantity="1", direction="out", product_unit_id=world.carton),
    )
    assert carton["quantity"] == "-24.000" and world.on_hand(world.store) == "86.000"


def test_a_direction_and_a_minus_sign_together_are_refused_beside_the_quantity(world: World) -> None:
    for direction in ("in", "out"):
        error = world.admin.refused(
            "POST", "/inventory/entries", _correct(world, quantity="-5", direction=direction)
        )
        assert error["fields"] == [
            {
                "field": "quantity",
                "message": "Write the quantity without a minus sign.",
                "type": "signed_with_direction",
            }
        ]
    assert world.on_hand(world.store) == "120.000"


def test_only_a_correction_can_take_stock_out_whichever_way_it_is_said(world: World) -> None:
    for entry_type in ("receipt", "opening"):
        body = {**_correct(world, quantity="5", direction="out"), "entry_type": entry_type}
        error = world.admin.refused("POST", "/inventory/entries", body)
        assert error["detail"] == "Only an adjustment can remove stock."
    # Taking out more than is there is refused the same way as with a signed quantity.
    too_much = world.admin.refused(
        "POST", "/inventory/entries", _correct(world, quantity="500", direction="out")
    )
    assert too_much["code"] == "insufficient_stock"
    assert world.on_hand(world.store) == "120.000"


def test_an_address_with_a_malformed_id_is_not_found(
    world: World, make_company: Callable[[str], Company]
) -> None:
    """A link that was mistyped or cut off gets the answer an unknown record gets, so a screen has
    one case to show for it and never an error about an id nobody typed."""
    paths = [
        "/orders/abc",
        "/payments/abc",
        "/customers/abc",
        "/balances/customers/abc/statement",
        "/catalog/products/abc",
        "/catalog/price-lists/abc",
        "/roles/abc",
        "/users/abc",
        "/inventory/warehouses/abc",
        "/orders/0199a6e1-7d2b-7c11-8f37",  # an id cut short
    ]
    for path in paths:
        error = world.admin.refused("GET", path, status=404)
        assert error == {"code": "not_found", "detail": "Nothing was found at this address.", "fields": []}

    # Whatever else is wrong with the request, the address is what leads nowhere.
    assert world.admin.refused("PATCH", "/customers/abc", {"nonsense": 1}, status=404)["code"] == "not_found"
    assert world.admin.refused("POST", "/orders/abc/confirm", status=404)["code"] == "not_found"

    # An id that is well formed and wrong stays a refusal about that value: in the query...
    query = world.admin.refused("GET", "/orders", customer_id="abc")
    assert query["fields"][0] == {
        "field": "customer_id",
        "message": "This is not a valid id.",
        "type": "uuid_parsing",
    }
    # ...and in a body, where it is the form's own field that is wrong.
    body = world.admin.refused("POST", "/payments", {"customer_id": "abc", "amount": "1", "method": "cash"})
    assert body["fields"][0]["field"] == "customer_id"
    assert body["fields"][0]["message"] == "This is not a valid id."


def test_a_blank_id_in_a_form_is_a_missing_value(world: World) -> None:
    """A picker left empty sends "", and the person is told what any empty required field is told."""
    for blank in ("", None):
        body = {"customer_id": blank, "amount": "10.00", "method": "cash"}
        error = world.admin.refused("POST", "/payments", body)
        assert error["fields"][0]["field"] == "customer_id"
        assert error["fields"][0]["message"] == "This is required."

    sale = {**world.van_sale(world.packets("1")), "customer_id": ""}
    assert world.rep.refused("POST", "/orders", sale)["fields"][0]["message"] == "This is required."

    # A blank id in the address bar's query is not a form field: it stays what it is.
    query = world.admin.refused("GET", "/orders", customer_id="")
    assert query["fields"][0]["message"] == "This is not a valid id."
