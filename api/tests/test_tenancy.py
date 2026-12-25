"""One company must never see or touch another's data, and the database is what guarantees it."""

from collections.abc import Callable

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from tandaza.core.db import get_sessionmaker, set_tenant
from tandaza.core.models import tenant_table_names
from tandaza.core.rls import POLICY_NAME
from tests.conftest import API, PASSWORD, Company


def test_every_tenant_table_has_forced_row_level_security(owner_engine: Engine) -> None:
    """Fails when a migration adds a table with `tenant_id` and forgets the isolation policy."""
    with owner_engine.connect() as connection:
        secured = set(
            connection.scalars(
                text(
                    "SELECT c.relname FROM pg_class c JOIN pg_policies p ON p.tablename = c.relname "
                    "WHERE c.relnamespace = 'public'::regnamespace AND c.relrowsecurity "
                    "AND c.relforcerowsecurity AND p.policyname = :policy"
                ),
                {"policy": POLICY_NAME},
            )
        )
    expected = set(tenant_table_names())
    assert len(expected) >= 21 and "auth_sessions" in expected
    assert expected - secured == set(), "tenant tables without forced row-level security"


def test_without_a_tenant_nothing_is_visible_or_writable(company: Company) -> None:
    company.sign_in().post("/geography/regions", {"name": "Nairobi"})

    with get_sessionmaker()() as session, session.begin():
        assert session.scalar(text("SELECT count(*) FROM regions")) == 0
    with get_sessionmaker()() as session, pytest.raises(DBAPIError), session.begin():
        session.execute(
            text("INSERT INTO regions (id, name, is_active) VALUES (gen_random_uuid(), 'X', true)")
        )


def test_a_row_cannot_be_written_for_another_tenant(make_company: Callable[[str], Company]) -> None:
    a, b = make_company("alpha"), make_company("bravo")
    with get_sessionmaker()() as session, pytest.raises(DBAPIError), session.begin():
        set_tenant(session, a.id)
        session.execute(
            text(
                "INSERT INTO regions (id, tenant_id, name, is_active) "
                "VALUES (gen_random_uuid(), :t, 'X', true)"
            ),
            {"t": str(b.id)},
        )


def test_companies_cannot_see_or_reference_each_others_records(
    make_company: Callable[[str], Company],
) -> None:
    a, b = make_company("alpha").sign_in(), make_company("bravo").sign_in()

    region = a.post("/geography/regions", {"name": "Nairobi"})
    territory = a.post("/geography/territories", {"region_id": region["id"], "name": "Westlands"})
    route = a.post("/geography/routes", {"territory_id": territory["id"], "name": "Parklands"})
    customer = a.post("/customers", {"code": "C001", "name": "Baraka Mini Mart", "route_id": route["id"]})

    assert a.get("/customers")["total"] == 1
    assert b.get("/customers")["total"] == 0
    b.get(f"/customers/{customer['id']}", expect=404)
    b.patch(f"/customers/{customer['id']}", {"name": "Taken over"}, expect=404)
    assert a.get(f"/customers/{customer['id']}")["name"] == "Baraka Mini Mart"

    # A foreign key alone would accept another company's id; the API must refuse it.
    refused = b.post("/customers", {"code": "C001", "name": "Own shop", "route_id": route["id"]}, expect=422)
    assert refused["code"] == "unknown_reference"

    # The same code is free to use in each company.
    b.post("/customers", {"code": "C001", "name": "Own shop"})
    a.post("/customers", {"code": "C001", "name": "Duplicate"}, expect=409)


def test_the_same_email_in_two_companies_signs_in_to_the_right_one(
    make_company: Callable[[str], Company],
) -> None:
    a, b = make_company("alpha"), make_company("bravo")
    a.add_user("Sales Rep", "rep@shared.example.com", name="Alpha Rep")
    b.add_user("Sales Rep", "rep@shared.example.com", name="Bravo Rep")

    assert a.sign_in("rep@shared.example.com").get("/auth/me")["user"]["full_name"] == "Alpha Rep"
    me = b.sign_in("rep@shared.example.com").get("/auth/me")
    assert me["user"]["full_name"] == "Bravo Rep"
    assert me["tenant"]["slug"] == "bravo"

    # A token for one company is useless with another company's slug swapped in at login.
    wrong = a.client.post(
        f"{API}/auth/login", json={"tenant": "bravo", "email": a.admin_email, "password": PASSWORD}
    )
    assert wrong.status_code == 401


def test_ledgers_cannot_be_rewritten_by_the_api_role(company: Company) -> None:
    for statement in (
        "UPDATE stock_entries SET quantity = 1",
        "DELETE FROM stock_entries",
        "UPDATE account_entries SET amount = 1",
        "DELETE FROM account_entries",
        "TRUNCATE orders",
        # Companies are created and read, never changed or removed, by the API's role.
        "UPDATE tenants SET name = 'Taken over'",
        "DELETE FROM tenants",
        "SELECT * FROM alembic_version",
    ):
        with (
            get_sessionmaker()() as session,
            pytest.raises(DBAPIError, match="permission denied"),
            session.begin(),
        ):
            set_tenant(session, company.id)
            session.execute(text(statement))
