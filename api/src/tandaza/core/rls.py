"""SQL for tenant isolation and ledger protection, used by migrations.

Row-level security is switched on and FORCED, so the policy applies to the table's owner too. A data
migration that must touch tenant rows therefore has to set `app.tenant_id` for each tenant it works on.
"""

from tandaza.core.config import APP_ROLE
from tandaza.core.db import CURRENT_TENANT_SQL

POLICY_NAME = "tenant_isolation"


def enable_tenant_isolation_sql(table: str) -> list[str]:
    """Statements that hide other tenants' rows in `table` and refuse writes for another tenant."""
    return [
        f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY',
        f'ALTER TABLE "{table}" FORCE ROW LEVEL SECURITY',
        # USING filters what can be read, updated or deleted; with no separate WITH CHECK it also
        # decides what may be inserted, so a row can only be written for the current tenant.
        f'CREATE POLICY {POLICY_NAME} ON "{table}" USING (tenant_id = {CURRENT_TENANT_SQL})',
    ]


def grant_app_role_sql() -> list[str]:
    """Statements that let the API's role read and write rows, now and for tables created later."""
    rights = "SELECT, INSERT, UPDATE, DELETE"
    return [
        f"GRANT USAGE ON SCHEMA public TO {APP_ROLE}",
        f"GRANT {rights} ON ALL TABLES IN SCHEMA public TO {APP_ROLE}",
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT {rights} ON TABLES TO {APP_ROLE}",
        # The API has no business reading or changing the migration history.
        f"REVOKE ALL ON alembic_version FROM {APP_ROLE}",
    ]


def make_append_only_sql(table: str) -> list[str]:
    """Statements that stop the API's role changing or deleting rows in a ledger table."""
    return [f'REVOKE UPDATE, DELETE ON "{table}" FROM {APP_ROLE}']
