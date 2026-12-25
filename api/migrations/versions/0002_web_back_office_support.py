"""web back office support

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-25 20:20:20

What the web back office and an independent review of the API asked for:

- Sign-ins that last: `auth_sessions` holds refresh tokens, and `users.token_version` lets a password
  change end every access token issued before it.
- `tenants.currency`: the one currency a company's amounts are in.
- One name for "who did it" everywhere: `created_by_id`, `received_by_id`, `reviewed_by_id`, leaving
  the bare names free for the user record itself in API responses.
- Every stock entry names the document that caused it, and a document can post each ledger line only
  once. This is what makes a retried upload harmless even when two copies arrive together.
- Unique constraints are named after all their columns, so a second one on the same table cannot
  collide with the first.
- The API's database role may no longer change or delete companies.

A migration that adds a tenant-owned table (one with `tenant_id`) must run the statements from
`tandaza.core.rls.enable_tenant_isolation_sql("<table>")` in upgrade(). `tests/test_tenancy.py` fails
if one is missed.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from tandaza.core.config import APP_ROLE
from tandaza.core.rls import enable_tenant_isolation_sql

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CURRENT_TENANT = "NULLIF(current_setting('app.tenant_id', true), '')::uuid"

# (table, old name, new name)
RENAMED_UNIQUES = [
    ("customer_categories", "uq_customer_categories_tenant_id", "uq_customer_categories_tenant_id_name"),
    ("customers", "uq_customers_tenant_id", "uq_customers_tenant_id_code"),
    ("orders", "uq_orders_tenant_id", "uq_orders_tenant_id_number"),
    (
        "payment_allocations",
        "uq_payment_allocations_payment_id",
        "uq_payment_allocations_payment_id_order_id",
    ),
    ("payments", "uq_payments_tenant_id", "uq_payments_tenant_id_number"),
    (
        "price_list_items",
        "uq_price_list_items_price_list_id",
        "uq_price_list_items_price_list_id_product_unit_id",
    ),
    ("price_lists", "uq_price_lists_tenant_id", "uq_price_lists_tenant_id_name"),
    ("product_categories", "uq_product_categories_tenant_id", "uq_product_categories_tenant_id_name"),
    ("product_units", "uq_product_units_tenant_id", "uq_product_units_tenant_id_product_id_name"),
    ("products", "uq_products_tenant_id", "uq_products_tenant_id_sku"),
    ("regions", "uq_regions_tenant_id", "uq_regions_tenant_id_name"),
    ("roles", "uq_roles_tenant_id", "uq_roles_tenant_id_name"),
    ("routes", "uq_routes_tenant_id", "uq_routes_tenant_id_territory_id_name"),
    ("territories", "uq_territories_tenant_id", "uq_territories_tenant_id_region_id_name"),
    ("users", "uq_users_tenant_id", "uq_users_tenant_id_email"),
    ("warehouses", "uq_warehouses_tenant_id", "uq_warehouses_tenant_id_code"),
]

# (table, old column, new column, old foreign key, new foreign key)
RENAMED_USER_COLUMNS = [
    (
        "stock_entries",
        "created_by",
        "created_by_id",
        "fk_stock_entries_created_by_users",
        "fk_stock_entries_created_by_id_users",
    ),
    (
        "account_entries",
        "created_by",
        "created_by_id",
        "fk_account_entries_created_by_users",
        "fk_account_entries_created_by_id_users",
    ),
    (
        "payments",
        "received_by",
        "received_by_id",
        "fk_payments_received_by_users",
        "fk_payments_received_by_id_users",
    ),
    (
        "payments",
        "reviewed_by",
        "reviewed_by_id",
        "fk_payments_reviewed_by_users",
        "fk_payments_reviewed_by_id_users",
    ),
]


def upgrade() -> None:
    # --- sign-ins ---------------------------------------------------------------------------------
    op.create_table(
        "auth_sessions",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("family_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("user_agent", sa.String(length=200), nullable=True),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), server_default=sa.text(CURRENT_TENANT), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["tenants.id"], name=op.f("fk_auth_sessions_tenant_id_tenants"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_auth_sessions_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_auth_sessions")),
    )
    op.create_index("ix_auth_sessions_family", "auth_sessions", ["tenant_id", "family_id"], unique=False)
    op.create_index(op.f("ix_auth_sessions_tenant_id"), "auth_sessions", ["tenant_id"], unique=False)
    op.create_index(op.f("ix_auth_sessions_user_id"), "auth_sessions", ["user_id"], unique=False)
    for statement in enable_tenant_isolation_sql("auth_sessions"):
        op.execute(statement)

    op.add_column("users", sa.Column("token_version", sa.Integer(), server_default="0", nullable=False))
    op.add_column("tenants", sa.Column("currency", sa.String(length=3), server_default="KES", nullable=False))

    # --- one name for "who did it" ----------------------------------------------------------------
    for table, old, new, old_fk, new_fk in RENAMED_USER_COLUMNS:
        op.alter_column(table, old, new_column_name=new)
        op.execute(f'ALTER TABLE "{table}" RENAME CONSTRAINT "{old_fk}" TO "{new_fk}"')
    op.execute("ALTER INDEX ix_payments_received_by RENAME TO ix_payments_received_by_id")

    # --- unique constraints named after all their columns ----------------------------------------
    for table, old, new in RENAMED_UNIQUES:
        op.execute(f'ALTER TABLE "{table}" RENAME CONSTRAINT "{old}" TO "{new}"')

    # --- each document posts each ledger line once ------------------------------------------------
    # Entries made before this had no document to name. Give each its own. Row-level security is
    # forced even for the owner, so it is lifted for this one statement and put straight back.
    op.execute("ALTER TABLE stock_entries NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "UPDATE stock_entries SET reference_type = 'manual', reference_id = gen_random_uuid() "
        "WHERE reference_type IS NULL OR reference_id IS NULL"
    )
    op.execute("ALTER TABLE stock_entries FORCE ROW LEVEL SECURITY")
    op.alter_column("stock_entries", "reference_type", existing_type=sa.String(length=30), nullable=False)
    op.alter_column("stock_entries", "reference_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_index("ix_stock_entries_reference", table_name="stock_entries")
    op.create_unique_constraint(
        "uq_stock_entries_once_per_document",
        "stock_entries",
        ["tenant_id", "reference_type", "reference_id", "warehouse_id", "product_id", "entry_type"],
    )
    op.create_unique_constraint(
        "uq_account_entries_once_per_document",
        "account_entries",
        ["tenant_id", "reference_type", "reference_id", "entry_type"],
    )

    op.create_index(op.f("ix_orders_warehouse_id"), "orders", ["warehouse_id"], unique=False)

    # --- least privilege ---------------------------------------------------------------------------
    # The API creates companies (from the command line) and reads them at sign-in. It never changes
    # or removes one.
    op.execute(f"REVOKE UPDATE, DELETE ON tenants FROM {APP_ROLE}")


def downgrade() -> None:
    op.execute(f"GRANT UPDATE, DELETE ON tenants TO {APP_ROLE}")
    op.drop_index(op.f("ix_orders_warehouse_id"), table_name="orders")
    op.drop_constraint("uq_account_entries_once_per_document", "account_entries", type_="unique")
    op.drop_constraint("uq_stock_entries_once_per_document", "stock_entries", type_="unique")
    op.create_index("ix_stock_entries_reference", "stock_entries", ["reference_id"], unique=False)
    op.alter_column("stock_entries", "reference_id", existing_type=sa.Uuid(), nullable=True)
    op.alter_column("stock_entries", "reference_type", existing_type=sa.String(length=30), nullable=True)

    for table, old, new in RENAMED_UNIQUES:
        op.execute(f'ALTER TABLE "{table}" RENAME CONSTRAINT "{new}" TO "{old}"')

    op.execute("ALTER INDEX ix_payments_received_by_id RENAME TO ix_payments_received_by")
    for table, old, new, old_fk, new_fk in RENAMED_USER_COLUMNS:
        op.execute(f'ALTER TABLE "{table}" RENAME CONSTRAINT "{new_fk}" TO "{old_fk}"')
        op.alter_column(table, new, new_column_name=old)

    op.drop_column("tenants", "currency")
    op.drop_column("users", "token_version")
    op.drop_index(op.f("ix_auth_sessions_user_id"), table_name="auth_sessions")
    op.drop_index(op.f("ix_auth_sessions_tenant_id"), table_name="auth_sessions")
    op.drop_index("ix_auth_sessions_family", table_name="auth_sessions")
    op.drop_table("auth_sessions")
