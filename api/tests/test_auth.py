"""Signing in and staying signed in, and who may do what to users and roles."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tandaza.core.permissions import DESCRIPTIONS, Permission
from tandaza.main import app
from tandaza.modules.org.router import REFRESH_COOKIE
from tests.conftest import API, PASSWORD, Company, Session_

LOGIN = f"{API}/auth/login"
REFRESH = f"{API}/auth/refresh"
LOGOUT = f"{API}/auth/logout"


def credentials(company: Company, **extra: str) -> dict[str, str]:
    return {"tenant": company.slug, "email": company.admin_email, "password": PASSWORD, **extra}


def me(client: TestClient, token: str) -> int:
    return client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code


# --- signing in ---------------------------------------------------------------------------------------


def test_bad_credentials_all_look_the_same(company: Company) -> None:
    attempts = [
        {"tenant": company.slug, "email": company.admin_email, "password": "wrong password"},
        {"tenant": company.slug, "email": "nobody@acme.example.com", "password": PASSWORD},
        {"tenant": "no-such-company", "email": company.admin_email, "password": PASSWORD},
    ]
    bodies = []
    for attempt in attempts:
        response = company.client.post(LOGIN, json=attempt)
        assert response.status_code == 401
        bodies.append(response.json())
    assert bodies[0] == bodies[1] == bodies[2]
    assert bodies[0] == {
        "code": "bad_credentials",
        "detail": "Wrong company, email or password.",
        "fields": [],
    }


def test_routes_need_a_valid_token(company: Company) -> None:
    assert company.client.get(f"{API}/customers").status_code == 401
    forged = company.client.get(f"{API}/customers", headers={"Authorization": "Bearer not.a.token"})
    assert forged.status_code == 401
    assert forged.json()["code"] == "unauthorized"
    assert company.client.get("/health").status_code == 200


def test_email_is_case_insensitive_at_sign_in(company: Company) -> None:
    company.sign_in(company.admin_email.upper()).get("/auth/me")


def test_me_says_who_and_where(company: Company) -> None:
    profile = company.sign_in().get("/auth/me")
    assert profile["tenant"] == {
        "id": str(company.id),
        "slug": "acme",
        "name": "Acme Ltd",
        "timezone": "Africa/Nairobi",
        "currency": "KES",
    }
    assert profile["user"]["role"] == {"id": profile["role"]["id"], "name": "Administrator"}
    assert "password_hash" not in profile["user"]
    assert set(profile["role"]["permissions"]) == {p.value for p in Permission}


def test_a_deactivated_user_is_locked_out_at_once(company: Company) -> None:
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@acme.example.com")
    rep_id = rep.get("/auth/me")["user"]["id"]

    admin.patch(f"/users/{rep_id}", {"is_active": False})

    rep.get("/auth/me", expect=401)  # the token they already hold stops working
    response = company.client.post(
        LOGIN, json={"tenant": company.slug, "email": "rep@acme.example.com", "password": PASSWORD}
    )
    assert response.status_code == 401


# --- staying signed in --------------------------------------------------------------------------------


def test_a_browser_keeps_its_refresh_token_in_a_cookie_scripts_cannot_read(company: Company) -> None:
    with TestClient(app) as browser:
        response = browser.post(LOGIN, json=credentials(company))

        assert response.status_code == 200
        body = response.json()
        assert body["refresh_token"] is None  # never in the body for a browser
        assert 0 < body["expires_in"] <= 15 * 60
        cookie = response.headers["set-cookie"]
        assert cookie.startswith(f"{REFRESH_COOKIE}=")
        assert "HttpOnly" in cookie and "SameSite=strict" in cookie and "Path=/api/v1/auth" in cookie

        refreshed = browser.post(REFRESH)  # the cookie travels by itself
        assert refreshed.status_code == 200
        assert me(browser, refreshed.json()["access_token"]) == 200
        assert refreshed.headers["set-cookie"].split(";")[0] != cookie.split(";")[0]  # replaced


def test_a_refresh_token_works_once_and_a_replay_ends_the_sign_in(
    company: Company, owner_engine: Engine
) -> None:
    with TestClient(app) as phone:
        first = phone.post(LOGIN, json=credentials(company, keep="body")).json()["refresh_token"]
        assert "set-cookie" not in phone.post(LOGIN, json=credentials(company, keep="body")).headers

        second = phone.post(REFRESH, json={"refresh_token": first}).json()["refresh_token"]
        assert second and second != first

        # Inside the grace window a repeat of the spent token is answered: a phone whose first answer
        # was lost on a bad network retries with it.
        retried = phone.post(REFRESH, json={"refresh_token": first})
        assert retried.status_code == 200

        # After the window the same token turning up again means someone else has a copy.
        with owner_engine.begin() as connection:
            connection.execute(text("ALTER TABLE auth_sessions NO FORCE ROW LEVEL SECURITY"))
            connection.execute(
                text("UPDATE auth_sessions SET used_at = :then WHERE used_at IS NOT NULL"),
                {"then": datetime.now(UTC) - timedelta(minutes=5)},
            )
            connection.execute(text("ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY"))
        replayed = phone.post(REFRESH, json={"refresh_token": first})
        assert replayed.status_code == 401
        assert replayed.json() == {"code": "session_expired", "detail": "Please sign in again.", "fields": []}

        # ...and the whole sign-in is over, including the tokens that came after it.
        assert phone.post(REFRESH, json={"refresh_token": second}).status_code == 401
        assert phone.post(REFRESH, json={"refresh_token": retried.json()["refresh_token"]}).status_code == 401


@pytest.mark.parametrize("token", ["", "nonsense", "a.b.c", "0" * 32 + "." + "0" * 32 + ".guess"])
def test_a_made_up_refresh_token_is_refused(company: Company, token: str) -> None:
    with TestClient(app) as phone:
        assert phone.post(REFRESH, json={"refresh_token": token}).status_code == 401


def test_a_refresh_token_from_one_company_is_useless_in_another(
    make_company: Callable[[str], Company],
) -> None:
    alpha, bravo = make_company("alpha"), make_company("bravo")
    with TestClient(app) as phone:
        token = phone.post(LOGIN, json=credentials(alpha, keep="body")).json()["refresh_token"]
        tenant_part, row_part, secret = token.split(".")
        forged = f"{bravo.id.hex}.{row_part}.{secret}"  # same secret, pointed at the other company
        assert tenant_part == alpha.id.hex
        assert phone.post(REFRESH, json={"refresh_token": forged}).status_code == 401
        assert phone.post(REFRESH, json={"refresh_token": token}).status_code == 200


def test_signing_out_ends_the_sign_in(company: Company) -> None:
    with TestClient(app) as browser:
        browser.post(LOGIN, json=credentials(company))
        assert browser.post(LOGOUT).status_code == 204
        assert browser.post(REFRESH).status_code == 401
        assert browser.post(LOGOUT).status_code == 204  # signing out twice is not an error

    with TestClient(app) as phone:
        token = phone.post(LOGIN, json=credentials(company, keep="body")).json()["refresh_token"]
        assert phone.post(LOGOUT, json={"refresh_token": token}).status_code == 204
        assert phone.post(REFRESH, json={"refresh_token": token}).status_code == 401


def test_changing_a_password_ends_every_sign_in_and_every_token(company: Company) -> None:
    admin = company.sign_in()
    company.add_user("Sales Rep", "rep@acme.example.com")
    rep_login = {"tenant": company.slug, "email": "rep@acme.example.com", "password": PASSWORD}

    with TestClient(app) as phone:
        tokens = phone.post(LOGIN, json={**rep_login, "keep": "body"}).json()
        assert me(phone, tokens["access_token"]) == 200

        # The rep changes their own password: the old one must be given, and be right.
        headers = {"Authorization": f"Bearer {tokens['access_token']}"}
        wrong = phone.post(
            f"{API}/auth/change-password",
            json={"current_password": "not my password", "new_password": "a brand new passphrase"},
            headers=headers,
        )
        assert wrong.status_code == 422
        assert wrong.json()["fields"][0]["field"] == "current_password"
        changed = phone.post(
            f"{API}/auth/change-password",
            json={"current_password": PASSWORD, "new_password": "a brand new passphrase"},
            headers=headers,
        )
        assert changed.status_code == 204

        assert me(phone, tokens["access_token"]) == 401  # at once, not when it would have expired
        assert phone.post(REFRESH, json={"refresh_token": tokens["refresh_token"]}).status_code == 401
        assert phone.post(LOGIN, json=rep_login).status_code == 401
        new_tokens = phone.post(
            LOGIN, json={**rep_login, "password": "a brand new passphrase", "keep": "body"}
        )
        assert new_tokens.status_code == 200

        # An administrator resetting it has the same effect.
        rep_id = admin.get("/users", q="rep@acme")["items"][0]["id"]
        admin.patch(f"/users/{rep_id}", {"password": "reset by the administrator"})
        assert me(phone, new_tokens.json()["access_token"]) == 401
        assert (
            phone.post(REFRESH, json={"refresh_token": new_tokens.json()["refresh_token"]}).status_code == 401
        )


def test_a_deactivated_user_cannot_refresh(company: Company) -> None:
    admin = company.sign_in()
    company.add_user("Sales Rep", "rep@acme.example.com")
    with TestClient(app) as phone:
        login = {
            "tenant": company.slug,
            "email": "rep@acme.example.com",
            "password": PASSWORD,
            "keep": "body",
        }
        token = phone.post(LOGIN, json=login).json()["refresh_token"]
        rep_id = admin.get("/users", q="rep@acme")["items"][0]["id"]
        admin.patch(f"/users/{rep_id}", {"is_active": False})
        assert phone.post(REFRESH, json={"refresh_token": token}).status_code == 401


# --- the menu and the API agree ------------------------------------------------------------------------


def test_navigation_follows_the_role(company: Company) -> None:
    admin = company.sign_in()
    rep = company.add_user("Sales Rep", "rep@acme.example.com")
    keeper = company.add_user("Storekeeper", "stores@acme.example.com")

    def sections(session: Session_) -> list[str]:
        return [section["key"] for section in session.get("/auth/navigation")]

    assert sections(admin) == [
        "today",
        "sales",
        "collections",
        "inventory",
        "catalog",
        "territories",
        "settings",
    ]
    assert sections(rep) == ["today", "sales", "collections", "inventory", "catalog", "territories"]
    assert sections(keeper) == ["today", "inventory", "catalog"]
    # What the rep's menu hides, the API refuses.
    assert rep.refused("GET", "/users", status=403)["code"] == "forbidden"
    rep.refused("POST", "/customers", {"code": "C1", "name": "Shop"}, status=403)
    assert rep.get("/customers")["total"] == 0


# --- nobody can hand out, or take over, more than they hold ---------------------------------------------


def administrator_role(company: Company) -> str:
    return str(next(r["id"] for r in company.sign_in().get("/roles") if r["name"] == "Administrator"))


def test_managing_users_is_not_a_way_to_become_an_administrator(company: Company) -> None:
    admin = company.sign_in()
    admin_id = admin.get("/auth/me")["user"]["id"]
    company.add_role("User clerk", ["users.manage"])
    clerk = company.add_user("User clerk", "clerk@acme.example.com")
    rep_role = next(r["id"] for r in admin.get("/roles") if r["name"] == "Sales Rep")
    new_user = {"email": "new@acme.example.com", "full_name": "New", "password": PASSWORD}

    # Cannot create an administrator, or anyone whose role allows more than the clerk's own.
    refused = clerk.refused(
        "POST", "/users", {**new_user, "role_id": administrator_role(company)}, status=403
    )
    assert refused["code"] == "role_above_own" and refused["fields"][0]["field"] == "role_id"
    clerk.refused("POST", "/users", {**new_user, "role_id": rep_role}, status=403)

    # Cannot take over the administrator: reset the password, switch them off, or demote them.
    for change in ({"password": "another long passphrase"}, {"is_active": False}, {"full_name": "Owned"}):
        assert clerk.refused("PATCH", f"/users/{admin_id}", change, status=403)["code"] == "user_above_own"

    # Can do the job the permission is for: add and change people at or below their own level.
    clerk_role = next(r["id"] for r in admin.get("/roles") if r["name"] == "User clerk")
    created = clerk.post("/users", {**new_user, "role_id": clerk_role})
    assert clerk.patch(f"/users/{created['id']}", {"full_name": "Renamed"})["full_name"] == "Renamed"
    clerk.refused("PATCH", f"/users/{created['id']}", {"role_id": administrator_role(company)}, status=403)
    assert admin.get("/auth/me")["user"]["is_active"] is True


def test_nobody_can_lock_themselves_out(company: Company) -> None:
    admin = company.sign_in()
    profile = admin.get("/auth/me")
    rep_role = next(r["id"] for r in admin.get("/roles") if r["name"] == "Sales Rep")

    assert admin.refused("PATCH", f"/users/{profile['user']['id']}", {"is_active": False}, status=403)[
        "code"
    ] == ("own_account")
    admin.refused("PATCH", f"/users/{profile['user']['id']}", {"role_id": rep_role}, status=403)
    assert (
        admin.refused("PATCH", f"/roles/{profile['role']['id']}", {"permissions": []})["code"] == "fixed_role"
    )


def test_roles_cannot_grant_what_their_author_lacks(company: Company) -> None:
    admin = company.sign_in()
    company.add_role("Role editor", ["roles.manage", "customers.view"])
    editor = company.add_user("Role editor", "editor@acme.example.com")
    own_role = editor.get("/auth/me")["role"]["id"]
    rep_role = next(r["id"] for r in admin.get("/roles") if r["name"] == "Sales Rep")

    refused = editor.refused("POST", "/roles", {"name": "Power", "permissions": ["users.manage"]}, status=403)
    assert refused["code"] == "permission_above_own"
    assert editor.refused("PATCH", f"/roles/{own_role}", {"permissions": ["customers.view"]}, status=403)[
        "code"
    ] == ("own_role")
    editor.refused("PATCH", f"/roles/{rep_role}", {"name": "Reps"}, status=403)  # allows more than theirs

    ok = editor.post("/roles", {"name": "Lookers", "permissions": ["customers.view"]})
    assert ok["permissions"] == ["customers.view"]


def test_a_role_gets_what_its_permissions_need(company: Company) -> None:
    admin = company.sign_in()
    # "Confirm payments" is useless without seeing them, so saving the role adds what it needs.
    role = admin.post("/roles", {"name": "Checker", "permissions": ["payments.confirm"]})
    assert role["permissions"] == ["payments.confirm", "payments.view", "payments.view_all"]

    admin.refused("POST", "/roles", {"name": "Broken", "permissions": ["customers.everything"]})
    admin.refused("POST", "/roles", {"name": "x" * 101, "permissions": []})  # longer than the column


def test_custom_roles_take_effect(company: Company) -> None:
    company.add_role("Customer clerk", ["customers.manage"])
    clerk = company.add_user("Customer clerk", "clerk@acme.example.com")
    clerk.post("/customers", {"code": "C1", "name": "Shop"})
    clerk.refused("GET", "/orders", status=403)


def test_every_permission_is_described_for_the_role_editor(company: Company) -> None:
    listed = company.sign_in().get("/roles/permissions")
    assert {p["code"] for p in listed} == {p.value for p in Permission} == {p.value for p in DESCRIPTIONS}
    confirm = next(p for p in listed if p["code"] == "payments.confirm")
    assert confirm["group"] == "Collections" and confirm["requires"] == ["payments.view_all"]
    assert all(p["label"] and p["description"].endswith(".") for p in listed)
