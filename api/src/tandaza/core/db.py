"""Database engine, sessions and the tenant context.

Tenancy model: one database, a `tenant_id` column on every tenant-owned table, and a Postgres
row-level security policy on each that compares `tenant_id` with the `app.tenant_id` setting. The API
sets that setting once per request, inside the request's transaction (`set_tenant`). With no tenant
set, tenant tables return no rows and refuse inserts, so a forgotten filter cannot leak data.
"""

from collections.abc import Iterator
from functools import lru_cache
from uuid import UUID

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from tandaza.core.config import get_settings

# The expression used by both the column default and the security policy. NULLIF covers a pooled
# connection where the setting was used before: Postgres then reports '' instead of "not set".
CURRENT_TENANT_SQL = "NULLIF(current_setting('app.tenant_id', true), '')::uuid"


@lru_cache
def get_engine() -> Engine:
    return create_engine(get_settings().app_database_url, pool_pre_ping=True)


@lru_cache
def get_sessionmaker() -> sessionmaker[Session]:
    return sessionmaker(get_engine(), expire_on_commit=False)


def set_tenant(session: Session, tenant_id: UUID) -> None:
    """Scope the session's current transaction to one tenant. Resets itself when the transaction ends."""
    session.execute(
        text("SELECT set_config('app.tenant_id', :tenant_id, true)"), {"tenant_id": str(tenant_id)}
    )


def get_session() -> Iterator[Session]:
    """One transaction per request: committed if the handler returns, rolled back if it raises.

    Services call `session.flush()` and never commit, so a request's writes land together or not at all
    and the tenant setting stays in force for the whole request.
    """
    with get_sessionmaker()() as session, session.begin():
        yield session


def lock_on(session: Session, name: str) -> None:
    """Hold a named lock until the transaction ends. Requests that take the same name run one at a time.

    Used where a retried upload carries a client-made id: without it, two copies arriving together
    both find nothing stored yet and one of them fails instead of being told "already done".
    """
    session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:name, 0))"), {"name": name})
