from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from orders.models import Order, OrderItem
from orders.services import get_invoice_pdf_bytes
from products.models import Brand, Category, Sneaker, SneakerSize

User = get_user_model()


class BackendHardeningRegressionTests(APITestCase):
    def setUp(self):
        self.customer = User.objects.create_user(
            email='hardening-customer@test.com',
            username='hardening_customer',
            first_name='Hardening',
            last_name='Buyer',
            password='StrongPassword!99',
            role='customer',
            tax_id='TR-999-001',
            home_address='10 Vault Way, Istanbul',
        )
        self.pm = User.objects.create_user(
            email='hardening-pm@test.com',
            username='hardening_pm',
            first_name='Prod',
            last_name='Mgr',
            password='StrongPassword!99',
            role='product_manager',
        )
        self.sm = User.objects.create_user(
            email='hardening-sm@test.com',
            username='hardening_sm',
            first_name='Sales',
            last_name='Mgr',
            password='StrongPassword!99',
            role='sales_manager',
        )
        self.brand = Brand.objects.create(name='HardeningBrand', slug='hardening-brand')
        self.category = Category.objects.create(name='HardeningCat', slug='hardening-cat')
        self.sneaker = Sneaker.objects.create(
            brand=self.brand,
            category=self.category,
            name='Vault Runner 1',
            model_number='VR-001',
            colorway='Chalk / Ember',
            sku='SKU-VR-001',
            serial_number='SN-VR-001',
            price=Decimal('150.00'),
            cost_price=Decimal('70.00'),
            discount_percentage=Decimal('0.00'),
            is_active=True,
        )
        self.size = SneakerSize.objects.create(
            sneaker=self.sneaker,
            size_system='EU',
            size='42',
            stock=5,
        )
        self.other_sneaker = Sneaker.objects.create(
            brand=self.brand,
            category=self.category,
            name='Vault Runner 2',
            model_number='VR-002',
            colorway='Slate',
            sku='SKU-VR-002',
            serial_number='SN-VR-002',
            price=Decimal('200.00'),
            cost_price=Decimal('90.00'),
            discount_percentage=Decimal('100.00'),
            is_active=True,
        )
        self.other_size = SneakerSize.objects.create(
            sneaker=self.other_sneaker,
            size_system='EU',
            size='43',
            stock=3,
        )

    def test_negative_and_zero_quantity_rejected_without_stock_inflation(self):
        self.client.force_authenticate(self.customer)
        for bad_qty in (-5, 0, 'abc', True):
            res = self.client.post('/api/orders/create/', {
                'delivery_address': '10 Vault Way',
                'credit_card_last4': '4242',
                'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': bad_qty}],
            }, format='json')
            self.assertEqual(res.status_code, 400)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 5)

    def test_mismatched_size_and_sneaker_rejected(self):
        self.client.force_authenticate(self.customer)
        res = self.client.post('/api/orders/create/', {
            'delivery_address': '10 Vault Way',
            'credit_card_last4': '4242',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.other_size.id, 'quantity': 1}],
        }, format='json')
        self.assertEqual(res.status_code, 400)
        self.other_size.refresh_from_db()
        self.assertEqual(self.other_size.stock, 3)

    def test_hundred_percent_discount_charges_zero_not_full_price(self):
        self.client.force_authenticate(self.customer)
        res = self.client.post('/api/orders/create/', {
            'delivery_address': '10 Vault Way',
            'credit_card_last4': '4242',
            'items': [{'sneaker_id': self.other_sneaker.id, 'size_id': self.other_size.id, 'quantity': 1}],
        }, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertEqual(Decimal(res.data['total_price']), Decimal('0.00'))

    def test_inactive_sneaker_cannot_be_ordered_or_viewed_by_customer(self):
        self.sneaker.is_active = False
        self.sneaker.save(update_fields=['is_active'])

        self.client.force_authenticate(self.customer)
        res_order = self.client.post('/api/orders/create/', {
            'delivery_address': '10 Vault Way',
            'credit_card_last4': '4242',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')
        self.assertEqual(res_order.status_code, 400)

        res_detail = self.client.get(f'/api/products/sneakers/{self.sneaker.id}/')
        self.assertEqual(res_detail.status_code, 404)

    def test_duplicate_return_item_ids_cannot_over_return(self):
        order = Order.objects.create(
            customer=self.customer,
            status='delivered',
            is_completed=True,
            delivered_at=timezone.now() - timedelta(days=2),
            total_price=Decimal('150.00'),
            delivery_address='10 Vault Way',
            credit_card_last4='4242',
        )
        item = OrderItem.objects.create(
            order=order,
            sneaker=self.sneaker,
            size=self.size,
            quantity=1,
            unit_price=Decimal('150.00'),
        )
        self.client.force_authenticate(self.customer)
        res = self.client.post(f'/api/orders/{order.id}/returns/', {
            'items': [
                {'order_item_id': item.id, 'quantity': 1},
                {'order_item_id': item.id, 'quantity': 1},
            ]
        }, format='json')
        self.assertEqual(res.status_code, 400)

    def test_cancelled_order_cannot_be_resurrected_by_delivery_update_and_null_notes_safe(self):
        order = Order.objects.create(
            customer=self.customer,
            status='cancelled',
            total_price=Decimal('150.00'),
            delivery_address='10 Vault Way',
            credit_card_last4='4242',
        )
        self.client.force_authenticate(self.pm)
        res = self.client.patch(f'/api/orders/deliveries/{order.id}/', {
            'status': 'delivered',
        }, format='json')
        self.assertEqual(res.status_code, 400)

        active_order = Order.objects.create(
            customer=self.customer,
            status='processing',
            total_price=Decimal('150.00'),
            delivery_address='10 Vault Way',
            credit_card_last4='4242',
        )
        res_null = self.client.patch(f'/api/orders/deliveries/{active_order.id}/', {
            'tracking_number': None,
            'notes': None,
        }, format='json')
        self.assertEqual(res_null.status_code, 200)
        self.assertEqual(res_null.data['tracking_number'], '')

    def test_sales_report_caps_excessive_date_range(self):
        self.client.force_authenticate(self.sm)
        res = self.client.get('/api/orders/reports/sales-summary/?from=2020-01-01&to=2026-12-15')
        self.assertEqual(res.status_code, 400)

    def test_cost_price_hidden_from_public_and_customers_but_visible_to_managers(self):
        anon = self.client.get(f'/api/products/sneakers/{self.sneaker.id}/')
        self.assertNotIn('cost_price', anon.data)

        self.client.force_authenticate(self.customer)
        cust = self.client.get('/api/products/sneakers/')
        self.assertNotIn('cost_price', cust.data['results'][0])

        self.client.force_authenticate(self.sm)
        mgr = self.client.get(f'/api/products/sneakers/{self.sneaker.id}/')
        self.assertIn('cost_price', mgr.data)

    def test_pm_cannot_set_retail_price_on_create_and_brand_delete_returns_409(self):
        self.client.force_authenticate(self.pm)
        res_create = self.client.post('/api/products/sneakers/create/', {
            'brand_id': self.brand.id,
            'category_id': self.category.id,
            'name': 'Blocked Price Shoe',
            'model_number': 'BP-01',
            'colorway': 'Black',
            'sku': 'SKU-BP-01',
            'serial_number': 'SN-BP-01',
            'price': '199.00',
        }, format='json')
        self.assertEqual(res_create.status_code, 403)

        res_del = self.client.delete(f'/api/products/brands/{self.brand.id}/')
        self.assertEqual(res_del.status_code, 409)

    def test_duplicate_wishlist_and_invalid_query_params_return_400(self):
        self.client.force_authenticate(self.customer)
        r1 = self.client.post('/api/products/wishlist/', {'sneaker_id': self.sneaker.id}, format='json')
        self.assertEqual(r1.status_code, 201)
        r2 = self.client.post('/api/products/wishlist/', {'sneaker_id': self.sneaker.id}, format='json')
        self.assertEqual(r2.status_code, 400)

        bad_query = self.client.get('/api/products/sneakers/?brand=notanint&min_price=abc')
        self.assertEqual(bad_query.status_code, 400)

    def test_invoice_pdf_streams_in_memory_when_filesystem_is_readonly(self):
        self.client.force_authenticate(self.customer)
        res = self.client.post('/api/orders/create/', {
            'delivery_address': '10 Vault Way',
            'credit_card_last4': '4242',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')
        self.assertEqual(res.status_code, 201)
        order = Order.objects.get(pk=res.data['id'])
        order.invoice.pdf_path = ''
        order.invoice.save(update_fields=['pdf_path'])

        with patch('orders.services.os.makedirs', side_effect=OSError('Read-only file system')):
            pdf_bytes = get_invoice_pdf_bytes(order.invoice)
            self.assertTrue(pdf_bytes.startswith(b'%PDF-'))

    def test_payment_rejects_expired_date_and_allows_guest_demo_card(self):
        self.client.force_authenticate(user=None)
        demo_card = self.client.post('/api/payments/verify/', {
            'card_number': '4242',
            'expiry_month': '12',
            'expiry_year': '29',
            'cvv': '1',
        }, format='json')
        self.assertEqual(demo_card.status_code, 200)
        self.assertTrue(demo_card.data['approved'])

        expired = self.client.post('/api/payments/verify/', {
            'card_number': '4242424242424242',
            'expiry_month': '01',
            'expiry_year': '2020',
            'cvv': '123',
        }, format='json')
        self.assertEqual(expired.status_code, 400)

    def test_guest_checkout_creates_order_and_signed_invoice_pdf_download(self):
        self.client.force_authenticate(user=None)
        res = self.client.post('/api/orders/create/', {
            'guest_name': 'Alex Runner',
            'guest_email': 'alex.runner@example.com',
            'delivery_address': '42 Track Lane, Istanbul 34000, Turkey',
            'credit_card_last4': '4242',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 2}],
        }, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertTrue(res.data['is_guest'])
        self.assertEqual(res.data['customer_email'], 'alex.runner@example.com')
        invoice_id = res.data['invoice_id']
        token = res.data['invoice_download_token']
        self.assertTrue(invoice_id and token)

        # Without token, anonymous access is denied
        denied = self.client.get(f'/api/orders/invoices/{invoice_id}/pdf/')
        self.assertEqual(denied.status_code, 401)

        # With valid signed token, guest can download their PDF
        allowed = self.client.get(f'/api/orders/invoices/{invoice_id}/pdf/?token={token}')
        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(allowed['Content-Type'], 'application/pdf')
        self.assertTrue(allowed.content.startswith(b'%PDF-'))

        # Guest cannot exceed 10 pairs in one checkout (anti-stock-drain guard)
        too_many = self.client.post('/api/orders/create/', {
            'guest_name': 'Bot',
            'guest_email': 'bot@example.com',
            'delivery_address': '1 Bot Way',
            'credit_card_last4': '0000',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 11}],
        }, format='json')
        self.assertEqual(too_many.status_code, 400)

    def test_ip_abuse_protection_blocks_probes_and_static_ips(self):
        from django.core.cache import cache
        from django.test import override_settings

        cache.clear()
        with override_settings(IP_ABUSE_PROTECTION_ENABLED=True, BLOCKED_IPS=['203.0.113.55']):
            blocked = self.client.get('/api/health/', HTTP_X_VERCEL_FORWARDED_FOR='203.0.113.55')
            self.assertEqual(blocked.status_code, 403)

            # 3 exploit probes from same IP trigger automatic temporary ban
            for _ in range(3):
                probe = self.client.get('/.env', HTTP_X_VERCEL_FORWARDED_FOR='198.51.100.77')
                self.assertEqual(probe.status_code, 403)

            # Subsequent normal request from that IP is now banned with Retry-After
            banned = self.client.get('/api/health/', HTTP_X_VERCEL_FORWARDED_FOR='198.51.100.77')
            self.assertEqual(banned.status_code, 403)
            self.assertIn('Retry-After', banned)
        cache.clear()

    def test_admin_login_bruteforce_triggers_ip_ban(self):
        from django.core.cache import cache
        from django.test import override_settings

        cache.clear()
        with override_settings(IP_ABUSE_PROTECTION_ENABLED=True):
            attacker_ip = '198.51.100.88'
            # 6 failed admin login POSTs (weight 2 each -> 12 strikes) trigger a temp ban
            for _ in range(6):
                res = self.client.post(
                    '/admin/login/',
                    {'username': 'admin', 'password': 'wrong-password'},
                    HTTP_X_VERCEL_FORWARDED_FOR=attacker_ip,
                )
                self.assertIn(res.status_code, (200, 403))

            banned = self.client.get('/admin/login/', HTTP_X_VERCEL_FORWARDED_FOR=attacker_ip)
            self.assertEqual(banned.status_code, 403)
            self.assertIn('Retry-After', banned)
        cache.clear()
