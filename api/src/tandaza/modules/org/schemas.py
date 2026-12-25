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


class LoginRequest(Schema):
    tenant: TenantSlug = Field(description="The company's short name, e.g. 'demo'")
    email: Email
    password: str = Field(min_length=1, max_length=128)


class TokenResponse(ReadSchema):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105  (the scheme's name, not a secret)
    expires_in: int = Field(description="Seconds until the token expires")


class TenantRead(ReadSchema):
    id: UUID
    slug: str
    name: str


class RoleRead(ReadSchema):
    id: UUID
    name: str
    permissions: list[Permission]


class RoleCreate(Schema):
    name: Name
    permissions: set[Permission]


class RoleUpdate(Schema):
    name: Name | None = None
    permissions: set[Permission] | None = None


class UserRead(ReadSchema):
    id: UUID
    email: str
    full_name: str
    phone: str | None
    role_id: UUID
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
