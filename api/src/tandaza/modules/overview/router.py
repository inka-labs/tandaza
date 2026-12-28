from typing import Any

from fastapi import APIRouter

from tandaza.core.crud import DayFilter, Limit, Offset
from tandaza.core.deps import CurrentUser, TenantSession
from tandaza.core.permissions import Permission as P
from tandaza.core.schemas import Page
from tandaza.modules.overview import schemas as s
from tandaza.modules.overview import service

router = APIRouter(prefix="/overview", tags=["overview"])


@router.get("", response_model=s.Overview, operation_id="overview")
def overview(session: TenantSession, user: CurrentUser, day: DayFilter = None) -> Any:
    """The home screen for whoever is signed in.

    Any signed-in user may call this. Each part is filled in only if their role allows it and is null
    otherwise, and someone without the view-all permissions gets their own day: their sales, the
    payments they collected, their van. Vans need only the permission to see stock; what each van
    sold is left out for a role that may not see sales.
    """
    day = day or service.today(session, user)
    sees_sales = user.can(P.ORDERS_VIEW)
    return s.Overview(
        day=service.day_figures(session, user, day) if sees_sales and user.can(P.PAYMENTS_VIEW) else None,
        vans=service.vans_on(session, user, day) if user.can(P.INVENTORY_VIEW) else None,
        attention=service.attention(session, user),
    )


@router.get("/book", response_model=Page[s.BookEntry], operation_id="day_book")
def day_book(
    session: TenantSession, user: CurrentUser, day: DayFilter = None, limit: Limit = 50, offset: Offset = 0
) -> Any:
    """The day's documents in one list, newest first: the orders, payments and stock movements the
    signed-in user may see."""
    return service.day_book(session, user, day or service.today(session, user), limit, offset)
