"""Things the review of the screens found a page working out for itself. The API now says each of
them, so that no page compares money, reads a sign, tests a name or repeats a rule:

- how a balance stands (owes, paid ahead, nothing owed);
- after how many days an unpaid order is overdue;
- which of a product's packs is the one stock is counted in;
- why a role cannot be changed, or removed, by the person looking at it;
- why a user cannot be changed, and which permissions the person may not give;
- that a list with nothing to add up has no sums;
- every refusal about a payment or a period in words a person can be shown, with no code name in it;
- which way a stock correction goes, apart from how much;
- that an address with a malformed id in it leads nowhere, like any other unknown address.
"""

from collections.abc import Callable
from typing import Any

import pytest

from tandaza.core.permissions import Permission, with_required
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


def _clerks(company: Company) -> tuple[Session_, Session_]:
    """An administrator, and a clerk who manages users and roles but holds less than most roles."""
    admin = company.sign_in()
    company.add_role("Clerk", ["users.view", "users.manage", "roles.manage", "customers.view"])
    return admin, company.add_user("Clerk", "clerk@acme.example.com")


def test_a_role_says_why_it_cannot_be_removed(company: Company) -> None:
    admin, clerk = _clerks(company)
    company.add_role("Viewer", ["customers.view"])
    company.add_role("Shared", ["customers.view"])
    company.add_user("Shared", "one@acme.example.com")

    def kept(session: Session_, name: str) -> str | None:
        role = next(r for r in session.get("/roles") if r["name"] == name)
        alone = session.get(f"/roles/{role['id']}")
        assert alone["cannot_remove"] == role["cannot_remove"], "the list and the role's page must agree"
        reason: str | None = role["cannot_remove"]
        return reason

    assert kept(admin, "Administrator") == "The Administrator role cannot be removed."
    assert kept(admin, "Shared") == "1 person holds this role. Give them another role first."
    company.add_user("Shared", "two@acme.example.com")
    assert kept(admin, "Shared") == "2 people hold this role. Give them another role first."
    # The clerk's own role is held by the clerk, and that is what it says.
    assert kept(clerk, "Clerk") == "1 person holds this role. Give them another role first."
    # Nobody holds Storekeeper, but it allows more than the clerk's role does.
    assert kept(clerk, "Storekeeper") == "You cannot remove a role that allows more than your own."
    assert kept(admin, "Storekeeper") is None
    assert kept(clerk, "Viewer") is None


@pytest.mark.parametrize("name", ["Administrator", "Clerk", "Shared", "Storekeeper", "Viewer"])
def test_the_reason_a_role_gives_is_the_refusal_a_removal_gets(company: Company, name: str) -> None:
    """`cannot_remove` and `delete_role` must be one rule, as `locked` and `update_role` are."""
    _, clerk = _clerks(company)
    company.add_role("Viewer", ["customers.view"])
    company.add_role("Shared", ["customers.view"])
    company.add_user("Shared", "one@acme.example.com")

    role = next(r for r in clerk.get("/roles") if r["name"] == name)
    response = clerk.send("DELETE", f"/roles/{role['id']}")
    if role["cannot_remove"] is None:
        assert response.status_code == 204, response.text
        assert name not in [r["name"] for r in clerk.get("/roles")]
    else:
        assert response.status_code in (403, 409), response.text
        assert response.json()["detail"] == role["cannot_remove"]
        assert name in [r["name"] for r in clerk.get("/roles")]


def test_a_user_says_why_they_cannot_be_changed(company: Company) -> None:
    admin, clerk = _clerks(company)
    company.add_role("Viewer", ["users.view"])
    viewer = company.add_user("Viewer", "viewer@acme.example.com")
    above = "You cannot change a user whose role allows more than your own."

    def seen(session: Session_) -> dict[str, tuple[bool, str | None]]:
        rows = session.get("/users")["items"]
        for row in rows:
            alone = session.get(f"/users/{row['id']}")
            assert (alone["editable"], alone["locked"]) == (row["editable"], row["locked"])
        return {row["email"]: (row["editable"], row["locked"]) for row in rows}

    # The administrator may change everyone. The clerk may change everyone but the administrator.
    assert set(seen(admin).values()) == {(True, None)}
    assert seen(clerk) == {
        "admin@acme.example.com": (False, above),
        "clerk@acme.example.com": (True, None),
        "viewer@acme.example.com": (True, None),
    }
    # `locked` is about the person looked at, whoever is looking. Whether the one looking may change
    # users at all is their permission, which `editable` takes in and a screen checks for itself.
    assert seen(viewer) == {
        "admin@acme.example.com": (False, above),
        "clerk@acme.example.com": (False, above),
        "viewer@acme.example.com": (False, None),
    }
    assert clerk.get("/auth/me")["user"]["locked"] is None

    # The sentence is the refusal a change gets, and none is shown for a change that goes through.
    for row in clerk.get("/users")["items"]:
        response = clerk.send("PATCH", f"/users/{row['id']}", {"phone": "+254 700 000001"})
        if row["locked"] is None:
            assert response.status_code == 200, response.text
        else:
            assert response.status_code == 403, response.text
            assert response.json()["detail"] == row["locked"]


def test_a_permission_says_whether_the_person_may_give_it(company: Company) -> None:
    admin, clerk = _clerks(company)
    not_held = "You cannot give a permission you do not hold yourself."

    assert {p["locked"] for p in admin.get("/roles/permissions")} == {None}

    listed = {p["code"]: p for p in clerk.get("/roles/permissions")}
    own = set(clerk.get("/auth/me")["role"]["permissions"])
    assert own == {"users.view", "users.manage", "roles.manage", "customers.view"}
    assert {code for code, p in listed.items() if p["locked"] is None} == own
    assert {p["locked"] for code, p in listed.items() if code not in own} == {not_held}

    # What the list says is what saving a role does: one of the clerk's own goes through...
    made = clerk.send("POST", "/roles", {"name": "Lookers", "permissions": ["customers.view"]})
    assert made.status_code == 201, made.text
    # ...and one marked is refused in the same words, naming it as the screen does, not by its code.
    refused = clerk.refused(
        "POST", "/roles", {"name": "Sellers", "permissions": ["orders.create"]}, status=403
    )
    assert refused["code"] == "permission_above_own"
    label = listed["orders.create"]["label"]
    assert refused["detail"] == f"{not_held.removesuffix('.')} ({label})."
    assert refused["fields"][0]["field"] == "permissions"
    assert "orders.create" not in refused["detail"]


def test_a_list_with_nothing_to_add_up_has_no_sums(world: World) -> None:
    """A screen shows the sums whenever they are given. It never looks at a count, or at which
    filter is on, to decide whether they mean anything."""
    get = world.accountant.get
    assert world.rep.get("/orders")["totals"] is None
    assert get("/payments")["totals"] is None
    assert get("/balances")["totals"] is None
    assert get("/balances/invoices")["totals"] is None

    # A draft is listed, and is not one of the orders the sums are over.
    draft = world.rep.post("/orders", world.van_sale(world.packets("1"), confirm=False))
    listed = world.rep.get("/orders")
    assert [o["id"] for o in listed["items"]] == [draft["id"]] and listed["totals"] is None

    world.rep.post(f"/orders/{draft['id']}/confirm", expect=200)
    assert world.rep.get("/orders")["totals"]["orders"] == 1
    assert world.rep.get("/orders", status="draft")["totals"] is None
    assert get("/balances")["totals"]["customers"] == 1
    assert get("/balances/invoices")["totals"]["invoices"] == 1

    # A rejected payment is listed, and is not one of the payments the sums are over.
    payment = _pay(world, "50.00")
    assert get("/payments")["totals"]["payments"] == 1
    world.accountant.post(f"/payments/{payment['id']}/reject", {"note": "Bounced"}, expect=200)
    rejected = get("/payments", status="rejected")
    assert rejected["total"] == 1 and rejected["totals"] is None
    assert get("/payments")["totals"] is None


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


def test_a_refusal_never_names_a_field_or_a_method_by_its_code(world: World) -> None:
    """`detail` is shown to people as it is, so it is written for them: "an M-Pesa payment", never
    "a mpesa payment"; "a date it can be banked", never "maturity_date"."""
    order = world.rep.post("/orders", world.van_sale(world.packets("2")))  # 255.20 with tax
    pay = {"customer_id": world.customer["id"], "amount": "100.00"}
    one = {"order_id": order["id"], "amount": "10.00"}
    refused = {
        "An M-Pesa payment needs its reference.": {**pay, "method": "mpesa"},
        "A cheque payment needs its reference.": {**pay, "method": "cheque"},
        "A bank transfer payment needs its reference.": {**pay, "method": "bank_transfer"},
        "Only a cheque has a date it can be banked. Leave it empty for other payments.": {
            **pay,
            "method": "cash",
            "maturity_date": "2027-01-15",
        },
        "The same order appears twice. Give each order one amount.": {
            **pay,
            "method": "cash",
            "allocations": [one, one],
        },
        "The amounts set against orders add up to more than the payment.": {
            **pay,
            "method": "cash",
            "allocations": [{"order_id": order["id"], "amount": "100.01"}],
        },
    }
    for sentence, body in refused.items():
        assert world.rep.refused("POST", "/payments", body)["detail"] == sentence
    assert world.accountant.get("/payments")["total"] == 0

    backwards = world.admin.refused(
        "GET", "/inventory/movement", date_from="2026-12-20", date_to="2026-12-01"
    )
    assert backwards["code"] == "period_backwards"
    assert backwards["detail"] == "The period's last day is before its first day."
    assert backwards["fields"] == [
        {"field": "date_to", "message": backwards["detail"], "type": "period_backwards"}
    ]
    # One day is a period: it ends on the day it starts.
    assert world.admin.get("/inventory/movement", date_from="2026-12-20", date_to="2026-12-20")["total"] >= 0


def test_no_detail_has_a_code_name_in_it(world: World) -> None:
    """`detail` may be shown away from its field, so it names the field as a person would, and never
    holds a code: no snake_case, no enum value, no permission code, no Python repr."""
    rep, admin = world.rep, world.admin
    pay = {"customer_id": world.customer["id"], "method": "cash"}
    entry = {"warehouse_id": world.store["id"], "product_id": world.product["id"]}
    cases = {
        "Amount: Must be more than 0.": rep.refused("POST", "/payments", {**pay, "amount": "0"}),
        "Customer: This is not a valid id.": admin.refused("GET", "/orders", customer_id="abc"),
        "Search: Use at most 100 characters.": admin.refused("GET", "/orders", q="x" * 101),
        "Method: Choose one of the options offered.": rep.refused(
            "POST", "/payments", {**pay, "amount": "1", "method": "cheq"}
        ),
        "Entry type: Choose one of the options offered.": admin.refused(
            "POST", "/inventory/entries", {**entry, "entry_type": "recipt", "quantity": "1"}
        ),
        "Quantity: Use at most 3 decimal places.": admin.refused(
            "POST", "/inventory/entries", {**entry, "entry_type": "receipt", "quantity": "0.0004"}
        ),
    }
    for detail, error in cases.items():
        assert error["detail"] == detail
        assert "_" not in error["detail"] and "<" not in error["detail"]
    # The field keeps its path, for a form to put the message beside it.
    assert cases["Amount: Must be more than 0."]["fields"][0]["field"] == "amount"

    # A permission the role lacks is named by the words on the role's page.
    refused = rep.refused("GET", "/users", status=403)
    assert refused["detail"] == "Your role does not allow this (See users and roles)."


def test_not_enough_stock_is_said_in_the_pack_stock_is_counted_in(world: World) -> None:
    body = {
        "from_warehouse_id": world.store["id"],
        "to_warehouse_id": world.van["id"],
        "lines": [{"product_id": world.product["id"], "product_unit_id": world.carton, "quantity": "9999"}],
    }
    refused = world.admin.refused("POST", "/inventory/transfers", body)
    assert refused["code"] == "insufficient_stock"
    assert refused["detail"] == (
        f"Not enough stock of {world.product['name']}: 120 packets on hand, 239,976 packets needed."
    )


def test_a_role_held_by_someone_says_so_before_it_says_it_is_above_the_persons_own(company: Company) -> None:
    """Both are true of a role above the person's own that someone holds. The one they can act on (give
    the holders another role) is the one they are told, by the list and by the refusal alike."""
    _, clerk = _clerks(company)
    company.add_user("Storekeeper", "keeper@acme.example.com")
    role = next(r for r in clerk.get("/roles") if r["name"] == "Storekeeper")
    assert role["cannot_remove"] == "1 person holds this role. Give them another role first."
    response = clerk.send("DELETE", f"/roles/{role['id']}")
    assert response.status_code == 409 and response.json()["detail"] == role["cannot_remove"]


def test_every_role_holds_what_its_permissions_need(company: Company) -> None:
    """A permission's `locked` is null exactly when the person holds it. That is all a save checks only
    because every stored role already holds what its permissions need: if one did not, saving a copy of
    one's own role could be refused for a permission marked free."""
    admin = company.sign_in()
    company.add_role("Lookers", ["customers.view"])
    company.add_role("Sellers", ["orders.create"])  # needs orders.view, customers.view and more
    for role in admin.get("/roles"):
        held = {Permission(p) for p in role["permissions"]}
        assert held == with_required(held), role["name"]
