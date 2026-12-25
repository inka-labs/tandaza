from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from tandaza.core.db import set_tenant
from tandaza.core.errors import ConflictError
from tandaza.core.permissions import ADMIN_ROLE, DEFAULT_ROLES
from tandaza.core.security import hash_password
from tandaza.modules.org.models import DocumentCounter, Role, Tenant, User


def create_tenant(
    session: Session, *, slug: str, name: str, admin_email: str, admin_name: str, admin_password: str
) -> tuple[Tenant, User]:
    """Create a company with the default roles and its first administrator.

    Leaves the session scoped to the new tenant, so the caller can go on to add its data.
    """
    if session.scalar(select(Tenant).where(Tenant.slug == slug)) is not None:
        raise ConflictError(f"A company with the short name '{slug}' already exists.")

    tenant = Tenant(slug=slug, name=name)
    session.add(tenant)
    session.flush()
    set_tenant(session, tenant.id)

    roles = {
        role_name: Role(name=role_name, permissions=sorted(p.value for p in permissions))
        for role_name, permissions in DEFAULT_ROLES.items()
    }
    session.add_all(roles.values())
    admin = User(
        email=admin_email.lower(),
        full_name=admin_name,
        password_hash=hash_password(admin_password),
        role=roles[ADMIN_ROLE],
    )
    session.add(admin)
    session.flush()
    return tenant, admin


def next_number(session: Session, key: str, prefix: str) -> str:
    """The next document number for this tenant, e.g. 'SO-000042'.

    One statement that inserts the counter or adds 1 to it, so two requests can never get the same number.
    """
    stmt = (
        insert(DocumentCounter)
        .values(key=key, value=1)
        .on_conflict_do_update(
            index_elements=[DocumentCounter.tenant_id, DocumentCounter.key],
            set_={"value": DocumentCounter.value + 1},
        )
        .returning(DocumentCounter.value)
    )
    value = session.execute(stmt).scalar_one()
    return f"{prefix}-{value:06d}"


def day_range(
    session: Session, tenant_id: UUID, date_from: date | None, date_to: date | None
) -> tuple[datetime | None, datetime | None]:
    """Turn a from/to pair of calendar dates into instants, using the tenant's time zone.

    Returns (start, end) where `end` is the first instant after `date_to`, so filters use
    `start <= t < end` and a whole final day is included.
    """
    tenant = session.get(Tenant, tenant_id)
    zone = ZoneInfo(tenant.timezone if tenant else "UTC")
    start = datetime.combine(date_from, time.min, zone) if date_from else None
    end = datetime.combine(date_to + timedelta(days=1), time.min, zone) if date_to else None
    return start, end
