from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Cookie, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import any_, func, literal, select

from tandaza.core.config import get_settings
from tandaza.core.crud import (
    Limit,
    Offset,
    Search,
    get_or_404,
    paginate,
    paginate_rows,
    reject_nulls,
    search_filter,
)
from tandaza.core.db import set_tenant
from tandaza.core.deps import CurrentUser, RawSession, TenantSession, require
from tandaza.core.errors import (
    ConflictError,
    DomainError,
    ErrorResponse,
    ForbiddenError,
    UnauthorizedError,
    UnprocessableError,
)
from tandaza.core.permissions import ADMIN_ROLE, DESCRIPTIONS, REQUIRES, Permission, with_required
from tandaza.core.schemas import Page
from tandaza.core.security import create_access_token, hash_password, verify_password
from tandaza.modules.org import sessions
from tandaza.modules.org.models import Role, Tenant, User
from tandaza.modules.org.navigation import navigation_for
from tandaza.modules.org.schemas import (
    ChangePasswordRequest,
    LoginRequest,
    Me,
    MeUpdate,
    NavSection,
    PermissionInfo,
    Person,
    RefreshRequest,
    RoleCreate,
    RoleRead,
    RoleRef,
    RoleUpdate,
    TenantRead,
    TokenResponse,
    UserCreate,
    UserRead,
    UserUpdate,
)

auth = APIRouter(prefix="/auth", tags=["auth"])
users = APIRouter(prefix="/users", tags=["users"])
roles = APIRouter(prefix="/roles", tags=["roles"])
people = APIRouter(prefix="/people", tags=["users"])

# The refresh token's cookie. Scripts cannot read it (http-only), other sites cannot make the browser
# send it (same-site strict), and it only travels to the sign-in routes (path).
REFRESH_COOKIE = "tandaza_refresh"
_COOKIE_PATH = "/api/v1/auth"

RefreshCookie = Annotated[str | None, Cookie(alias=REFRESH_COOKIE, include_in_schema=False)]


def _set_refresh_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        max_age=settings.refresh_token_days * 86_400,
        path=_COOKIE_PATH,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        REFRESH_COOKIE,
        path=_COOKIE_PATH,
        httponly=True,
        secure=get_settings().cookie_secure,
        samesite="strict",
    )


def _tokens(response: Response, user: User, refresh_token: str, *, in_body: bool) -> TokenResponse:
    access_token, expires_in = create_access_token(
        user_id=user.id, tenant_id=user.tenant_id, version=user.token_version
    )
    if in_body:
        return TokenResponse(access_token=access_token, expires_in=expires_in, refresh_token=refresh_token)
    _set_refresh_cookie(response, refresh_token)
    return TokenResponse(access_token=access_token, expires_in=expires_in)


@auth.post("/login", response_model=TokenResponse, operation_id="login")
def login(payload: LoginRequest, session: RawSession, request: Request, response: Response) -> Any:
    """Exchange company, email and password for a short-lived access token and a refresh token."""
    tenant = session.scalar(select(Tenant).where(Tenant.slug == payload.tenant))
    user: User | None = None
    if tenant is not None and tenant.is_active:
        set_tenant(session, tenant.id)
        user = session.scalar(select(User).where(User.email == payload.email))
    # Always verify, even with no user, so the response time does not reveal which emails exist.
    password_ok = verify_password(payload.password, user.password_hash if user else None)
    if user is None or not password_ok or not user.is_active:
        raise UnauthorizedError("Wrong company, email or password.", code="bad_credentials")
    refresh_token = sessions.start(session, user, request.headers.get("user-agent"))
    return _tokens(response, user, refresh_token, in_body=payload.keep == "body")


@auth.post("/refresh", response_model=TokenResponse, operation_id="refresh_session")
def refresh_session(
    session: RawSession,
    request: Request,
    response: Response,
    payload: RefreshRequest | None = None,
    cookie: RefreshCookie = None,
) -> Any:
    """Exchange the refresh token for a new access token and a replacement refresh token.

    A browser sends nothing: its cookie is used and replaced. A phone app sends its token in the body
    and gets the replacement back in the body. Each refresh token works once.
    """
    from_body = payload.refresh_token if payload else None
    token = from_body or cookie
    refreshed = sessions.refresh(session, token, request.headers.get("user-agent")) if token else None
    if refreshed is None:
        # Returned, not raised: when a replayed token ends a sign-in, that must be committed.
        body = ErrorResponse(code="session_expired", detail="Please sign in again.")
        denied = JSONResponse(status_code=401, content=body.model_dump())
        _clear_refresh_cookie(denied)
        return denied
    return _tokens(response, refreshed.user, refreshed.refresh_token, in_body=from_body is not None)


@auth.post("/logout", status_code=204, operation_id="logout")
def logout(
    session: RawSession,
    response: Response,
    payload: RefreshRequest | None = None,
    cookie: RefreshCookie = None,
) -> None:
    """End this sign-in. Its refresh token, and any it was exchanged from, stop working."""
    token = (payload.refresh_token if payload else None) or cookie
    if token:
        sessions.end(session, token)
    _clear_refresh_cookie(response)


@auth.post("/change-password", status_code=204, operation_id="change_password")
def change_password(
    payload: ChangePasswordRequest, user: CurrentUser, session: TenantSession, response: Response
) -> None:
    """Change your own password. Every sign-in of yours ends, so you sign in again with the new one."""
    if not verify_password(payload.current_password, user.password_hash):
        raise UnprocessableError(
            "That is not your current password.", code="wrong_password", field="current_password"
        )
    user.set_password(hash_password(payload.new_password))
    sessions.end_all_for(session, user.id)
    _clear_refresh_cookie(response)


def _role_counts(session: TenantSession, role_ids: list[UUID]) -> dict[UUID, int]:
    """How many users hold each role, in one grouped query."""
    if not role_ids:
        return {}
    rows = session.execute(
        select(User.role_id, func.count()).where(User.role_id.in_(role_ids)).group_by(User.role_id)
    ).all()
    return {role_id: count for role_id, count in rows}


def _role_lock(actor: User, role: Role) -> DomainError | None:
    """Why `actor` may not change `role`, or None when nothing about the role stops them.

    The rule is written once, here: `update_role` raises what this returns, and every role that is
    read carries the same sentence in `locked`, so a screen can say it before anyone tries."""
    if role.name == ADMIN_ROLE:
        return UnprocessableError(
            f"The {ADMIN_ROLE} role always has every permission and cannot be edited.", code="fixed_role"
        )
    if role.id == actor.role_id:
        return ForbiddenError("You cannot change your own role.", code="own_role")
    if not actor.holds_everything_in(role):
        return ForbiddenError(
            "You cannot change a role that allows more than your own.", code="role_above_own"
        )
    return None


def _role_keep(actor: User, role: Role, holders: int) -> DomainError | None:
    """Why `actor` may not remove `role`, which `holders` people hold, or None when nothing about the
    role stops them.

    Written once, as `_role_lock` is: `delete_role` raises what this returns, and every role that is
    read carries the same sentence in `cannot_remove`."""
    if role.name == ADMIN_ROLE:
        return ConflictError(f"The {ADMIN_ROLE} role cannot be removed.", code="fixed_role")
    if holders:
        who = "1 person holds" if holders == 1 else f"{holders} people hold"
        return ConflictError(f"{who} this role. Give them another role first.", code="role_in_use")
    if not actor.holds_everything_in(role):
        return ForbiddenError(
            "You cannot remove a role that allows more than your own.", code="role_above_own"
        )
    return None


def _roles_out(session: TenantSession, actor: User, roles: list[Role]) -> list[RoleRead]:
    """Roles as the signed-in person sees them: whether they may give, change or remove each, and how
    many hold it."""
    counts = _role_counts(session, [r.id for r in roles])
    out = []
    for r in roles:
        holders = counts.get(r.id, 0)
        lock = _role_lock(actor, r)
        keep = _role_keep(actor, r, holders)
        out.append(
            RoleRead(
                id=r.id,
                name=r.name,
                permissions=[Permission(p) for p in r.permissions],
                assignable=actor.holds_everything_in(r),
                locked=lock.detail if lock else None,
                cannot_remove=keep.detail if keep else None,
                users=holders,
            )
        )
    return out


def _user_lock(actor: User, user: User) -> DomainError | None:
    """Why `actor` may not change `user`, or None when nothing about the user stops them.

    `update_user` raises what this returns, and every user that is read carries the same sentence in
    `locked`. (What someone may not do to their own account is a rule about the change, not the
    person, and stays in `update_user`.)"""
    if user.id != actor.id and not actor.holds_everything_in(user.role):
        return ForbiddenError(
            "You cannot change a user whose role allows more than your own.", code="user_above_own"
        )
    return None


def _user_out(actor: User, user: User) -> UserRead:
    """A user as the signed-in person sees them. `editable` and `locked` are the tests `update_user`
    applies."""
    lock = _user_lock(actor, user)
    return UserRead(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        role_id=user.role_id,
        role=RoleRef.model_validate(user.role),
        is_active=user.is_active,
        editable=actor.can(Permission.USERS_MANAGE) and lock is None,
        locked=lock.detail if lock else None,
    )


def _me(session: TenantSession, user: User) -> Me:
    return Me(
        user=_user_out(user, user),
        role=_roles_out(session, user, [user.role])[0],
        tenant=TenantRead.model_validate(session.get(Tenant, user.tenant_id)),
    )


@auth.get("/me", response_model=Me, operation_id="me")
def me(user: CurrentUser, session: TenantSession) -> Any:
    """Who is signed in, what their role allows, and their company's settings."""
    return _me(session, user)


@auth.patch("/me", response_model=Me, operation_id="update_me")
def update_me(payload: MeUpdate, user: CurrentUser, session: TenantSession) -> Any:
    """Change your own name and phone. Nothing else about yourself can be changed here."""
    changes = payload.model_dump(exclude_unset=True)
    reject_nulls(User, changes)
    for key, value in changes.items():
        setattr(user, key, value)
    session.flush()
    return _me(session, user)


@auth.get("/navigation", response_model=list[NavSection], operation_id="navigation")
def navigation(user: CurrentUser) -> Any:
    """The menu for the signed-in user: only the pages their role can open."""
    return navigation_for(user)


# --- users -------------------------------------------------------------------------------------------
#
# Nobody can hand out, or take control of, more than they hold. Someone who manages users may only give
# roles that allow no more than their own role, and may only change users whose role allows no more than
# their own. Without this, "manage users" would be "become an administrator".


def _role_to_give(session: TenantSession, actor: User, role_id: UUID) -> Role:
    role = session.get(Role, role_id)
    if role is None:
        raise UnprocessableError("That role does not exist.", code="unknown_reference", field="role_id")
    if not actor.holds_everything_in(role):
        raise ForbiddenError(
            "You cannot give a role that allows more than your own.", code="role_above_own", field="role_id"
        )
    return role


@users.get(
    "",
    response_model=Page[UserRead],
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="list_users",
)
def list_users(
    session: TenantSession,
    actor: CurrentUser,
    q: Search = None,
    role_id: UUID | None = None,
    is_active: bool | None = None,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    stmt = select(User).order_by(User.full_name, User.id)
    if q:
        stmt = stmt.where(search_filter([User.full_name, User.email], q))
    if role_id is not None:
        stmt = stmt.where(User.role_id == role_id)
    if is_active is not None:
        stmt = stmt.where(User.is_active == is_active)
    page = paginate(session, stmt, limit, offset)
    return Page(items=[_user_out(actor, u) for u in page.items], total=page.total, limit=limit, offset=offset)


@people.get("", response_model=Page[Person], operation_id="list_people")
def list_people(
    session: TenantSession,
    q: Search = None,
    can: Permission | None = None,
    include_inactive: bool = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> Any:
    """Colleagues' names for pickers and filters. Open to every signed-in user: no email, no phone."""
    stmt = (
        select(User.id, User.full_name, Role.name.label("role"), User.is_active)
        .join(Role, Role.id == User.role_id)
        .order_by(User.full_name, User.id)
    )
    if q:
        stmt = stmt.where(search_filter([User.full_name], q))
    if can is not None:
        stmt = stmt.where(literal(can.value) == any_(Role.permissions))
    if not include_inactive:
        stmt = stmt.where(User.is_active)
    return paginate_rows(session, stmt, Person, limit, offset)


@users.post(
    "",
    response_model=UserRead,
    status_code=201,
    dependencies=[require(Permission.USERS_MANAGE)],
    operation_id="create_user",
)
def create_user(payload: UserCreate, session: TenantSession, actor: CurrentUser) -> Any:
    role = _role_to_give(session, actor, payload.role_id)
    user = User(
        email=payload.email,
        full_name=payload.full_name,
        phone=payload.phone,
        password_hash=hash_password(payload.password),
        role=role,
    )
    session.add(user)
    session.flush()
    return _user_out(actor, user)


@users.get(
    "/{user_id}",
    response_model=UserRead,
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="read_user",
)
def read_user(user_id: UUID, session: TenantSession, actor: CurrentUser) -> Any:
    return _user_out(actor, get_or_404(session, User, user_id))


@users.patch(
    "/{user_id}",
    response_model=UserRead,
    dependencies=[require(Permission.USERS_MANAGE)],
    operation_id="update_user",
)
def update_user(user_id: UUID, payload: UserUpdate, session: TenantSession, actor: CurrentUser) -> Any:
    user = get_or_404(session, User, user_id)
    changes = payload.model_dump(exclude_unset=True)
    reject_nulls(User, changes)
    if (lock := _user_lock(actor, user)) is not None:
        raise lock
    if user.id == actor.id and (changes.get("is_active") is False or "role_id" in changes):
        # Stops an administrator locking the company out by demoting or switching off their own account.
        raise ForbiddenError("You cannot change your own role or switch yourself off.", code="own_account")
    if "role_id" in changes:
        user.role = _role_to_give(session, actor, changes.pop("role_id"))
    if "password" in changes:
        new_password = changes.pop("password")
        if new_password is None:
            raise UnprocessableError("This cannot be empty.", code="invalid_request", field="password")
        user.set_password(hash_password(new_password))
        sessions.end_all_for(session, user.id)
    if changes.get("is_active") is False:
        sessions.end_all_for(session, user.id)
    for key, value in changes.items():
        setattr(user, key, value)
    session.flush()
    session.refresh(user)
    return _user_out(actor, user)


# --- roles -------------------------------------------------------------------------------------------


# Nobody hands out what they do not hold. The list of permissions says this beside each one the
# signed-in person lacks (`locked`), and saving a role that holds one is refused with it.
_NOT_HELD = "You cannot give a permission you do not hold yourself"


@roles.get(
    "",
    response_model=list[RoleRead],
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="list_roles",
)
def list_roles(session: TenantSession, actor: CurrentUser) -> Any:
    return _roles_out(session, actor, list(session.scalars(select(Role).order_by(Role.name)).all()))


@roles.get(
    "/permissions",
    response_model=list[PermissionInfo],
    operation_id="list_permissions",
)
def list_permissions(actor: CurrentUser) -> Any:
    """Every permission a role can be given, grouped and described, and whether the signed-in person
    may give it. Any signed-in user may read it: the account page uses it to say what the person's own
    role allows."""
    return [
        PermissionInfo(
            code=code,
            group=group,
            label=label,
            description=description,
            requires=list(REQUIRES.get(code, ())),
            locked=None if actor.can(code) else f"{_NOT_HELD}.",
        )
        for code, (group, label, description) in DESCRIPTIONS.items()
    ]


@roles.get(
    "/{role_id}",
    response_model=RoleRead,
    dependencies=[require(Permission.USERS_VIEW)],
    operation_id="read_role",
)
def read_role(role_id: UUID, session: TenantSession, actor: CurrentUser) -> Any:
    return _roles_out(session, actor, [get_or_404(session, Role, role_id)])[0]


def _permissions_to_store(actor: User, chosen: set[Permission]) -> list[str]:
    """What a role will hold: the chosen permissions plus whatever they need to be of any use."""
    complete = with_required(chosen)
    # One the person chose comes before one that was only added because another needs it.
    beyond_own = sorted((p for p in complete if not actor.can(p)), key=lambda p: (p not in chosen, p.value))
    if beyond_own:
        # Named by its label, the words the person sees beside the tick box, not by its code.
        raise ForbiddenError(
            f"{_NOT_HELD} ({DESCRIPTIONS[beyond_own[0]][1]}).",
            code="permission_above_own",
            field="permissions",
        )
    return sorted(p.value for p in complete)


@roles.post(
    "",
    response_model=RoleRead,
    status_code=201,
    dependencies=[require(Permission.ROLES_MANAGE)],
    operation_id="create_role",
)
def create_role(payload: RoleCreate, session: TenantSession, actor: CurrentUser) -> Any:
    role = Role(name=payload.name, permissions=_permissions_to_store(actor, payload.permissions))
    session.add(role)
    session.flush()
    return _roles_out(session, actor, [role])[0]


@roles.patch(
    "/{role_id}",
    response_model=RoleRead,
    dependencies=[require(Permission.ROLES_MANAGE)],
    operation_id="update_role",
)
def update_role(role_id: UUID, payload: RoleUpdate, session: TenantSession, actor: CurrentUser) -> Any:
    role = get_or_404(session, Role, role_id)
    if (lock := _role_lock(actor, role)) is not None:
        raise lock
    changes = payload.model_dump(exclude_unset=True)
    reject_nulls(Role, changes)
    if "name" in changes:
        role.name = changes["name"]
    if payload.permissions is not None:
        role.permissions = _permissions_to_store(actor, payload.permissions)
    session.flush()
    session.refresh(role)
    return _roles_out(session, actor, [role])[0]


@roles.delete(
    "/{role_id}",
    status_code=204,
    dependencies=[require(Permission.ROLES_MANAGE)],
    operation_id="delete_role",
)
def delete_role(role_id: UUID, session: TenantSession, actor: CurrentUser) -> None:
    """Remove a role nobody holds. The Administrator role stays."""
    role = get_or_404(session, Role, role_id)
    holders = _role_counts(session, [role.id]).get(role.id, 0)
    if (keep := _role_keep(actor, role, holders)) is not None:
        raise keep
    session.delete(role)
    session.flush()
