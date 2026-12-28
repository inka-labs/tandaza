from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, EmailStr, Field

from tandaza.core.permissions import Permission
from tandaza.core.schemas import Name, ReadSchema, Schema

TenantSlug = Annotated[str, Field(min_length=3, max_length=63, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")]
Email = Annotated[EmailStr, AfterValidator(str.lower)]
# Length is the only rule: long passphrases beat composition rules.
Password = Annotated[str, Field(min_length=10, max_length=128)]
Phone = Annotated[str, Field(min_length=7, max_length=30, pattern=r"^\+?[0-9 ()-]+$")]
RoleName = Annotated[str, Field(min_length=1, max_length=100)]


# --- small views of a record, embedded in other records so a list can show a name beside an id --------


class RoleRef(ReadSchema):
    id: UUID
    name: str


class UserRef(ReadSchema):
    id: UUID
    full_name: str


# --- signing in ---------------------------------------------------------------------------------------


class LoginRequest(Schema):
    tenant: TenantSlug = Field(description="The company's short name, e.g. 'demo'")
    email: Email
    password: str = Field(min_length=1, max_length=128)
    keep: Literal["cookie", "body"] = Field(
        default="cookie",
        description=(
            "Where the refresh token goes. 'cookie' (browsers): an http-only cookie that scripts cannot "
            "read. 'body' (phone apps): returned once in the response, to keep in the device's secure "
            "storage."
        ),
    )


class TokenResponse(ReadSchema):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105  (the scheme's name, not a secret)
    expires_in: int = Field(description="Seconds until the access token expires")
    refresh_token: str | None = Field(
        default=None, description="Present only when the token is kept in the body"
    )


class RefreshRequest(Schema):
    refresh_token: str | None = Field(
        default=None, max_length=300, description="Leave out in a browser: the cookie is used."
    )


class ChangePasswordRequest(Schema):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: Password


class TenantRead(ReadSchema):
    id: UUID
    slug: str
    name: str
    timezone: str = Field(description="IANA name; days in filters and reports follow it")
    currency: str = Field(description="ISO 4217 code of the company's one currency")


# --- roles and users ----------------------------------------------------------------------------------


class RoleRead(ReadSchema):
    id: UUID
    name: str
    permissions: list[Permission]
    assignable: bool = Field(
        description="The signed-in person's role holds everything in this one, so they may give it"
    )
    locked: str | None = Field(
        description="Why the signed-in person cannot change this role, as a sentence to show them; "
        "null when nothing about the role itself stops them. Whether their own role lets them change "
        "roles at all (roles.manage) is a separate matter, which a client checks for itself."
    )
    cannot_remove: str | None = Field(
        description="Why the signed-in person cannot remove this role, as a sentence to show them; "
        "null when nothing about the role itself stops them. Whether their own role lets them remove "
        "roles at all (roles.manage) is a separate matter, which a client checks for itself."
    )
    users: int = Field(description="How many users hold this role, active or not")


class RoleCreate(Schema):
    name: RoleName
    permissions: set[Permission]


class RoleUpdate(Schema):
    name: RoleName | None = None
    permissions: set[Permission] | None = None


class PermissionInfo(ReadSchema):
    """One permission, described for the screen where a role is edited."""

    code: Permission
    group: str
    label: str
    description: str
    requires: list[Permission] = Field(description="Other permissions this one is useless without")
    locked: str | None = Field(
        description="Why the signed-in person cannot put this permission in a role, as a sentence to "
        "show them; null when they hold it themselves. Saving a role is refused in the same words, with "
        "the permission's label after them."
    )


class UserRead(ReadSchema):
    id: UUID
    email: str
    full_name: str
    phone: str | None
    role_id: UUID
    role: RoleRef
    is_active: bool
    editable: bool = Field(description="The signed-in person may change this user")
    locked: str | None = Field(
        description="Why the signed-in person cannot change this user, as a sentence to show them; "
        "null when nothing about the user stops them. It does not cover what nobody may do to their "
        "own account (change its role, switch it off), nor whether their role lets them change users "
        "at all (users.manage, which `editable` takes in)."
    )


class Person(ReadSchema):
    """A colleague's name, for pickers and filters. Never carries contact details."""

    id: UUID
    full_name: str
    role: str = Field(description="The name of the person's role")
    is_active: bool


class UserCreate(Schema):
    email: Email
    full_name: Name
    phone: Phone | None = None
    password: Password
    role_id: UUID


class UserUpdate(Schema):
    full_name: Name | None = None
    phone: Phone | None = None
    password: Password | None = None
    role_id: UUID | None = None
    is_active: bool | None = None


class MeUpdate(Schema):
    full_name: Name | None = None
    phone: Phone | None = None


class Me(ReadSchema):
    user: UserRead
    role: RoleRead
    tenant: TenantRead


class NavItem(ReadSchema):
    key: str
    label: str
    path: str


class NavSection(ReadSchema):
    key: str
    label: str
    items: list[NavItem]
