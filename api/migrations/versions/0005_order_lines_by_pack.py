"""find order lines by their pack

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-26 02:00:00

Every pack now says whether it has been sold, which asks the order lines for each pack shown. An index
on the pack keeps that a lookup instead of a read of every order line.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(op.f("ix_order_lines_product_unit_id"), "order_lines", ["product_unit_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_order_lines_product_unit_id"), table_name="order_lines")
