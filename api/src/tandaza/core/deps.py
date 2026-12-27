"""What routes depend on: the signed-in user, a tenant-scoped session, and permission checks."""

from typing import Annotated, Any

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from tandaza.core.db import get_session, set_tenant
from tandaza.core.errors import ForbiddenError, UnauthorizedError
from tandaza.core.permissions import DESCRIPTIONS, Permission
from tandaza.core.security import decode_access_token
from tandaza.modules.org.models import Tenant, User

_bearer = HTTPBearer(auto_error=False, description="Access token from POST /auth/login")

# A session with no tenant set. Only the login route uses it directly.
RawSession = Annotated[Session, Depends(get_session)]


def current_user(
    session: RawSession, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]
) -> User:
    """Check the token, scope the request's transaction to the token's tenant, and load the user."""
    claims = decode_access_token(credentials.credentials) if credentials else None
    if claims is None:
        raise UnauthorizedError("Sign in to continue.")

    set_tenant(session, claims.tid)
    tenant = session.get(Tenant, claims.tid)
    user = session.get(User, claims.sub)
    if tenant is None or not tenant.is_active or user is None or not user.is_active:
        raise UnauthorizedError("Sign in to continue.")
    if user.token_version != claims.ver:  # the password has changed since this token was issued
        raise UnauthorizedError("Sign in to continue.")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def tenant_session(_: CurrentUser, session: RawSession) -> Session:
    """The request's session, guaranteed to be scoped to the signed-in user's tenant."""
    return session


TenantSession = Annotated[Session, Depends(tenant_session)]


def require(*permissions: Permission) -> Any:
    """Route dependency: the user's role must grant every listed permission."""

    def check(user: CurrentUser) -> None:
        missing = [p for p in permissions if not user.can(p)]
        if missing:
            # Named in the words the role's page uses for it, not by its code.
            raise ForbiddenError(f"Your role does not allow this ({DESCRIPTIONS[missing[0]][1]}).")

    return Depends(check)
