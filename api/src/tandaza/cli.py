"""Command line: `uv run tandaza --help`.

Companies are created here, not through the API, until there is a platform-admin area.
"""

import json
import secrets
from pathlib import Path
from typing import Annotated, Any

import typer
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select

from tandaza.core.db import get_sessionmaker, set_tenant
from tandaza.core.errors import DomainError
from tandaza.core.security import hash_password
from tandaza.modules.org import sessions
from tandaza.modules.org.models import Tenant, User
from tandaza.modules.org.schemas import Email, Password, TenantSlug
from tandaza.modules.org.service import create_tenant as create_tenant_service

app = typer.Typer(no_args_is_help=True, add_completion=False, help="Tandaza administration.")


def _valid(kind: Any, value: str, label: str) -> str:
    """Run a command-line value through the same Pydantic type the API uses for it."""
    try:
        return str(TypeAdapter(kind).validate_python(value))
    except ValidationError as error:
        typer.secho(f"{label}: {error.errors()[0]['msg']}", fg=typer.colors.RED, err=True)
        raise typer.Exit(2) from None


@app.command()
def create_tenant(
    slug: Annotated[str, typer.Option(help="Short name used at sign-in, e.g. 'acme'")],
    name: Annotated[str, typer.Option(help="Company name")],
    admin_email: Annotated[str, typer.Option(help="Email of the first administrator")],
    admin_name: Annotated[str, typer.Option(help="Their full name")],
    admin_password: Annotated[
        str,
        typer.Option(prompt=True, hide_input=True, confirmation_prompt=True, help="At least 10 characters"),
    ],
) -> None:
    """Create a company with the default roles and its first administrator."""
    slug = _valid(TenantSlug, slug, "slug")
    admin_email = _valid(Email, admin_email, "admin-email")
    admin_password = _valid(Password, admin_password, "admin-password")
    try:
        with get_sessionmaker()() as session, session.begin():
            create_tenant_service(
                session,
                slug=slug,
                name=name,
                admin_email=admin_email,
                admin_name=admin_name,
                admin_password=admin_password,
            )
    except DomainError as error:
        typer.secho(error.detail, fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from None
    typer.echo(f"Created '{name}'. Sign in with company '{slug}' and {admin_email}.")


@app.command()
def set_password(
    tenant: Annotated[str, typer.Option(help="The company's short name")],
    email: Annotated[str, typer.Option(help="The user's email")],
    password: Annotated[
        str,
        typer.Option(prompt=True, hide_input=True, confirmation_prompt=True, help="At least 10 characters"),
    ],
) -> None:
    """Set a user's password, e.g. when an administrator is locked out."""
    email = _valid(Email, email, "email")
    password = _valid(Password, password, "password")
    with get_sessionmaker()() as session, session.begin():
        company = session.scalar(select(Tenant).where(Tenant.slug == tenant))
        user = None
        if company is not None:
            set_tenant(session, company.id)
            user = session.scalar(select(User).where(User.email == email))
        if user is None:
            typer.secho(f"No user {email} in company '{tenant}'.", fg=typer.colors.RED, err=True)
            raise typer.Exit(1)
        user.set_password(hash_password(password))
        sessions.end_all_for(session, user.id)
    typer.echo(f"Password changed for {email} in '{tenant}'.")


@app.command()
def seed_demo(
    password: Annotated[
        str | None,
        typer.Option(help="Password for every demo user. Left out, a random one is made and shown once."),
    ] = None,
) -> None:
    """Create the 'demo' company with synthetic products, outlets, stock, sales and payments."""
    from tandaza.seed import DEMO_SLUG, STAFF
    from tandaza.seed import seed_demo as seed

    generated = password is None
    password = _valid(Password, password or secrets.token_urlsafe(12), "password")
    with get_sessionmaker()() as session, session.begin():
        if session.scalar(select(Tenant).where(Tenant.slug == DEMO_SLUG)) is not None:
            typer.secho("The demo company already exists; nothing was changed.", fg=typer.colors.YELLOW)
            raise typer.Exit(0)
        counts = seed(session, password)

    typer.echo(
        "Demo company created: " + ", ".join(f"{count} {what}" for what, count in counts.items()) + "."
    )
    typer.echo(f"Company: {DEMO_SLUG}")
    typer.echo("Users:   admin@demo.example.com (Administrator)")
    for role, email, _ in STAFF:
        typer.echo(f"         {email} ({role})")
    if generated:
        typer.echo(f"Password for all of them (shown only now): {password}")


@app.command()
def seed_today() -> None:
    """Bring the demo company's trading up to now: van loadings, sales and payments since its last sale.

    Safe to run as often as you like; a second run only adds what has happened on the clock since.
    """
    from tandaza.seed_today import seed_today as seed

    with get_sessionmaker()() as session, session.begin():
        added = seed(session)
    if added is None:
        typer.secho("There is no demo company. Run `tandaza seed-demo` first.", fg=typer.colors.RED, err=True)
        raise typer.Exit(1)
    if not any(added.values()):
        typer.echo("The demo company is already up to date.")
        return
    typer.echo(
        "Added to the demo company: " + ", ".join(f"{count} {what}" for what, count in added.items()) + "."
    )


@app.command()
def export_openapi(path: Annotated[Path, typer.Argument(help="Where to write the schema")]) -> None:
    """Write the API's OpenAPI schema, which the web and mobile clients generate their types from."""
    from tandaza.main import app as api

    path.write_text(json.dumps(api.openapi(), indent=2, sort_keys=True) + "\n")
    typer.echo(f"Wrote {path}")
