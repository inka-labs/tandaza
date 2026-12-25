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

import httpx2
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


def alembic_config() -> Config:
    return Config(str(API_DIR / "alembic.ini"))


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
    command.upgrade(alembic_config(), "head")


@pytest.fixture(autouse=True)
def _clean(owner_engine: Engine) -> None:
    """Every test starts with no tenants, and therefore no data."""
    with owner_engine.begin() as connection:
        connection.execute(text("TRUNCATE tenants CASCADE"))


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def quiet_client() -> Iterator[TestClient]:
    """A client that reports a crash in the API as a 500 response instead of raising it in the test.
    For tests whose point is "this input must be refused, not crash the server"."""
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@dataclass
class Session_:
    """A signed-in user: thin helpers that send the token and check the status code."""

    client: TestClient
    token: str
    quiet: TestClient

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"}

    def _check(self, response: httpx2.Response, expect: int) -> Any:
        assert response.status_code == expect, (
            f"{response.request.method} {response.request.url}: {response.status_code} {response.text}"
        )
        return response.json() if response.content else None

    def get(self, path: str, expect: int = 200, **params: Any) -> Any:
        return self._check(self.client.get(API + path, params=params, headers=self.headers), expect)

    def post(self, path: str, body: dict[str, Any] | None = None, expect: int = 201) -> Any:
        return self._check(self.client.post(API + path, json=body or {}, headers=self.headers), expect)

    def patch(self, path: str, body: dict[str, Any], expect: int = 200) -> Any:
        return self._check(self.client.patch(API + path, json=body, headers=self.headers), expect)

    def put(self, path: str, body: dict[str, Any], expect: int = 204) -> Any:
        return self._check(self.client.put(API + path, json=body, headers=self.headers), expect)

    def send(self, method: str, path: str, body: Any = None, **params: Any) -> httpx2.Response:
        """Send without asserting, on the client that turns a server crash into a 500 response."""
        return self.quiet.request(method, API + path, json=body, params=params, headers=self.headers)

    def refused(self, method: str, path: str, body: Any = None, *, status: int = 422, **params: Any) -> Any:
        """Assert the request is refused with `status` and the standard error body, and return the body."""
        response = self.send(method, path, body, **params)
        assert response.status_code == status, f"{method} {path}: {response.status_code} {response.text}"
        error = response.json()
        assert set(error) == {"code", "detail", "fields"}, error
        return error


@dataclass
class Company:
    id: UUID
    slug: str
    admin_email: str
    client: TestClient
    quiet: TestClient

    def sign_in(self, email: str | None = None, password: str = PASSWORD) -> Session_:
        response = self.client.post(
            f"{API}/auth/login",
            json={"tenant": self.slug, "email": email or self.admin_email, "password": password},
        )
        assert response.status_code == 200, response.text
        return Session_(self.client, response.json()["access_token"], self.quiet)

    def add_user(self, role: str, email: str, name: str = "Test User") -> Session_:
        """Create a user with one of the company's roles and sign in as them."""
        admin = self.sign_in()
        role_id = next(r["id"] for r in admin.get("/roles") if r["name"] == role)
        admin.post("/users", {"email": email, "full_name": name, "password": PASSWORD, "role_id": role_id})
        return self.sign_in(email)

    def add_role(self, name: str, permissions: list[str]) -> dict[str, Any]:
        role: dict[str, Any] = self.sign_in().post("/roles", {"name": name, "permissions": permissions})
        return role


@pytest.fixture
def make_company(client: TestClient, quiet_client: TestClient) -> Callable[[str], Company]:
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
        return Company(id=tenant_id, slug=slug, admin_email=email, client=client, quiet=quiet_client)

    return make


@pytest.fixture
def company(make_company: Callable[[str], Company]) -> Company:
    return make_company("acme")


# --- a small trading company, shared by the tests about selling and collecting -------------------------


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
    price_list: dict[str, Any]
    store: dict[str, Any]
    van: dict[str, Any]

    def on_hand(self, warehouse: dict[str, Any]) -> str:
        rows = self.admin.get("/inventory/balances", warehouse_id=warehouse["id"], include_zero=True)["items"]
        return str(rows[0]["quantity"]) if rows else "0.000"

    def balance(self) -> str:
        rows = self.admin.get("/balances", owing_only=False, customer_id=self.customer["id"])["items"]
        return str(rows[0]["balance"])

    def van_sale(self, lines: list[dict[str, str]], **extra: Any) -> dict[str, Any]:
        """The body of an order sold from the van and confirmed at once."""
        return {
            "customer_id": self.customer["id"],
            "warehouse_id": self.van["id"],
            "lines": lines,
            "confirm": True,
            **extra,
        }

    def packets(self, quantity: str = "1") -> list[dict[str, str]]:
        return [{"product_unit_id": self.packet, "quantity": quantity}]

    def cartons(self, quantity: str = "1") -> list[dict[str, str]]:
        return [{"product_unit_id": self.carton, "quantity": quantity}]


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
    return World(company, admin, rep, accountant, customer, product, packet, carton, price_list, store, van)
