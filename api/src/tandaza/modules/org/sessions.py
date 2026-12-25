"""Refresh tokens: how a sign-in stays alive without keeping a long-lived access token anywhere.

An access token lasts minutes and is never stored. The refresh token lasts weeks, is shown to the
client once, and is single-use: exchanging it returns a new access token and a replacement refresh
token. If a token that was already exchanged turns up again, someone other than the real client has a
copy, so the whole sign-in is ended.

Nothing here raises on a bad token. Ending a sign-in has to be committed, and an exception would roll
the request's transaction back, so callers get a result and decide the response themselves.
"""

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tandaza.core.config import get_settings
from tandaza.core.db import set_tenant
from tandaza.modules.org.models import AuthSession, Tenant, User

# A used token is accepted once more inside this window, and answered with another replacement. Two
# things need it: two browser tabs refreshing with the same token at the same moment, and a phone on a
# patchy network whose first request arrived but whose answer was lost. After the window, a used token
# turning up again is treated as a stolen copy.
REPEAT_GRACE = timedelta(seconds=60)


@dataclass(frozen=True)
class Refreshed:
    user: User
    refresh_token: str  # the replacement; the one presented is now spent


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def _issue(session: Session, user: User, family_id: UUID, user_agent: str | None) -> str:
    secret = secrets.token_urlsafe(32)
    row = AuthSession(
        user_id=user.id,
        family_id=family_id,
        token_hash=_hash(secret),
        expires_at=datetime.now(UTC) + timedelta(days=get_settings().refresh_token_days),
        user_agent=(user_agent or "")[:200] or None,
    )
    session.add(row)
    session.flush()
    # The tenant and row ids let the server find the row before it knows who is asking; the secret is
    # what proves the caller holds the token.
    return f"{user.tenant_id.hex}.{row.id.hex}.{secret}"


def start(session: Session, user: User, user_agent: str | None) -> str:
    """Begin a sign-in. Returns the refresh token, which is not stored and cannot be shown again."""
    return _issue(session, user, uuid.uuid7(), user_agent)


def _parse(token: str) -> tuple[UUID, UUID, str] | None:
    parts = token.split(".")
    if len(parts) != 3 or not parts[2]:
        return None
    try:
        return UUID(hex=parts[0]), UUID(hex=parts[1]), parts[2]
    except ValueError:
        return None


def _find(session: Session, token: str) -> AuthSession | None:
    """The token's row, locked, if the token is genuine. Scopes the session to the token's tenant."""
    parsed = _parse(token)
    if parsed is None:
        return None
    tenant_id, row_id, secret = parsed
    set_tenant(session, tenant_id)
    row = session.scalar(select(AuthSession).where(AuthSession.id == row_id).with_for_update())
    if row is None or not hmac.compare_digest(row.token_hash, _hash(secret)):
        return None
    return row


def refresh(session: Session, token: str, user_agent: str | None) -> Refreshed | None:
    """Exchange a refresh token. None means the client must sign in again."""
    row = _find(session, token)
    if row is None:
        return None
    now = datetime.now(UTC)
    if row.revoked_at is not None or row.expires_at <= now:
        return None
    user = session.get(User, row.user_id)
    tenant = session.get(Tenant, row.tenant_id)
    if user is None or not user.is_active or tenant is None or not tenant.is_active:
        return None
    if row.used_at is None:
        row.used_at = now
    elif now - row.used_at > REPEAT_GRACE:
        # An old token replayed: a copy exists outside the real client. End the whole sign-in.
        revoke_family(session, row.family_id)
        return None
    return Refreshed(user=user, refresh_token=_issue(session, user, row.family_id, user_agent))


def revoke_family(session: Session, family_id: UUID) -> None:
    session.execute(
        update(AuthSession)
        .where(AuthSession.family_id == family_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )


def end(session: Session, token: str) -> None:
    """Sign out: end the sign-in this token belongs to. Silently does nothing for an unknown token."""
    row = _find(session, token)
    if row is not None:
        revoke_family(session, row.family_id)


def end_all_for(session: Session, user_id: UUID) -> None:
    """End every sign-in of one user: after a password change, or when they are switched off."""
    session.execute(
        update(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )
