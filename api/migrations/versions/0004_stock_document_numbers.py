"""stock documents are numbered

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-26 00:45:00

A delivery, a transfer, a correction and an opening count are documents in the company's book, as an
order and a payment are, so each gets a number of its own: GR-, TR-, AJ- and OS-. It is stored on every
entry of the document (`stock_entries.document_number`). Entries that came from an order keep null:
their document is the order.

Documents from before are numbered here, per company and per kind, in the order they happened, and each
company's counters are set to where its numbering has reached, so the next document carries on from it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("stock_entries", "document_counters")


def upgrade() -> None:
    op.add_column("stock_entries", sa.Column("document_number", sa.String(length=20), nullable=True))
    op.create_index(
        op.f("ix_stock_entries_document_number"), "stock_entries", ["document_number"], unique=False
    )

    # Row-level security is forced even for the owner, so it is lifted for these statements and put
    # straight back (as 0002 and 0003 did).
    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
    op.execute(
        """
        WITH documents AS (
            SELECT tenant_id, reference_type, reference_id, min(occurred_at) AS first_at,
                   CASE WHEN reference_type = 'transfer' THEN 'transfer' ELSE min(entry_type) END AS kind
            FROM stock_entries
            WHERE reference_type = 'transfer'
               OR (reference_type = 'manual' AND entry_type IN ('receipt', 'adjustment', 'opening'))
            GROUP BY tenant_id, reference_type, reference_id
        ),
        numbered AS (
            SELECT documents.*,
                   row_number() OVER (PARTITION BY tenant_id, kind ORDER BY first_at, reference_id) AS n
            FROM documents
        ),
        written AS (
            UPDATE stock_entries AS entry
            SET document_number =
                CASE numbered.kind
                    WHEN 'transfer' THEN 'TR' WHEN 'receipt' THEN 'GR'
                    WHEN 'adjustment' THEN 'AJ' WHEN 'opening' THEN 'OS'
                END || '-' || lpad(numbered.n::text, 6, '0')
            FROM numbered
            WHERE entry.tenant_id = numbered.tenant_id
              AND entry.reference_type = numbered.reference_type
              AND entry.reference_id = numbered.reference_id
            RETURNING 1
        )
        INSERT INTO document_counters (tenant_id, key, value)
        SELECT tenant_id, 'stock_' || kind, max(n) FROM numbered GROUP BY tenant_id, kind
        """
    )
    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("ALTER TABLE document_counters NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "DELETE FROM document_counters "
        "WHERE key IN ('stock_transfer', 'stock_receipt', 'stock_adjustment', 'stock_opening')"
    )
    op.execute("ALTER TABLE document_counters FORCE ROW LEVEL SECURITY")
    op.drop_index(op.f("ix_stock_entries_document_number"), table_name="stock_entries")
    op.drop_column("stock_entries", "document_number")
