"""
Idempotent demo bootstrap for stateless preview/demo environments (e.g. Vercel
when no external DATABASE_URL is attached yet).

Never runs when PostgreSQL is configured or during unit tests.
"""

import logging
import os
import threading
from datetime import timedelta
from decimal import Decimal

logger = logging.getLogger(__name__)
_BOOTSTRAPPED = False
_LOCK = threading.Lock()


def ensure_demo_database():
    global _BOOTSTRAPPED
    if _BOOTSTRAPPED:
        return

    from django.conf import settings
    if not getattr(settings, 'DEMO_SQLITE_MODE', False):
        _BOOTSTRAPPED = True
        return

    with _LOCK:
        if _BOOTSTRAPPED:
            return
        db_path = settings.DATABASES['default']['NAME']
        already_exists = os.path.exists(db_path) and os.path.getsize(db_path) > 0

        from django.contrib.auth import get_user_model
        from django.core.management import call_command
        from django.utils import timezone
        from orders.models import Invoice, Order, OrderItem
        from products.models import Sneaker

        if not already_exists:
            logger.info('Bootstrapping SoleVault demo SQLite database at %s', db_path)
            call_command('migrate', interactive=False, verbosity=0)

        if Sneaker.objects.count() == 0:
            fixture_path = str(settings.BASE_DIR / 'products' / 'fixtures' / 'products_seed.json')
            if os.path.exists(fixture_path):
                call_command('loaddata', fixture_path, verbosity=0)

            # Remove any broken test image references not bundled in media/
            from products.models import SneakerImage
            for img in SneakerImage.objects.all():
                rel = str(img.image.name or '').strip()
                if rel and not (settings.MEDIA_ROOT / rel).exists():
                    img.delete()

        User = get_user_model()
        demo_accounts = [
            ('customer@test.com', 'democustomer', 'Alex', 'Rivera', 'customer', 'TR-DEMO-1001', '15 Vault Avenue, Istanbul'),
            ('product@test.com', 'prodmgr', 'Deniz', 'Kaya', 'product_manager', '', ''),
            ('sales@test.com', 'salesmgr', 'Mert', 'Yilmaz', 'sales_manager', '', ''),
        ]
        users = {}
        for email, username, first, last, role, tax_id, addr in demo_accounts:
            user, created = User.objects.get_or_create(
                email=email,
                defaults={
                    'username': username,
                    'first_name': first,
                    'last_name': last,
                    'role': role,
                    'tax_id': tax_id,
                    'home_address': addr,
                    'is_active': True,
                },
            )
            if created:
                user.set_password('TestPass123!')
                user.save(update_fields=['password'])
            users[role] = user

        # Seed sample reviews & orders so detail pages and Sales Console analytics shine immediately
        try:
            from products.models import Review
            if Review.objects.count() == 0:
                call_command('seed_sneaker_reviews', verbosity=0)
        except Exception:
            logger.exception('Demo review seeding skipped.')

        if Order.objects.count() == 0:
            customer = users['customer']
            sneakers = list(
                Sneaker.objects.filter(is_active=True, price__isnull=False)
                .prefetch_related('sizes')
                .order_by('-popularity_score')[:6]
            )
            now = timezone.now()
            scenarios = [
                ('delivered', 22, 20, 'INV-DEMO1001', 'TRK-SV-1001'),
                ('delivered', 14, 12, 'INV-DEMO1002', 'TRK-SV-1002'),
                ('delivered', 6, 4, 'INV-DEMO1003', 'TRK-SV-1003'),
                ('in_transit', 3, None, 'INV-DEMO1004', 'TRK-SV-1004'),
                ('processing', 1, None, 'INV-DEMO1005', ''),
            ]
            for idx, (st, created_ago, delivered_ago, inv_no, trk) in enumerate(scenarios):
                if idx >= len(sneakers):
                    break
                snk = sneakers[idx]
                sz = snk.sizes.first()
                if not sz:
                    continue
                unit = snk.discounted_price if snk.discounted_price is not None else snk.price
                qty = 2 if idx in (0, 2) else 1
                total = Decimal(str(unit)) * qty
                order = Order.objects.create(
                    customer=customer,
                    status=st,
                    total_price=total,
                    delivery_address=customer.home_address,
                    credit_card_last4='4242',
                    tracking_number=trk,
                    is_completed=(st == 'delivered'),
                    delivered_at=(now - timedelta(days=delivered_ago)) if delivered_ago else None,
                    dispatched_at=(now - timedelta(days=max(1, created_ago - 1))) if st in ('delivered', 'in_transit') else None,
                )
                Order.objects.filter(pk=order.pk).update(created_at=now - timedelta(days=created_ago))
                OrderItem.objects.create(
                    order=order,
                    sneaker=snk,
                    size=sz,
                    quantity=qty,
                    unit_price=unit,
                )
                inv = Invoice.objects.create(order=order, invoice_number=inv_no)
                Invoice.objects.filter(pk=inv.pk).update(issued_at=now - timedelta(days=created_ago))

        _BOOTSTRAPPED = True
