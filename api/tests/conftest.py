"""Test setup. Tests run against the real `tandaza_test` Postgres database, through the real
migrations and as the API's own database role, because tenant isolation lives in the database."""

import os
import re

# Must be set before anything imports the settings. TANDAZA_TEST_DB picks one of the spare test
# databases (tandaza_test_1..4, made by db/init), so several test runs can go at once without
# emptying each other's tables.
os.environ["TANDAZA_DB_NAME"] = os.environ.get("TANDAZA_TEST_DB", "tandaza_test")
os.environ["TANDAZA_ENVIRONMENT"] = "test"

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text

from tandaza.core.config import get_settings
from tandaza.core.db import get_sessionmaker
from tandaza.main import app
from tandaza.modules.org.service import create_tenant

API_DIR = Path(__file__).resolve().parents[1]
PASSWORD = "correct horse battery"
API = "/api/v1"


@pytest.fixture(scope="session")
def owner_engine() -> Iterator[Engine]:
    settings = get_settings()
    is_test_database = re.fullmatch(r"tandaza_test(_\d+)?", settings.db_name) is not None
    assert is_test_database, "refusing to run tests against a non-test database"
    engine = create_engine(settings.owner_database_url)
    yield engine
    engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def _schema(owner_engine: Engine) -> None:
    """Rebuild the test database from the migrations, so the migrations are what gets tested."""
    with owner_engine.begin() as connection:
        tables = connection.scalars(
            text(
                "SELECT tablename FROM pg_tables "
                "WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys'"
            )
        ).all()
        for table in tables:
            connection.execute(text(f'DROP TABLE IF EXISTS "{table}" CASCADE'))
    command.upgrade(Config(str(API_DIR / "alembic.ini")), "head")


@pytest.fixture(autouse=True)
def _clean(owner_engine: Engine) -> None:
    """Every test starts with no tenants, and therefore no data."""
    with owner_engine.begin() as connection:
        connection.execute(text("TRUNCATE tenants CASCADE"))


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@dataclass
class Session_:
    """A signed-in user: thin helpers that send the token and check the status code."""

    client: TestClient
    token: str

    @property
    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    def _check(self, response: Any, expect: int) -> Any:
        assert response.status_code == expect, (
            f"{response.request.method} {response.request.url}: {response.text}"
        )
        return response.json() if response.content else None

    def get(self, path: str, expect: int = 200, **params: Any) -> Any:
        return self._check(self.client.get(API + path, params=params, headers=self._headers), expect)

    def post(self, path: str, body: dict[str, Any] | None = None, expect: int = 201) -> Any:
        return self._check(self.client.post(API + path, json=body or {}, headers=self._headers), expect)

    def patch(self, path: str, body: dict[str, Any], expect: int = 200) -> Any:
        return self._check(self.client.patch(API + path, json=body, headers=self._headers), expect)

    def put(self, path: str, body: dict[str, Any], expect: int = 204) -> Any:
        return self._check(self.client.put(API + path, json=body, headers=self._headers), expect)


@dataclass
class Company:
    id: UUID
    slug: str
    admin_email: str
    client: TestClient

    def sign_in(self, email: str | None = None, password: str = PASSWORD) -> Session_:
        response = self.client.post(
            f"{API}/auth/login",
            json={"tenant": self.slug, "email": email or self.admin_email, "password": password},
        )
        assert response.status_code == 200, response.text
        return Session_(self.client, response.json()["access_token"])

    def add_user(self, role: str, email: str, name: str = "Test User") -> Session_:
        """Create a user with one of the default roles and sign in as them."""
        admin = self.sign_in()
        role_id = next(r["id"] for r in admin.get("/roles") if r["name"] == role)
        admin.post("/users", {"email": email, "full_name": name, "password": PASSWORD, "role_id": role_id})
        return self.sign_in(email)


@pytest.fixture
def make_company(client: TestClient) -> Callable[[str], Company]:
    def make(slug: str) -> Company:
        email = f"admin@{slug}.example.com"
        with get_sessionmaker()() as session, session.begin():
            tenant, _ = create_tenant(
                session,
                slug=slug,
                name=f"{slug.title()} Ltd",
                admin_email=email,
                admin_name="Admin",
                admin_password=PASSWORD,
            )
            tenant_id = tenant.id
        return Company(id=tenant_id, slug=slug, admin_email=email, client=client)

    return make


@pytest.fixture
def company(make_company: Callable[[str], Company]) -> Company:
    return make_company("acme")
