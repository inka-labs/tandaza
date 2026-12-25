"""Alembic environment. Migrations run as the owner role, never as the API's role."""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine

from tandaza.core.config import get_settings
from tandaza.models import Base

if context.config.config_file_name is not None:
    fileConfig(context.config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata

# Tables that belong to extensions (PostGIS), not to us. Autogenerate must not try to drop them.
EXTENSION_TABLES = {"spatial_ref_sys"}


def include_object(obj: object, name: str | None, type_: str, reflected: bool, compare_to: object) -> bool:
    return not (type_ == "table" and name in EXTENSION_TABLES)


def run_migrations() -> None:
    engine = create_engine(get_settings().owner_database_url)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            compare_type=True,
            include_object=include_object,
        )
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline migrations are not set up; run against the database.")
run_migrations()
