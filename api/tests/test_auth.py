"""Signing in, permissions, and strict request validation."""

from tests.conftest import API, PASSWORD, Company


def test_bad_credentials_all_look_the_same(company: Company) -> None:
    attempts = [
        {"tenant": company.slug, "email": company.admin_email, "password": "wrong password"},
        {"tenant": company.slug, "email": "nobody@acme.example.com", "password": PASSWORD},
        {"tenant": "no-such-company", "email": company.admin_email, "password": PASSWORD},
    ]
    bodies = []
    for attempt in attempts:
        response = company.client.post(f"{API}/auth/login", json=attempt)
        assert response.status_code == 401
        bodies.append(response.json())
    assert bodies[0] == bodies[1] == bodies[2]
    assert bodies[0]["code"] == "bad_credentials"


def test_routes_need_a_valid_token(company: Company) -> None:
    assert company.client.get(f"{API}/customers").status_code == 401
    forged = company.client.get(f"{API}/customers", headers={"Authorization": "Bearer not.a.token"})
    assert forged.status_code == 401
    assert company.client.get("/health").status_code == 200


def test_email_is_case_insensitive_at_sign_in(company: Company) -> None:
    company.sign_in(company.admin_email.upper()).get("/auth/me")


def test_me_and_navigation_follow_the_role(company: Company) -> None:
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@acme.example.com")

    me = rep.get("/auth/me")
    assert me["role"]["name"] == "Sales Rep"
    assert "orders.create" in me["role"]["permissions"]
    assert "users.manage" not in me["role"]["permissions"]
    assert "password_hash" not in me["user"]

    def sections(session: object) -> set[str]:
        return {section["key"] for section in session.get("/auth/navigation")}  # type: ignore[attr-defined]

    assert "settings" in sections(admin)
    assert "settings" not in sections(rep)
    assert "sales" in sections(rep)
    # The menu and the API agree: what the rep's menu hides, the API refuses.
    rep.get("/users", expect=403)
    rep.post("/customers", {"code": "C1", "name": "Shop"}, expect=403)
    assert rep.get("/customers")["total"] == 0


def test_a_deactivated_user_is_locked_out_at_once(company: Company) -> None:
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@acme.example.com")
    rep_id = rep.get("/auth/me")["user"]["id"]

    admin.patch(f"/users/{rep_id}", {"is_active": False})

    rep.get("/auth/me", expect=401)  # the token they already hold stops working
    response = company.client.post(
        f"{API}/auth/login",
        json={"tenant": company.slug, "email": "rep@acme.example.com", "password": PASSWORD},
    )
    assert response.status_code == 401


def test_an_admin_cannot_lock_themselves_out(company: Company) -> None:
    admin = company.sign_in()
    me = admin.get("/auth/me")
    rep_role = next(r["id"] for r in admin.get("/roles") if r["name"] == "Sales Rep")

    admin.patch(f"/users/{me['user']['id']}", {"is_active": False}, expect=403)
    admin.patch(f"/users/{me['user']['id']}", {"role_id": rep_role}, expect=403)
    admin.patch(f"/roles/{me['role']['id']}", {"permissions": []}, expect=422)


def test_custom_roles_take_effect(company: Company) -> None:
    admin = company.sign_in()
    role = admin.post(
        "/roles", {"name": "Customer clerk", "permissions": ["customers.view", "customers.manage"]}
    )
    admin.post(
        "/users",
        {
            "email": "clerk@acme.example.com",
            "full_name": "Clerk",
            "password": PASSWORD,
            "role_id": role["id"],
        },
    )
    clerk = company.sign_in("clerk@acme.example.com")
    clerk.post("/customers", {"code": "C1", "name": "Shop"})
    clerk.get("/orders", expect=403)

    admin.post("/roles", {"name": "Broken", "permissions": ["customers.everything"]}, expect=422)


def test_requests_are_validated_strictly(company: Company) -> None:
    admin = company.sign_in()

    # A misspelt field is refused by name instead of being silently dropped.
    response = admin.post("/customers", {"code": "C1", "name": "Shop", "credit_limt": "5000"}, expect=422)
    assert response["detail"][0]["loc"] == ["body", "credit_limt"]

    admin.post("/customers", {"code": "C1", "name": "Shop", "latitude": "-1.28"}, expect=422)  # no longitude
    admin.post(
        "/customers", {"code": "C1", "name": "Shop", "latitude": "95", "longitude": "36.8"}, expect=422
    )
    admin.post("/customers", {"code": "C1", "name": "Shop", "credit_limit": "-1"}, expect=422)
    admin.post("/customers", {"code": "C1", "name": "Shop", "channel": "corner_shop"}, expect=422)
    admin.post(
        "/users",
        {"email": "x@acme.example.com", "full_name": "X", "password": "short", "role_id": None},
        expect=422,
    )

    customer = admin.post(
        "/customers", {"code": "C1", "name": "  Shop  ", "latitude": "-1.2833", "longitude": "36.8167"}
    )
    assert customer["name"] == "Shop"
    assert customer["credit_limit"] == "0.00"
    assert admin.get("/customers", channel="general_trade")["total"] == 1
    assert admin.get("/customers", channel="wholesale")["total"] == 0
    admin.get("/customers", channel="corner_shop", expect=422)
    admin.get("/customers", limit=1000, expect=422)
