"""who made, confirmed and cancelled an order

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-25 21:00:00

An order's page says who confirmed it and when, so the order records each person: `created_by_id` (who
keyed it in, which is not always the rep it is credited to), `confirmed_by_id`, and `cancelled_at` with
`cancelled_by_id`. Orders from before get `created_by_id = rep_id`, and `confirmed_by_id = rep_id` where
they were confirmed (a van sale is confirmed by its rep). Cancelled orders from before keep nulls: nobody
recorded who cancelled them.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("created_by_id", sa.Uuid(), nullable=True))
    op.add_column("orders", sa.Column("confirmed_by_id", sa.Uuid(), nullable=True))
    op.add_column("orders", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("orders", sa.Column("cancelled_by_id", sa.Uuid(), nullable=True))

    # Row-level security is forced even for the owner, so it is lifted for these statements and put
    # straight back (as 0002 did for the stock entries).
    op.execute("ALTER TABLE orders NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "UPDATE orders SET created_by_id = rep_id, "
        "confirmed_by_id = CASE WHEN confirmed_at IS NOT NULL THEN rep_id END"
    )
    op.execute("ALTER TABLE orders FORCE ROW LEVEL SECURITY")

    op.alter_column("orders", "created_by_id", existing_type=sa.Uuid(), nullable=False)
    for column in ("created_by_id", "confirmed_by_id", "cancelled_by_id"):
        op.create_foreign_key(op.f(f"fk_orders_{column}_users"), "orders", "users", [column], ["id"])


def downgrade() -> None:
    for column in ("cancelled_by_id", "confirmed_by_id", "created_by_id"):
        op.drop_constraint(op.f(f"fk_orders_{column}_users"), "orders", type_="foreignkey")
    op.drop_column("orders", "cancelled_by_id")
    op.drop_column("orders", "cancelled_at")
    op.drop_column("orders", "confirmed_by_id")
    op.drop_column("orders", "created_by_id")
