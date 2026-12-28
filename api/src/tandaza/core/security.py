"""Password hashing (Argon2id) and access tokens (signed JWT)."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from pydantic import BaseModel, ValidationError

from tandaza.core.config import get_settings

_hasher = PasswordHasher()
_ALGORITHM = "HS256"

# Verified against when the email is unknown, so a wrong email takes as long as a wrong password.
_DUMMY_HASH = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except VerificationError, InvalidHashError:
        return False


class TokenClaims(BaseModel):
    sub: UUID  # user id
    tid: UUID  # tenant id
    ver: int = 0  # the user's token version when it was issued
    exp: datetime


def create_access_token(*, user_id: UUID, tenant_id: UUID, version: int) -> tuple[str, int]:
    """Returns the token and its lifetime in seconds.

    `version` is the user's current token version. Changing a password raises it, which makes every
    token issued before the change invalid at once instead of when it would have expired.
    """
    settings = get_settings()
    lifetime = timedelta(minutes=settings.access_token_minutes)
    claims = {
        "sub": str(user_id),
        "tid": str(tenant_id),
        "ver": version,
        "exp": datetime.now(UTC) + lifetime,
    }
    token = jwt.encode(claims, settings.secret_key.get_secret_value(), algorithm=_ALGORITHM)
    return token, int(lifetime.total_seconds())


def decode_access_token(token: str) -> TokenClaims | None:
    """The claims if the token is ours and unexpired, else None."""
    try:
        raw = jwt.decode(token, get_settings().secret_key.get_secret_value(), algorithms=[_ALGORITHM])
        return TokenClaims.model_validate(raw)
    except jwt.PyJWTError, ValidationError:
        return None
