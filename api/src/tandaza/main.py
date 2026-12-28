"""The API application. Run with `make api`; interactive docs are at /docs."""

from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from tandaza import __version__, models  # noqa: F401  (registers every table)
from tandaza.core.crud import known_query_only
from tandaza.core.db import get_engine
from tandaza.core.errors import ERROR_RESPONSES, install_error_handlers
from tandaza.modules.accounts.router import balances, payments
from tandaza.modules.catalog.router import router as catalog
from tandaza.modules.customers.router import router as customers
from tandaza.modules.geography.router import router as geography
from tandaza.modules.inventory.router import router as inventory
from tandaza.modules.org.router import auth, people, roles, users
from tandaza.modules.overview.router import router as overview
from tandaza.modules.sales.router import router as orders

API_PREFIX = "/api/v1"


def create_app() -> FastAPI:
    app = FastAPI(
        title="Tandaza API",
        version=__version__,
        summary="Route-to-market for distributors: field sales, van stock and collections.",
        description=(
            "Sign in with `POST /api/v1/auth/login` and send the token as `Authorization: Bearer <token>`. "
            "Every other route works inside the signed-in user's company only. "
            "Money and quantities are decimal strings, in requests and in responses. "
            "Every error has the body {code, detail, fields}."
        ),
    )
    install_error_handlers(app)
    routers = (
        auth,
        overview,
        users,
        people,
        roles,
        geography,
        customers,
        catalog,
        inventory,
        orders,
        payments,
        balances,
    )
    for router in routers:
        app.include_router(
            router, prefix=API_PREFIX, responses=ERROR_RESPONSES, dependencies=[Depends(known_query_only)]
        )

    @app.get("/health", tags=["health"], operation_id="health")
    def health() -> JSONResponse:
        """200 when the API can reach its database, 503 when it cannot."""
        try:
            with get_engine().connect() as connection:
                connection.execute(text("SELECT 1"))
        except SQLAlchemyError:
            return JSONResponse(status_code=503, content={"status": "database unavailable"})
        return JSONResponse(content={"status": "ok", "version": __version__})

    return app


app = create_app()
