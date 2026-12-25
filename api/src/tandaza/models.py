"""Imports every module's tables, so `Base.metadata` is complete for migrations and tests."""

from tandaza.core.models import Base
from tandaza.modules.accounts import models as accounts
from tandaza.modules.catalog import models as catalog
from tandaza.modules.customers import models as customers
from tandaza.modules.geography import models as geography
from tandaza.modules.inventory import models as inventory
from tandaza.modules.org import models as org
from tandaza.modules.sales import models as sales

__all__ = ["Base", "accounts", "catalog", "customers", "geography", "inventory", "org", "sales"]
