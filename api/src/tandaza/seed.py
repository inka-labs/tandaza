"""Demo company with synthetic data: invented outlets, products and people around Nairobi.

Everything goes through the same services the API uses, as the API's database role, so the demo data
obeys the same rules as real data. Seeded random numbers make every run produce the same company.
"""

import random
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from tandaza.core.security import hash_password
from tandaza.modules.accounts import service as accounts
from tandaza.modules.accounts.models import PaymentMethod
from tandaza.modules.accounts.schemas import AllocationInput, PaymentCreate
from tandaza.modules.catalog.models import PriceList, PriceListItem, Product, ProductCategory, ProductUnit
from tandaza.modules.customers.models import Channel, Customer, CustomerCategory
from tandaza.modules.geography.models import Region, Route, Territory
from tandaza.modules.inventory import service as inventory
from tandaza.modules.inventory.models import StockEntryType, Warehouse, WarehouseKind
from tandaza.modules.org.models import Role, User
from tandaza.modules.org.service import create_tenant
from tandaza.modules.sales import service as sales
from tandaza.modules.sales.schemas import OrderCreate, OrderLineInput

DEMO_SLUG = "demo"

# (category, sku, name, packet price, packets per carton, carton price)
PRODUCTS = [
    ("Tea", "TEA-BLK-100", "Highland Black Tea 100g", "62.00", 48, "2880.00"),
    ("Tea", "TEA-BLK-250", "Highland Black Tea 250g", "145.00", 24, "3360.00"),
    ("Tea", "TEA-BAG-025", "Highland Tea Bags 25s", "98.00", 24, "2256.00"),
    ("Tea", "TEA-BAG-100", "Highland Tea Bags 100s", "340.00", 12, "3960.00"),
    ("Tea", "TEA-GRN-025", "Savanna Green Tea 25s", "165.00", 24, "3840.00"),
    ("Infusions", "INF-GIN-025", "Savanna Ginger Infusion 25s", "175.00", 24, "4080.00"),
    ("Infusions", "INF-HIB-025", "Savanna Hibiscus Infusion 25s", "175.00", 24, "4080.00"),
    ("Coffee", "COF-INS-050", "Rift Instant Coffee 50g", "210.00", 24, "4920.00"),
    ("Coffee", "COF-INS-100", "Rift Instant Coffee 100g", "395.00", 12, "4620.00"),
    ("Cocoa", "COC-DRK-200", "Coast Drinking Chocolate 200g", "280.00", 12, "3264.00"),
]

# (region, territory, route, centre latitude, centre longitude)
ROUTES = [
    ("Nairobi", "Westlands", "Parklands", -1.2630, 36.8170),
    ("Nairobi", "Westlands", "Kangemi", -1.2660, 36.7480),
    ("Nairobi", "Eastlands", "Buruburu", -1.2860, 36.8790),
    ("Nairobi", "Eastlands", "Umoja", -1.2830, 36.8960),
    ("Kiambu", "Thika Road", "Ruiru", -1.1460, 36.9610),
    ("Kiambu", "Thika Road", "Juja", -1.1010, 37.0140),
]

OUTLET_FIRST = [
    "Baraka",
    "Upendo",
    "Neema",
    "Jamii",
    "Tumaini",
    "Furaha",
    "Amani",
    "Zawadi",
    "Imani",
    "Faraja",
]
OUTLET_KIND = [
    ("Mini Mart", Channel.GENERAL_TRADE, "20000"),
    ("Kiosk", Channel.GENERAL_TRADE, "0"),
    ("Wholesalers", Channel.WHOLESALE, "150000"),
    ("Supermarket", Channel.MODERN_TRADE, "300000"),
    ("Cafe", Channel.HORECA, "30000"),
]

# (role, email, full name)
STAFF = [
    ("Supervisor", "supervisor@demo.example.com", "Achieng Otieno"),
    ("Sales Rep", "rep1@demo.example.com", "Kamau Njoroge"),
    ("Sales Rep", "rep2@demo.example.com", "Mwende Mutua"),
    ("Accountant", "accounts@demo.example.com", "Hassan Abdi"),
    ("Storekeeper", "stores@demo.example.com", "Chebet Koech"),
]


def seed_demo(session: Session, password: str, *, now: datetime | None = None) -> dict[str, int]:
    """Create the demo company. Every demo user gets `password`. Returns what was created.

    Its two weeks of history end the day before `now`, which is the present unless a test says otherwise.
    """
    rng = random.Random(2026)  # noqa: S311  (demo data, not security)
    now = now or datetime.now(UTC)

    create_tenant(
        session,
        slug=DEMO_SLUG,
        name="Demo Distributors Ltd",
        admin_email="admin@demo.example.com",
        admin_name="Demo Admin",
        admin_password=password,
    )

    # People
    roles = {role.name: role for role in session.scalars(select(Role))}
    password_hash = hash_password(password)
    staff = {
        email: User(email=email, full_name=name, password_hash=password_hash, role=roles[role])
        for role, email, name in STAFF
    }
    session.add_all(staff.values())
    session.flush()
    reps = [staff["rep1@demo.example.com"], staff["rep2@demo.example.com"]]

    # Products and prices
    price_list = PriceList(name="Standard", is_default=True)
    session.add(price_list)
    categories: dict[str, ProductCategory] = {}
    packs: list[tuple[Product, ProductUnit, ProductUnit]] = []
    for category, sku, name, packet_price, per_carton, carton_price in PRODUCTS:
        if category not in categories:
            categories[category] = ProductCategory(name=category)
            session.add(categories[category])
            session.flush()
        packet = ProductUnit(name="Packet", factor=Decimal(1))
        carton = ProductUnit(name="Carton", factor=Decimal(per_carton))
        product = Product(sku=sku, name=name, category_id=categories[category].id, units=[packet, carton])
        session.add(product)
        session.flush()
        session.add_all(
            [
                PriceListItem(
                    price_list_id=price_list.id, product_unit_id=packet.id, price=Decimal(packet_price)
                ),
                PriceListItem(
                    price_list_id=price_list.id, product_unit_id=carton.id, price=Decimal(carton_price)
                ),
            ]
        )
        packs.append((product, packet, carton))
    session.flush()

    # Places and customers
    regions: dict[str, Region] = {}
    territories: dict[str, Territory] = {}
    outlet_categories = {kind: CustomerCategory(name=kind) for kind, _, _ in OUTLET_KIND}
    session.add_all(outlet_categories.values())
    session.flush()
    customers_by_rep: dict[int, list[Customer]] = {0: [], 1: []}
    number = 0
    for index, (region_name, territory_name, route_name, lat, lon) in enumerate(ROUTES):
        if region_name not in regions:
            regions[region_name] = Region(name=region_name)
            session.add(regions[region_name])
            session.flush()
        if territory_name not in territories:
            territories[territory_name] = Territory(region_id=regions[region_name].id, name=territory_name)
            session.add(territories[territory_name])
            session.flush()
        rep_index = index % 2
        route = Route(
            territory_id=territories[territory_name].id, name=route_name, assigned_user_id=reps[rep_index].id
        )
        session.add(route)
        session.flush()
        for first in rng.sample(OUTLET_FIRST, 6):
            kind, channel, credit = rng.choice(OUTLET_KIND)
            number += 1
            customer = Customer(
                code=f"C{number:04d}",
                name=f"{first} {kind} {route_name}",
                channel=channel,
                category_id=outlet_categories[kind].id,
                route_id=route.id,
                phone=f"+2547{rng.randrange(10_000_000, 99_999_999)}",
                latitude=Decimal(f"{lat + rng.uniform(-0.012, 0.012):.6f}"),
                longitude=Decimal(f"{lon + rng.uniform(-0.012, 0.012):.6f}"),
                credit_limit=Decimal(credit),
            )
            session.add(customer)
            customers_by_rep[rep_index].append(customer)
    session.flush()

    # Stock: one delivery into the main store two weeks ago. Vans are loaded from it each morning.
    store = Warehouse(code="MAIN", name="Main store")
    vans = [
        Warehouse(code=f"VAN{i + 1}", name=f"Van {i + 1}", kind=WarehouseKind.VAN, assigned_user_id=rep.id)
        for i, rep in enumerate(reps)
    ]
    session.add_all([store, *vans])
    session.flush()
    keeper = staff["stores@demo.example.com"]
    inventory.post_entries(
        session,
        warehouse_id=store.id,
        quantities={product.id: 150 * carton.factor for product, _, carton in packs},
        entry_type=StockEntryType.RECEIPT,
        user_id=keeper.id,
        reference_type="manual",
        reference_id=uuid.uuid7(),
        note="Opening delivery",
        occurred_at=now - timedelta(days=14),
    )
    van_target = {product.id: 15 * carton.factor for product, _, carton in packs}

    def load_van(van: Warehouse, when: datetime) -> None:
        """Top the van back up to 15 cartons of everything, as a storekeeper does before a round."""
        have = inventory.on_hand(session, van.id, van_target.keys())
        needed = {pid: target - have.get(pid, Decimal(0)) for pid, target in van_target.items()}
        needed = {pid: quantity for pid, quantity in needed.items() if quantity > 0}
        if needed:
            inventory.transfer(
                session,
                from_warehouse_id=store.id,
                to_warehouse_id=van.id,
                quantities=needed,
                user_id=keeper.id,
                transfer_id=uuid.uuid7(),
                note="Morning van loading",
                occurred_at=when,
            )

    # Two weeks of van sales, most of them paid, some part-paid, some still owing
    orders = payments = 0
    accountant = staff["accounts@demo.example.com"]
    for day in range(13, 0, -1):
        morning = (now - timedelta(days=day)).replace(hour=4, minute=0)  # 07:00 in Nairobi
        for rep_index, rep in enumerate(reps):
            load_van(vans[rep_index], morning)
            for customer in rng.sample(customers_by_rep[rep_index], 4):
                when = morning + timedelta(minutes=rng.randrange(60, 540))
                lines = [
                    OrderLineInput(
                        product_unit_id=(carton if rng.random() < 0.35 else packet).id,
                        quantity=Decimal(rng.randint(1, 3)),
                    )
                    for _, packet, carton in rng.sample(packs, rng.randint(1, 4))
                ]
                order, _ = sales.create_order(
                    session,
                    rep,
                    OrderCreate(
                        customer_id=customer.id,
                        warehouse_id=vans[rep_index].id,
                        lines=lines,
                        ordered_at=when,
                        confirm=True,
                    ),
                )
                orders += 1
                outcome = rng.random()
                if outcome < 0.15:
                    continue  # still owing
                amount = order.total if outcome < 0.8 else (order.total / 2).quantize(Decimal("1"))
                mpesa = rng.random() < 0.6
                payment, _ = accounts.create_payment(
                    session,
                    rep,
                    PaymentCreate(
                        customer_id=customer.id,
                        amount=amount,
                        method=PaymentMethod.MPESA if mpesa else PaymentMethod.CASH,
                        reference=_mpesa_code(rng) if mpesa else None,
                        allocations=[AllocationInput(order_id=order.id, amount=amount)],
                        received_at=when + timedelta(minutes=10),
                    ),
                )
                payments += 1
                if day > 2:  # recent ones are still waiting for accounts
                    accounts.review_payment(session, accountant, payment, approve=True, note=None)

    return {
        "users": len(STAFF) + 1,
        "products": len(PRODUCTS),
        "customers": number,
        "orders": orders,
        "payments": payments,
    }


def _mpesa_code(rng: random.Random) -> str:
    return "".join(rng.choice("ABCDEFGHJKLMNPQRSTUVWXYZ0123456789") for _ in range(10))
