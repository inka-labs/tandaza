"""The migrations and the models must describe the same database, in both directions."""

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, text

from tandaza.models import Base
from tests.conftest import alembic_config

EXTENSION_TABLES = {"spatial_ref_sys"}  # PostGIS's own table, not ours


def _differences(owner_engine: Engine) -> list[object]:
    def ours(_: object, name: str | None, type_: str, *__: object) -> bool:
        return not (type_ == "table" and name in EXTENSION_TABLES)

    with owner_engine.connect() as connection:
        context = MigrationContext.configure(connection, opts={"compare_type": True, "include_object": ours})
        return list(compare_metadata(context, Base.metadata))


def test_migrations_build_exactly_what_the_models_describe(owner_engine: Engine) -> None:
    """Fails when a model changes without a migration, or a migration drifts from the models."""
    assert _differences(owner_engine) == []


def test_the_latest_migration_can_be_undone_and_redone(owner_engine: Engine) -> None:
    config = alembic_config()

    def columns_of(table: str) -> list[str]:
        with owner_engine.connect() as connection:
            return list(
                connection.scalars(
                    text("SELECT column_name FROM information_schema.columns WHERE table_name = :table"),
                    {"table": table},
                )
            )

    try:
        command.downgrade(config, "-1")
        assert "document_number" not in columns_of("stock_entries")
        # Migration 0003's columns are still there: only 0004 was undone.
        assert "created_by_id" in columns_of("orders")
    finally:
        command.upgrade(config, "head")
    assert "document_number" in columns_of("stock_entries")
    assert _differences(owner_engine) == []
