"""Keeps the demo company trading up to the present, so its front page has a day on it whenever it is opened.

`seed-demo` builds two weeks of history that ends the day before it was run. This fills in every day
since the last sale and then today as far as the clock has got: vans loaded in the morning, sales
through the day, payments, and accounts working through them, with one payment rejected and a few
orders left as drafts.

It can be run as often as you like. Each day's trading is planned from the date alone, and every order,
payment and van loading has an id made from that plan, so a second run finds what the first one wrote
and only adds what has happened on the clock since. All of it is synthetic.
"""

import random
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tandaza.core.db import set_tenant
from tandaza.core.errors import DomainError
from tandaza.modules.accounts import service as accounts
from tandaza.modules.accounts.models import Payment, PaymentMethod, PaymentStatus
from tandaza.modules.accounts.schemas import AllocationInput, PaymentCreate
from tandaza.modules.catalog.models import Product, ProductUnit
from tandaza.modules.customers.models import Customer
from tandaza.modules.geography.models import Route
from tandaza.modules.inventory import service as inventory
from tandaza.modules.inventory.models import StockEntry, Warehouse, WarehouseKind
from tandaza.modules.org.models import Tenant, User
from tandaza.modules.sales import service as sales
from tandaza.modules.sales.models import Order
from tandaza.modules.sales.schemas import OrderCreate, OrderLineInput
from tandaza.seed import DEMO_SLUG

# Ids are made from this and a name such as "2026-12-25 order 1 4", so a plan always gives the same ids.
_NAMESPACE = uuid.UUID("6f0c1a52-7d0e-5b7a-9a41-3d5a8c2e7b10")

LOADING = time(7, 10)  # when the storekeeper tops the vans up
FIRST_SALE, LAST_SALE = 8 * 60, 17 * 60 + 30  # minutes after midnight, where the company is
VAN_CARTONS = 15  # each van leaves with this many cartons of every product
CATCH_UP_DAYS = 30  # never fill in more than this many missed days
REVIEW_AFTER = timedelta(minutes=90)  # accounts get to a payment about this long after it is collected
REJECTION = "M-Pesa code not found on the statement."


@dataclass
class _Sale:
    """One planned sale and what becomes of it."""

    key: str
    rep: int
    minute: int
    customer: int
    lines: list[tuple[int, bool, int]]  # (product index, by the carton, how many)
    draft: bool = False
    paid: Decimal | None = None  # share of the total paid: 1, 0.5, or None for a sale on credit
    pay_after: int = 10  # minutes
    mpesa: bool = True
    code: str = ""
    review: float = 0.0  # compared with a threshold to decide whether accounts have confirmed it
    reject: bool = False


@dataclass
class _Demo:
    zone: ZoneInfo
    reps: list[User]
    vans: list[Warehouse]
    store: Warehouse
    keeper: User
    accountant: User
    customers: list[list[Customer]]  # per rep
    packs: list[tuple[Product, ProductUnit, ProductUnit]]  # product, its packet, its carton
    added: dict[str, int] = field(
        default_factory=lambda: {"days": 0, "van loadings": 0, "orders": 0, "payments": 0}
    )


def _id(name: str) -> uuid.UUID:
    return uuid.uuid5(_NAMESPACE, name)


def _code(rng: random.Random) -> str:
    return "".join(rng.choice("ABCDEFGHJKLMNPQRSTUVWXYZ0123456789") for _ in range(10))


def _plan(day: date, demo: _Demo, *, is_today: bool) -> list[_Sale]:
    """The day's sales, decided by the date alone so that every run plans the same day."""
    rng = random.Random(day.toordinal())  # noqa: S311  (demo data, not security)
    plan: list[_Sale] = []
    for rep in range(len(demo.reps)):
        outlets = demo.customers[rep]
        count = rng.randint(9, 13)
        for number, minute in enumerate(sorted(rng.randrange(FIRST_SALE, LAST_SALE) for _ in range(count))):
            products = rng.sample(range(len(demo.packs)), rng.randint(1, 4))
            outcome = rng.random()
            plan.append(
                _Sale(
                    key=f"{day} order {rep} {number}",
                    rep=rep,
                    minute=minute,
                    customer=rng.randrange(len(outlets)),
                    lines=[(index, rng.random() < 0.35, rng.randint(1, 3)) for index in products],
                    draft=rng.random() < 0.07,
                    paid=None if outcome < 0.18 else Decimal(1) if outcome < 0.82 else Decimal("0.5"),
                    pay_after=rng.randint(4, 15),
                    mpesa=rng.random() < 0.6,
                    code=_code(rng),
                    review=rng.random(),
                )
            )
    if is_today:
        # A strong morning on the second van: three outlets buy two lines by the carton, which leaves
        # the van nearly out of both by midday. That is what the front page's yellow row is for.
        for number, (minute, first, second) in enumerate(
            [(9 * 60 + 40, 5, 4), (10 * 60 + 55, 4, 5), (12 * 60 + 20, 4, 4)]
        ):
            plan.append(
                _Sale(
                    key=f"{day} cartons {number}",
                    rep=1,
                    minute=minute,
                    customer=rng.randrange(len(demo.customers[1])),
                    lines=[(0, True, first), (2, True, second)],
                    paid=Decimal(1),
                    pay_after=8,
                    mpesa=number != 1,
                    code=_code(rng),
                    review=rng.random(),
                )
            )
        # One of the first rep's M-Pesa payments from mid-morning on does not match the statement.
        for sale in sorted(plan, key=lambda one: one.minute):
            if (
                sale.rep == 0
                and sale.mpesa
                and sale.paid is not None
                and not sale.draft
                and sale.minute >= 10 * 60
            ):
                sale.reject = True
                break
    return sorted(plan, key=lambda one: (one.minute, one.key))


def _load_vans(session: Session, demo: _Demo, day: date, when: datetime) -> None:
    """Top each van back up to its full load, as the storekeeper does before the round."""
    target = {product.id: VAN_CARTONS * carton.factor for product, _, carton in demo.packs}
    for number, van in enumerate(demo.vans):
        transfer_id = _id(f"{day} loading {number}")
        done = session.scalar(select(StockEntry.id).where(StockEntry.reference_id == transfer_id).limit(1))
        if done is not None:
            continue
        have = inventory.on_hand(session, van.id, target.keys())
        in_store = inventory.on_hand(session, demo.store.id, target.keys())
        needed = {
            product_id: min(full - have.get(product_id, Decimal(0)), in_store.get(product_id, Decimal(0)))
            for product_id, full in target.items()
        }
        needed = {product_id: quantity for product_id, quantity in needed.items() if quantity > 0}
        if needed:
            inventory.transfer(
                session,
                from_warehouse_id=demo.store.id,
                to_warehouse_id=van.id,
                quantities=needed,
                user_id=demo.keeper.id,
                transfer_id=transfer_id,
                note="Morning van loading",
                occurred_at=when,
            )
            demo.added["van loadings"] += 1


def _trade(session: Session, demo: _Demo, day: date, now: datetime) -> None:
    """Carry out the day's plan as far as `now`. What an earlier run already wrote is left as it is."""
    midnight = datetime.combine(day, time(0), demo.zone)
    is_today = day == now.astimezone(demo.zone).date()
    loading = datetime.combine(day, LOADING, demo.zone).astimezone(UTC)
    if loading <= now:
        _load_vans(session, demo, day, loading)

    for sale in _plan(day, demo, is_today=is_today):
        sold_at = (midnight + timedelta(minutes=sale.minute)).astimezone(UTC)
        if sold_at > now:
            break
        rep, van, customer = demo.reps[sale.rep], demo.vans[sale.rep], demo.customers[sale.rep][sale.customer]
        lines = [
            OrderLineInput(
                product_unit_id=(demo.packs[index][2] if by_carton else demo.packs[index][1]).id,
                quantity=Decimal(quantity),
            )
            for index, by_carton, quantity in sale.lines
        ]
        try:
            # A savepoint, so a sale the van cannot cover is dropped without undoing the rest of the day.
            with session.begin_nested():
                order, created = sales.create_order(
                    session,
                    rep,
                    OrderCreate(
                        id=_id(sale.key),
                        customer_id=customer.id,
                        warehouse_id=van.id,
                        lines=lines,
                        ordered_at=sold_at,
                        confirm=not sale.draft,
                    ),
                )
        except DomainError:
            continue
        demo.added["orders"] += created
        if sale.draft or sale.paid is None:
            continue

        paid_at = sold_at + timedelta(minutes=sale.pay_after)
        if paid_at > now:
            continue
        amount = (order.total * sale.paid).quantize(Decimal("0.01"))
        payment, created = accounts.create_payment(
            session,
            rep,
            PaymentCreate(
                id=_id(f"{sale.key} payment"),
                customer_id=customer.id,
                amount=amount,
                method=PaymentMethod.MPESA if sale.mpesa else PaymentMethod.CASH,
                reference=sale.code if sale.mpesa else None,
                allocations=[AllocationInput(order_id=order.id, amount=amount)],
                received_at=paid_at,
            ),
        )
        demo.added["payments"] += created
        if payment.status != PaymentStatus.PENDING or paid_at + REVIEW_AFTER > now:
            continue
        if sale.reject:
            accounts.review_payment(session, demo.accountant, payment, approve=False, note=REJECTION)
        elif sale.review < (0.7 if is_today else 0.96):
            # Accounts work through most of a day's payments; a few are still waiting days later.
            accounts.review_payment(session, demo.accountant, payment, approve=True, note=None)


def seed_today(session: Session, *, now: datetime | None = None) -> dict[str, int] | None:
    """Bring the demo company's trading up to now. Returns what was added, or None if there is no demo.

    `now` is the present unless a test says otherwise; it may not be later than the real present,
    because the API refuses documents dated in the future.
    """
    tenant = session.scalar(select(Tenant).where(Tenant.slug == DEMO_SLUG))
    if tenant is None:
        return None
    set_tenant(session, tenant.id)
    zone = ZoneInfo(tenant.timezone)
    now = now or datetime.now(UTC)
    today = now.astimezone(zone).date()

    people = {user.email: user for user in session.scalars(select(User))}
    reps = [people["rep1@demo.example.com"], people["rep2@demo.example.com"]]
    vans = [
        session.scalars(
            select(Warehouse).where(Warehouse.kind == WarehouseKind.VAN, Warehouse.assigned_user_id == rep.id)
        ).one()
        for rep in reps
    ]
    packs: list[tuple[Product, ProductUnit, ProductUnit]] = []
    for product in session.scalars(select(Product).order_by(Product.sku)):
        units = sorted(product.units, key=lambda unit: unit.factor)
        packs.append((product, units[0], units[-1]))
    demo = _Demo(
        zone=zone,
        reps=reps,
        vans=vans,
        store=session.scalars(select(Warehouse).where(Warehouse.code == "MAIN")).one(),
        keeper=people["stores@demo.example.com"],
        accountant=people["accounts@demo.example.com"],
        customers=[
            list(
                session.scalars(
                    select(Customer)
                    .join(Route, Route.id == Customer.route_id)
                    .where(Route.assigned_user_id == rep.id, Customer.is_active)
                    .order_by(Customer.code)
                )
            )
            for rep in reps
        ],
        packs=packs,
    )

    # Every day after the last one that has sales, up to today. A day this module traded is gone over
    # again, to add what has happened on the clock since the last run; a day `seed-demo` made is left
    # alone, because its sales were not made from a plan and would be added a second time.
    last_sale = session.scalar(select(func.max(Order.ordered_at)))
    last_day = last_sale.astimezone(zone).date() if last_sale else today - timedelta(days=1)
    planned = session.scalar(
        select(StockEntry.id).where(StockEntry.reference_id == _id(f"{last_day} loading 0")).limit(1)
    )
    day = max(
        last_day if planned is not None else last_day + timedelta(days=1),
        today - timedelta(days=CATCH_UP_DAYS),
    )
    while day <= today:
        before = dict(demo.added)
        _trade(session, demo, day, now)
        if demo.added != before:
            demo.added["days"] += 1
        day += timedelta(days=1)

    # Accounts also catch up on older payments that have waited more than two days.
    stale = session.scalars(
        select(Payment).where(
            Payment.status == PaymentStatus.PENDING, Payment.received_at < now - timedelta(days=2)
        )
    ).all()
    for payment in stale:
        if payment.id.int % 12:  # leave about one in twelve waiting, as happens
            accounts.review_payment(session, demo.accountant, payment, approve=True, note=None)
    return demo.added
