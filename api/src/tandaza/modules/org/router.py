from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from tandaza.core.crud import Limit, Offset, Search, get_or_404, paginate, search_filter
from tandaza.core.db import set_tenant
from tandaza.core.deps import CurrentUser, RawSession, TenantSession, require
from tandaza.core.errors import ForbiddenError, UnauthorizedError, UnprocessableError
from tandaza.core.permissions import ADMIN_ROLE, Permission
from tandaza.core.schemas import Page
from tandaza.core.security import create_access_token, hash_password, verify_password
from tandaza.modules.org.models import Role, Tenant, User
from tandaza.modules.org.navigation import navigation_for
from tandaza.modules.org.schemas import (
    LoginRequest,
    Me,
    NavSection,
    RoleCreate,
    RoleRead,
    RoleUpdate,
    TokenResponse,
    UserCreate,
    UserRead,
    UserUpdate,
)

auth = APIRouter(tags=["auth"])
users = APIRouter(prefix="/users", tags=["users"])
roles = APIRouter(prefix="/roles", tags=["roles"])


@auth.post("/auth/login", response_model=TokenResponse, operation_id="login")
def login(payload: LoginRequest, session: RawSession) -> Any:
    """Exchange company, email and password for an access token."""
    tenant = session.scalar(select(Tenant).where(Tenant.slug == payload.tenant))
    user: User | None = None
    if tenant is not None and tenant.is_active:
        set_tenant(session, tenant.id)
        user = session.scalar(select(User).where(User.email == payload.email))
    # Always verify, even with no user, so the response time does not reveal which emails exist.
    password_ok = verify_password(payload.password, user.password_hash if user else None)
    if user is None or not password_ok or not user.is_active:
        raise UnauthorizedError("Wrong company, email or password.", code="bad_credentials")
    token, expires_in = create_access_token(user_id=user.id, tenant_id=user.tenant_id)
    return TokenResponse(access_token=token, expires_in=expires_in)


@auth.get("/auth/me", response_model=Me, operation_id="me")
def me(user: CurrentUser, session: TenantSession) -> Any:
    return Me.model_validate({"user": user, "role": user.role, "tenant": session.get(Tenant, user.tenant_id)})


@auth.get("/auth/navigation", response_model=list[NavSection], operation_id="navigation")
def navigation(user: CurrentUser) -> Any:
    """The menu for the signed-in user: only the pages their role can open."""
    return navigation_for(user)


# --- users -------------------------------------------------------------------------------------------


@users.get(
    "",
    response_model=Page[UserRead],
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="list_users",
)
def list_users(
    session: TenantSession,
    q: Search = None,
    role_id: UUID | None = None,
    is_active: bool | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    stmt = select(User).order_by(User.full_name)
    if q:
        stmt = stmt.where(search_filter([User.full_name, User.email], q))
    if role_id is not None:
        stmt = stmt.where(User.role_id == role_id)
    if is_active is not None:
        stmt = stmt.where(User.is_active == is_active)
    return paginate(session, stmt, limit, offset)


@users.post(
    "",
    response_model=UserRead,
    status_code=201,
    dependencies=[require(Permission.USERS_MANAGE)],
    operation_id="create_user",
)
def create_user(payload: UserCreate, session: TenantSession) -> Any:
    get_or_404(session, Role, payload.role_id)
    user = User(
        email=payload.email,
        full_name=payload.full_name,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role_id=payload.role_id,
    )
    session.add(user)
    session.flush()
    return user


@users.get(
    "/{user_id}",
    response_model=UserRead,
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="read_user",
)
def read_user(user_id: UUID, session: TenantSession) -> Any:
    return get_or_404(session, User, user_id)


@users.patch(
    "/{user_id}",
    response_model=UserRead,
    dependencies=[require(Permission.USERS_MANAGE)],
    operation_id="update_user",
)
def update_user(user_id: UUID, payload: UserUpdate, session: TenantSession, actor: CurrentUser) -> Any:
    user = get_or_404(session, User, user_id)
    changes = payload.model_dump(exclude_unset=True)
    if user.id == actor.id and (changes.get("is_active") is False or "role_id" in changes):
        # Stops an administrator locking the company out by demoting or switching off their own account.
        raise ForbiddenError("You cannot change your own role or deactivate yourself.")
    if "role_id" in changes:
        get_or_404(session, Role, changes["role_id"])
    if "password" in changes:
        user.password_hash = hash_password(changes.pop("password"))
    for key, value in changes.items():
        setattr(user, key, value)
    session.flush()
    session.refresh(user)
    return user


# --- roles -------------------------------------------------------------------------------------------


@roles.get(
    "",
    response_model=list[RoleRead],
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="list_roles",
)
def list_roles(session: TenantSession) -> Any:
    return session.scalars(select(Role).order_by(Role.name)).all()


@roles.get(
    "/permissions",
    response_model=list[Permission],
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="list_permissions",
)
def list_permissions() -> Any:
    """Every permission a role can be given."""
    return list(Permission)


@roles.post(
    "",
    response_model=RoleRead,
    status_code=201,
    dependencies=[require(Permission.ROLES_MANAGE)],
    operation_id="create_role",
)
def create_role(payload: RoleCreate, session: TenantSession) -> Any:
    role = Role(name=payload.name, permissions=sorted(p.value for p in payload.permissions))
    session.add(role)
    session.flush()
    return role


@roles.patch(
    "/{role_id}",
    response_model=RoleRead,
    dependencies=[require(Permission.ROLES_MANAGE)],
    operation_id="update_role",
)
def update_role(role_id: UUID, payload: RoleUpdate, session: TenantSession) -> Any:
    role = get_or_404(session, Role, role_id)
    if role.name == ADMIN_ROLE:
        raise UnprocessableError(f"The {ADMIN_ROLE} role always has every permission and cannot be edited.")
    if payload.name is not None:
        role.name = payload.name
    if payload.permissions is not None:
        role.permissions = sorted(p.value for p in payload.permissions)
    session.flush()
    session.refresh(role)
    return role
