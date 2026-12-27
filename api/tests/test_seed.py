"""The demo company must always be makeable, and must be able to catch up with the present.

`make seed` is the first thing someone trying the project runs. It goes through the same services the
API uses, so a change to an order, a payment or a stock rule can break it without touching it.
"""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from tandaza.core.db import get_sessionmaker
from tandaza.seed import seed_demo
from tandaza.seed_today import seed_today
from tests.conftest import API, PASSWORD


def _in_one_transaction[T](work: Callable[[Session], T]) -> T:
    """Run seeding code the way the command line does: one session, one transaction, the API's own role."""
    with get_sessionmaker()() as session, session.begin():
        return work(session)


def test_the_demo_is_made_and_then_kept_trading_without_doubling(
    client: TestClient, owner_engine: Engine
) -> None:
    now = datetime.now(UTC)
    # A demo made three days ago, so there are whole days to catch up on whatever the time is now.
    made = _in_one_transaction(lambda session: seed_demo(session, PASSWORD, now=now - timedelta(days=3)))
    assert made["orders"] == 104 and made["customers"] == 36

    added = _in_one_transaction(lambda session: seed_today(session, now=now))
    assert added is not None
    # Three whole days were missed, each with at least nine sales from each of two vans.
    assert added["days"] >= 3 and added["orders"] >= 3 * 2 * 9 and added["van loadings"] >= 3 * 2
    assert added["payments"] > 0

    # Running it again adds nothing: every document's id comes from the day's plan.
    again = _in_one_transaction(lambda session: seed_today(session, now=now))
    assert again == {"days": 0, "van loadings": 0, "orders": 0, "payments": 0}

    with owner_engine.begin() as connection:
        # Row-level security is forced for the owner too: with no company set, every table reads empty.
        company = connection.scalar(text("SELECT id FROM tenants WHERE slug = 'demo'"))
        connection.execute(text("SELECT set_config('app.tenant_id', :id, true)"), {"id": str(company)})
        orders = connection.scalar(text("SELECT count(*) FROM orders"))
        assert orders == made["orders"] + added["orders"]
        # No van or store was ever driven below nothing, at any point in its history.
        lowest = connection.scalar(
            text(
                "SELECT min(running) FROM (SELECT sum(quantity) OVER (PARTITION BY warehouse_id, product_id "
                "ORDER BY occurred_at, id) AS running FROM stock_entries) AS history"
            )
        )
        assert lowest is not None and lowest >= Decimal(0)
        # A day the first seed made was not traded a second time by the catch-up.
        per_day = connection.execute(
            text(
                "SELECT (ordered_at AT TIME ZONE 'Africa/Nairobi')::date AS day, count(*) FROM orders "
                "GROUP BY 1 ORDER BY 1"
            )
        ).all()
        first_seed_days = per_day[:13]
        assert all(count == 8 for _, count in first_seed_days), per_day

    # And the result is a company someone can sign in to and read the day's book of.
    signed_in = client.post(
        f"{API}/auth/login",
        json={"tenant": "demo", "email": "supervisor@demo.example.com", "password": PASSWORD},
    )
    assert signed_in.status_code == 200
    headers = {"Authorization": f"Bearer {signed_in.json()['access_token']}"}
    yesterday = (now - timedelta(days=1)).date().isoformat()
    home = client.get(f"{API}/overview", params={"day": yesterday}, headers=headers)
    assert home.status_code == 200
    day = home.json()["day"]
    # Each rep plans nine or more sales a day, but some end as drafts or cancelled and a few are more
    # than the van holds, so how many are confirmed depends on the date. That there are some does not.
    assert day["orders"] > 0 and Decimal(day["sold"]) > 0
    assert Decimal(day["sold"]) - Decimal(day["collected"]) == Decimal(day["out_on_credit"])


def test_there_is_nothing_to_keep_trading_without_a_demo() -> None:
    assert _in_one_transaction(lambda session: seed_today(session)) is None
