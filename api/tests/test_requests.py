"""What the API does with requests that are wrong: it refuses them clearly, and never crashes.

Most of these began as findings of an independent review, each reproduced as a failing test first.
"""

from collections.abc import Callable

import pytest

from tests.conftest import Company, World


def test_every_error_has_one_shape(company: Company) -> None:
    admin = company.sign_in()

    # Validation: each wrong input is named, with a sentence a form can show beside it.
    error = admin.refused("POST", "/customers", {"code": "C1", "name": "", "credit_limt": "5000"})
    assert error["code"] == "invalid_request"
    assert {(f["field"], f["message"], f["type"]) for f in error["fields"]} == {
        ("name", "This cannot be empty.", "string_too_short"),
        ("credit_limt", "This field is not recognised.", "extra_forbidden"),
    }

    # A rule of the business: one sentence and a stable code.
    admin.post("/customers", {"code": "C1", "name": "Shop"})
    clash = admin.refused("POST", "/customers", {"code": "C1", "name": "Other"}, status=409)
    assert clash["code"] == "already_exists"
    assert clash["fields"] == [
        {"field": "code", "message": "Another customer already has this code.", "type": "already_exists"}
    ]

    # Not found, and a path that does not exist at all.
    missing = admin.refused("GET", "/customers/00000000-0000-0000-0000-000000000000", status=404)
    assert missing == {"code": "not_found", "detail": "Customer not found.", "fields": []}
    assert admin.refused("GET", "/no-such-thing", status=404)["code"] == "not_found"


def test_a_reference_to_nothing_names_its_field(company: Company) -> None:
    admin = company.sign_in()
    nowhere = "00000000-0000-0000-0000-000000000000"
    error = admin.refused("POST", "/customers", {"code": "C1", "name": "Shop", "route_id": nowhere})
    assert error["code"] == "unknown_reference"
    assert error["fields"] == [
        {"field": "route_id", "message": "That route does not exist.", "type": "unknown_reference"}
    ]


def test_money_and_quantities_are_text_never_json_numbers(company: Company) -> None:
    admin = company.sign_in()
    shop = {"code": "C1", "name": "Shop"}

    as_number = admin.refused("POST", "/customers", {**shop, "credit_limit": 5000})
    assert as_number["fields"][0] == {
        "field": "credit_limit",
        "message": 'Send this as text, for example "12.50".',
        "type": "decimal_text",
    }
    for bad in ("abc", "1e5", "12.505", "-1", "", " "):
        admin.refused("POST", "/customers", {**shop, "credit_limit": bad})

    created = admin.post(
        "/customers", {**shop, "credit_limit": "5000", "latitude": "-1.2833", "longitude": "36.8167"}
    )
    assert created["credit_limit"] == "5000.00"  # always two places on the way out
    assert (created["latitude"], created["longitude"]) == ("-1.283300", "36.816700")
    admin.refused("POST", "/customers", {"code": "C2", "name": "Far", "latitude": "95", "longitude": "36.8"})
    admin.refused("POST", "/customers", {"code": "C2", "name": "Half", "latitude": "-1.28"})
    admin.refused("POST", "/customers", {"code": "C2", "name": "Odd", "channel": "corner_shop"})


def test_null_for_a_required_field_is_refused_by_name(company: Company) -> None:
    admin = company.sign_in()
    customer = admin.post("/customers", {"code": "C1", "name": "Shop"})
    region = admin.post("/geography/regions", {"name": "Nairobi"})
    rep = company.add_user("Sales Rep", "rep@acme.example.com")
    rep_id = rep.get("/auth/me")["user"]["id"]

    cases = [
        (f"/customers/{customer['id']}", ["name", "code", "credit_limit", "is_active", "channel"]),
        (f"/geography/regions/{region['id']}", ["name", "is_active"]),
        (f"/users/{rep_id}", ["full_name", "is_active", "role_id", "password"]),
    ]
    for path, fields in cases:
        for field in fields:
            error = admin.refused("PATCH", path, {field: None})
            assert error["fields"][0]["field"] == field, error

    # Null is still how an optional field is cleared.
    assert admin.patch(f"/customers/{customer['id']}", {"phone": None, "route_id": None})["phone"] is None


def test_a_customer_keeps_both_coordinates_or_neither(company: Company) -> None:
    admin = company.sign_in()
    customer = admin.post("/customers", {"code": "C1", "name": "Shop", "latitude": "1.5", "longitude": "2.5"})
    path = f"/customers/{customer['id']}"

    half = admin.refused("PATCH", path, {"latitude": None})
    assert half["fields"][0]["field"] == "latitude"
    assert admin.get(path)["longitude"] == "2.500000"  # nothing was half-saved

    assert admin.patch(path, {"latitude": "1.75"})["latitude"] == "1.750000"  # one may move alone
    cleared = admin.patch(path, {"latitude": None, "longitude": None})
    assert (cleared["latitude"], cleared["longitude"]) == (None, None)
    admin.refused("PATCH", path, {"longitude": "36.8"})


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/geography/regions", {"name": "a\u0000b"}),
        ("POST", "/customers", {"code": "C9", "name": "Shop", "contact_name": "x\u0000"}),
    ],
)
def test_text_the_database_cannot_hold_is_refused_not_crashed_on(
    company: Company, method: str, path: str, body: dict[str, str]
) -> None:
    error = company.sign_in().refused(method, path, body)
    assert error["code"] == "invalid_value"


def test_absurd_parameters_are_refused_not_crashed_on(world: World) -> None:
    admin = world.admin
    admin.refused("GET", "/geography/regions", offset=99999999999999999999)
    admin.refused("GET", "/geography/regions", limit=1000)
    admin.refused("GET", "/geography/regions", q="a\u0000")
    for path in ("/orders", "/payments", "/inventory/entries"):
        admin.refused("GET", path, date_to="9999-12-31")
        admin.refused("GET", path, date_from="0001-01-01")
        admin.refused("GET", path, date_from="yesterday")
    admin.refused("GET", "/inventory/movement", date_from="2020-01-01", date_to="9999-12-31")
    admin.refused("GET", "/customers/not-a-uuid", status=404)
    admin.refused("GET", "/overview", day="9999-12-31")


def test_a_misspelt_filter_is_refused_not_ignored(company: Company) -> None:
    admin = company.sign_in()
    admin.post("/geography/regions", {"name": "Nairobi"})
    error = admin.refused("GET", "/geography/regions", is_actve="false")
    assert error["code"] == "unknown_parameter" and error["fields"][0]["field"] == "is_actve"
    assert admin.get("/geography/regions", is_active="false")["total"] == 0
    assert admin.get("/geography/regions", is_active="true", q="nai", limit=5, offset=0)["total"] == 1


def test_search_matches_what_was_typed_literally(company: Company) -> None:
    admin = company.sign_in()
    for name in ("R1", "a\\b", "100% Tea", "under_score", "underXscore"):
        admin.post("/geography/regions", {"name": name})

    def found(q: str) -> list[str]:
        return sorted(r["name"] for r in admin.get("/geography/regions", q=q)["items"])

    assert found("R\\1") == []  # a backslash is not an escape
    assert found("a\\b") == ["a\\b"]
    assert found("100%") == ["100% Tea"]  # a percent sign is not a wildcard
    assert found("r_s") == ["under_score"]  # nor is an underscore
    assert found("UNDER") == ["underXscore", "under_score"]  # case is ignored


def test_lists_show_names_beside_ids(world: World) -> None:
    admin = world.admin
    region = admin.post("/geography/regions", {"name": "Nairobi"})
    territory = admin.post("/geography/territories", {"region_id": region["id"], "name": "Westlands"})
    rep_id = world.rep.get("/auth/me")["user"]["id"]
    route = admin.post(
        "/geography/routes",
        {"territory_id": territory["id"], "name": "Parklands", "assigned_user_id": rep_id},
    )
    category = admin.post("/customer-categories", {"name": "Kiosk"})
    admin.patch(
        f"/customers/{world.customer['id']}",
        {"route_id": route["id"], "category_id": category["id"], "price_list_id": world.price_list["id"]},
    )

    listed_route = admin.get("/geography/routes")["items"][0]
    assert listed_route["territory"] == {
        "id": territory["id"],
        "name": "Westlands",
        "region": {"id": region["id"], "name": "Nairobi"},
    }
    assert listed_route["assigned_user"] == {"id": rep_id, "full_name": "Wanjiru Rep", "is_active": True}

    customer = admin.get("/customers")["items"][0]
    assert customer["route"] == {"id": route["id"], "name": "Parklands"}
    assert customer["category"] == {"id": category["id"], "name": "Kiosk"}
    assert customer["price_list"] == {"id": world.price_list["id"], "name": "Standard", "currency": "KES"}

    order = world.rep.post("/orders", world.van_sale(world.packets()))
    assert order["customer"] == {
        "id": world.customer["id"],
        "code": "C001",
        "name": "Baraka Mini Mart",
        "channel": "general_trade",
    }
    assert order["warehouse"]["name"] == "Van KDA 001A" and order["rep"]["full_name"] == "Wanjiru Rep"
    assert admin.get("/orders")["items"][0]["customer"]["name"] == "Baraka Mini Mart"

    entry = admin.get("/inventory/entries", entry_type="sale")["items"][0]
    assert entry["product"] == {
        "id": world.product["id"],
        "sku": "TEA-250",
        "name": "Highland Black Tea 250g",
    }
    assert entry["created_by"]["full_name"] == "Wanjiru Rep"
    assert admin.get("/users", q="wanjiru")["items"][0]["role"]["name"] == "Sales Rep"
    assert (
        admin.get("/inventory/warehouses", kind="van")["items"][0]["assigned_user"]["full_name"]
        == "Wanjiru Rep"
    )


def test_the_published_contract_declares_the_error_bodies(company: Company) -> None:
    spec = company.client.get("/openapi.json").json()
    create_order = spec["paths"]["/api/v1/orders"]["post"]["responses"]
    assert {"200", "201", "401", "403", "404", "409", "422"} <= set(create_order)
    assert create_order["422"]["content"]["application/json"]["schema"]["$ref"].endswith("/ErrorResponse")
    assert "HTTPValidationError" not in spec["components"]["schemas"]
    amount = spec["components"]["schemas"]["PaymentCreate"]["properties"]["amount"]
    assert amount["type"] == "string" and amount["pattern"].startswith("^")


def test_what_is_by_design_stays_refused(make_company: Callable[[str], Company]) -> None:
    """Things the review asked about that are deliberate. Written down so a change is a decision."""
    admin = make_company("acme").sign_in()
    store = admin.post("/inventory/warehouses", {"code": "MAIN", "name": "Main store"})
    # A warehouse cannot become a van later: its kind decides who it belongs to and how it is used.
    assert admin.refused("PATCH", f"/inventory/warehouses/{store['id']}", {"kind": "van"})["fields"][0][
        "field"
    ] == ("kind")
