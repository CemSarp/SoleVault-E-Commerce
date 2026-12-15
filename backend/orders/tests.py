import threading
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import TransactionTestCase, override_settings
from unittest import skipUnless
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient, APITestCase

from products.models import Brand, Category, Sneaker, SneakerImage, SneakerSize

from .models import Invoice, Order, OrderItem, ReturnRequest, ReturnRequestItem
from .serializers import OrderCreateSerializer


class DeliveryEndpointsTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.pm_user = user_model.objects.create_user(
            email='pm-orders@example.com',
            username='pm_orders',
            first_name='Order',
            last_name='Manager',
            password='StrongPass123!',
            role='product_manager',
        )
        self.customer_user = user_model.objects.create_user(
            email='customer-orders@example.com',
            username='customer_orders',
            first_name='Regular',
            last_name='Customer',
            password='StrongPass123!',
            role='customer',
        )

        brand = Brand.objects.create(name='Asics', slug='asics')
        category = Category.objects.create(name='Training', slug='training')
        sneaker = Sneaker.objects.create(
            brand=brand,
            category=category,
            name='Tempo Runner',
            model_number='TR-001',
            colorway='Navy',
            sku='SKU-TR-001',
            serial_number='SER-TR-001',
            description='Stable daily runner.',
            price='140.00',
            is_active=True,
        )
        SneakerImage.objects.create(
            sneaker=sneaker,
            image='products/sneakers/tempo-runner.png',
            alt_text='Tempo Runner side profile',
            is_primary=True,
        )
        size = SneakerSize.objects.create(
            sneaker=sneaker,
            size_system='US',
            size='10',
            stock=7,
        )

        self.order = Order.objects.create(
            customer=self.customer_user,
            status='processing',
            total_price='280.00',
            delivery_address='123 Test Street',
            credit_card_last4='4242',
        )
        OrderItem.objects.create(
            order=self.order,
            sneaker=sneaker,
            size=size,
            quantity=2,
            unit_price='140.00',
        )

    def test_delivery_list_is_pm_only_and_contains_nested_order_shape(self):
        customer_client = self.client_class()
        customer_client.force_authenticate(self.customer_user)
        denied = customer_client.get('/api/orders/deliveries/')
        self.assertEqual(denied.status_code, 403)

        pm_client = self.client_class()
        pm_client.force_authenticate(self.pm_user)
        response = pm_client.get('/api/orders/deliveries/')
        self.assertEqual(response.status_code, 200)

        rows = response.data.get('results', response.data)
        self.assertEqual(len(rows), 1)
        row = rows[0]

        self.assertEqual(row['id'], self.order.id)
        self.assertEqual(row['delivery_address'], self.order.delivery_address)
        self.assertEqual(row['status'], 'processing')
        self.assertFalse(row['is_completed'])
        self.assertEqual(row['order']['id'], self.order.id)
        self.assertEqual(row['order']['customer'], self.customer_user.id)
        self.assertEqual(str(row['order']['total_price']), str(self.order.total_price))
        self.assertEqual(len(row['order']['items']), 1)
        self.assertEqual(row['order']['items'][0]['sneaker'], self.order.items.first().sneaker_id)
        self.assertEqual(row['order']['items'][0]['quantity'], 2)
        self.assertTrue(row['order']['items'][0]['sneaker_name'])
        self.assertIn('primary_image', row['order']['items'][0])
        self.assertTrue(row['order']['items'][0]['primary_image'])

    def test_delivery_patch_updates_status_and_marks_completed_on_delivered(self):
        pm_client = self.client_class()
        pm_client.force_authenticate(self.pm_user)

        processing = pm_client.patch(
            f'/api/orders/deliveries/{self.order.id}/',
            {'status': 'processing'},
            format='json',
        )
        self.assertEqual(processing.status_code, 200)
        self.assertEqual(processing.data['status'], 'processing')

        in_transit = pm_client.patch(
            f'/api/orders/deliveries/{self.order.id}/',
            {'status': 'in_transit'},
            format='json',
        )
        self.assertEqual(in_transit.status_code, 200)
        self.assertEqual(in_transit.data['status'], 'in_transit')
        self.assertFalse(in_transit.data['is_completed'])
        self.order.refresh_from_db()
        self.assertEqual(self.order.status, 'in_transit')

        delivered = pm_client.patch(
            f'/api/orders/deliveries/{self.order.id}/',
            {'status': 'delivered'},
            format='json',
        )
        self.assertEqual(delivered.status_code, 200)
        self.assertEqual(delivered.data['status'], 'delivered')
        self.assertTrue(delivered.data['is_completed'])

        self.order.refresh_from_db()
        self.assertTrue(self.order.is_completed)
        self.assertEqual(self.order.status, 'delivered')

        list_after_delivery = pm_client.get('/api/orders/deliveries/')
        self.assertEqual(list_after_delivery.status_code, 200)
        rows = list_after_delivery.data.get('results', list_after_delivery.data)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['status'], 'delivered')

        processing_rows = pm_client.get('/api/orders/deliveries/?status=processing')
        self.assertEqual(processing_rows.status_code, 200)
        rows = processing_rows.data.get('results', processing_rows.data)
        self.assertEqual(rows, [])


class OrderListMetadataTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.pm_user = user_model.objects.create_user(
            email='pm-metadata@example.com',
            username='pm_metadata',
            first_name='Meta',
            last_name='Manager',
            password='StrongPass123!',
            role='product_manager',
        )
        self.customer_user = user_model.objects.create_user(
            email='customer-metadata@example.com',
            username='customer_metadata',
            first_name='Meta',
            last_name='Customer',
            password='StrongPass123!',
            role='customer',
        )

        brand = Brand.objects.create(name='Meta Brand', slug='meta-brand')
        category = Category.objects.create(name='Meta Category', slug='meta-category')
        sneaker = Sneaker.objects.create(
            brand=brand,
            category=category,
            name='Meta Sneaker',
            model_number='META-001',
            colorway='White',
            sku='SKU-META-001',
            serial_number='SER-META-001',
            description='Metadata test sneaker.',
            price='100.00',
            is_active=True,
        )
        size = SneakerSize.objects.create(
            sneaker=sneaker,
            size_system='EU',
            size='42',
            stock=4,
        )

        self.order_with_meta = Order.objects.create(
            customer=self.customer_user,
            status='pending',
            total_price='100.00',
            delivery_address='Meta Street 1',
            credit_card_last4='1234',
        )
        OrderItem.objects.create(
            order=self.order_with_meta,
            sneaker=sneaker,
            size=size,
            quantity=1,
            unit_price='100.00',
        )
        self.invoice = Invoice.objects.create(
            order=self.order_with_meta,
            invoice_number='INV-META-0001',
        )

        self.order_without_meta = Order.objects.create(
            customer=self.customer_user,
            status='pending',
            total_price='100.00',
            delivery_address='Meta Street 2',
            credit_card_last4='5678',
        )
        OrderItem.objects.create(
            order=self.order_without_meta,
            sneaker=sneaker,
            size=size,
            quantity=1,
            unit_price='100.00',
        )

    def test_manager_order_list_includes_invoice_and_delivery_metadata(self):
        client = self.client_class()
        client.force_authenticate(self.pm_user)
        response = client.get('/api/orders/')
        self.assertEqual(response.status_code, 200)
        rows = response.data.get('results', response.data)

        by_id = {row['id']: row for row in rows}
        with_meta = by_id[self.order_with_meta.id]
        without_meta = by_id[self.order_without_meta.id]

        self.assertEqual(with_meta['invoice_number'], self.invoice.invoice_number)
        self.assertEqual(with_meta['delivery_id'], self.order_with_meta.id)
        self.assertFalse(with_meta['delivery_is_completed'])

        self.assertIsNone(without_meta['invoice_number'])
        self.assertEqual(without_meta['delivery_id'], self.order_without_meta.id)
        self.assertFalse(without_meta['delivery_is_completed'])


class OrderTransactionTests(APITestCase):
    """
    Verifies that each multi-write operation is fully atomic:
    - Happy path: all writes committed together.
    - Failure path: a simulated crash mid-operation rolls back every prior write.
    """

    def setUp(self):
        User = get_user_model()
        self.customer = User.objects.create_user(
            email='tx-customer@example.com',
            username='tx_customer',
            first_name='TX',
            last_name='Customer',
            password='StrongPass123!',
            role='customer',
            tax_id='TX-CUST-001',
            home_address='1 TX Customer Home',
        )
        self.sales_manager = User.objects.create_user(
            email='tx-sales@example.com',
            username='tx_sales',
            first_name='TX',
            last_name='Sales',
            password='StrongPass123!',
            role='sales_manager',
        )
        self.product_manager = User.objects.create_user(
            email='tx-pm@example.com',
            username='tx_pm',
            first_name='TX',
            last_name='PM',
            password='StrongPass123!',
            role='product_manager',
        )

        brand = Brand.objects.create(name='Nike TX', slug='nike-tx')
        category = Category.objects.create(name='Running TX', slug='running-tx')
        self.sneaker = Sneaker.objects.create(
            brand=brand,
            category=category,
            name='Air Max TX',
            model_number='AM-TX-001',
            colorway='Black',
            sku='SKU-AM-TX-001',
            serial_number='SER-AM-TX-001',
            description='Test sneaker.',
            price='120.00',
            is_active=True,
        )
        self.size = SneakerSize.objects.create(
            sneaker=self.sneaker,
            size_system='US',
            size='9',
            stock=10,
        )

    def _make_order(self, status='pending'):
        """Create an order + item directly in DB (bypasses stock deduction)."""
        order = Order.objects.create(
            customer=self.customer,
            status=status,
            total_price='240.00',
            delivery_address='1 Test Ave',
            credit_card_last4='1234',
        )
        OrderItem.objects.create(
            order=order,
            sneaker=self.sneaker,
            size=self.size,
            quantity=2,
            unit_price='120.00',
        )
        return order

    # ── Order Creation ──────────────────────────────────────────────────────

    def test_create_order_commits_all_writes(self):
        """Successful order: stock deducted, Order and Invoice created."""
        self.client.force_authenticate(self.customer)
        initial_stock = self.size.stock

        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 2}],
        }, format='json')

        self.assertEqual(response.status_code, 201)
        order_id = response.data['id']
        self.assertEqual(response.data['status'], 'processing')
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, initial_stock - 2)
        self.assertTrue(Invoice.objects.filter(order_id=order_id).exists())
        order = Order.objects.get(id=order_id)
        self.assertEqual(order.status, 'processing')
        self.assertFalse(order.is_completed)

    def test_create_order_rollback_restores_stock_and_removes_order(self):
        """Crash creating Invoice rolls back Order, OrderItems, and stock deduction."""
        self.client.force_authenticate(self.customer)
        initial_stock = self.size.stock
        initial_order_count = Order.objects.count()

        self.client.raise_request_exception = False
        with patch('orders.serializers.Invoice.objects.create',
                   side_effect=Exception('Simulated DB failure')):
            response = self.client.post('/api/orders/create/', {
                'delivery_address': '1 Test Ave',
                'credit_card_last4': '1234',
                'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 2}],
            }, format='json')

        self.assertEqual(response.status_code, 500)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, initial_stock)
        self.assertEqual(Order.objects.count(), initial_order_count)
        self.assertEqual(Invoice.objects.count(), 0)

    # ── Cancel Order ────────────────────────────────────────────────────────

    def test_cancel_order_commits_stock_restoration_and_status(self):
        """Successful cancel: stock restored and order marked cancelled together."""
        order = self._make_order(status='pending')
        self.client.force_authenticate(self.customer)

        response = self.client.post(f'/api/orders/{order.id}/cancel/')

        self.assertEqual(response.status_code, 200)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 12)  # 10 + 2 returned
        order.refresh_from_db()
        self.assertEqual(order.status, 'cancelled')

    def test_cancel_order_rollback_keeps_stock_and_status_unchanged(self):
        """Crash on order.save() rolls back the stock restoration."""
        order = self._make_order(status='pending')
        self.client.force_authenticate(self.customer)

        self.client.raise_request_exception = False
        with patch.object(Order, 'save', side_effect=Exception('Simulated DB failure')):
            response = self.client.post(f'/api/orders/{order.id}/cancel/')

        self.assertEqual(response.status_code, 500)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 10)  # unchanged
        order.refresh_from_db()
        self.assertEqual(order.status, 'pending')  # unchanged

    # ── Approve Return ──────────────────────────────────────────────────────

    def _make_return_request(self, order, quantity=1, unit_price='120.00'):
        order_item = order.items.first()
        return_request = ReturnRequest.objects.create(
            customer=self.customer,
            order=order,
            status='requested',
            total_refund_amount=str(Decimal(unit_price) * quantity),
        )
        ReturnRequestItem.objects.create(
            return_request=return_request,
            order_item=order_item,
            quantity=quantity,
            unit_refund_amount=unit_price,
            subtotal_refund_amount=str(Decimal(unit_price) * quantity),
        )
        return return_request

    def test_approve_return_commits_stock_restoration_and_refund_update(self):
        """Successful return approval: stock restored and refund total recorded."""
        order = self._make_order(status='delivered')
        return_request = self._make_return_request(order, quantity=1)
        self.client.force_authenticate(self.sales_manager)

        response = self.client.patch(
            f'/api/orders/returns/{return_request.id}/',
            {'status': 'approved'},
            format='json',
        )

        self.assertEqual(response.status_code, 200)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 11)  # 10 + 1 returned
        order.refresh_from_db()
        self.assertEqual(order.status, 'delivered')
        self.assertIsNotNone(order.refund_approved_at)
        self.assertEqual(str(order.refund_amount), '120.00')
        return_request.refresh_from_db()
        self.assertEqual(return_request.status, 'approved')

    def test_approve_return_rollback_keeps_stock_and_status_unchanged(self):
        """Crash on return_request.save() rolls back stock restoration."""
        order = self._make_order(status='delivered')
        return_request = self._make_return_request(order, quantity=1)
        self.client.force_authenticate(self.sales_manager)

        self.client.raise_request_exception = False
        with patch.object(ReturnRequest, 'save', side_effect=Exception('Simulated DB failure')):
            response = self.client.patch(
                f'/api/orders/returns/{return_request.id}/',
                {'status': 'approved'},
                format='json',
            )

        self.assertEqual(response.status_code, 500)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 10)  # unchanged
        return_request.refresh_from_db()
        self.assertEqual(return_request.status, 'requested')  # unchanged

    # ── Delivery Update ─────────────────────────────────────────────────────

    def test_update_delivery_to_delivered_commits_both_saves(self):
        """Marking delivery delivered updates the canonical order status."""
        order = self._make_order(status='processing')
        self.client.force_authenticate(self.product_manager)

        response = self.client.patch(
            f'/api/orders/deliveries/{order.id}/',
            {'status': 'delivered'},
            format='json',
        )

        self.assertEqual(response.status_code, 200)
        order.refresh_from_db()
        self.assertTrue(order.is_completed)
        self.assertEqual(order.status, 'delivered')

    def test_update_delivery_rollback_keeps_order_status_unchanged(self):
        """Crash on order.save() rolls back the order status update."""
        order = self._make_order(status='processing')
        self.client.force_authenticate(self.product_manager)

        self.client.raise_request_exception = False
        with patch.object(Order, 'save', side_effect=Exception('Simulated DB failure')):
            response = self.client.patch(
                f'/api/orders/deliveries/{order.id}/',
                {'status': 'delivered'},
                format='json',
            )

        self.assertEqual(response.status_code, 500)
        order.refresh_from_db()
        self.assertEqual(order.status, 'processing')  # rolled back, not 'delivered'

    # ── Order creation edge cases ────────────────────────────────────────────

    def test_create_order_rejects_quantity_exceeding_stock(self):
        """Ordering more than available stock returns 400 and leaves stock unchanged."""
        self.client.force_authenticate(self.customer)
        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 99}],
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 10)

    def test_create_order_succeeds_at_exact_stock_boundary(self):
        """Ordering exactly the available stock succeeds and leaves stock at 0."""
        self.client.force_authenticate(self.customer)
        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 10}],
        }, format='json')
        self.assertEqual(response.status_code, 201)
        self.size.refresh_from_db()
        self.assertEqual(self.size.stock, 0)

    def test_create_order_rejects_empty_items_list(self):
        """An order with no items is rejected before any DB write."""
        self.client.force_authenticate(self.customer)
        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [],
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

    def test_create_order_rejects_sneaker_without_price(self):
        """Ordering a sneaker with no price set returns 400."""
        self.sneaker.price = None
        self.sneaker.save()
        self.client.force_authenticate(self.customer)
        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Order.objects.count(), 0)

    def test_create_order_rejects_non_customer_role(self):
        """Sales managers cannot place orders."""
        self.client.force_authenticate(self.sales_manager)
        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')
        self.assertEqual(response.status_code, 403)

    def test_create_order_rejects_customer_missing_tax_id(self):
        """Customers must complete tax ID before order creation."""
        self.customer.tax_id = ''
        self.customer.save(update_fields=['tax_id'])
        self.client.force_authenticate(self.customer)

        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertIn('tax_id', response.data)
        self.assertEqual(Order.objects.count(), 0)

    def test_create_order_rejects_customer_missing_home_address(self):
        """Customers must complete home address before order creation."""
        self.customer.home_address = ''
        self.customer.save(update_fields=['home_address'])
        self.client.force_authenticate(self.customer)

        response = self.client.post('/api/orders/create/', {
            'delivery_address': '1 Test Ave',
            'credit_card_last4': '1234',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')

        self.assertEqual(response.status_code, 400)
        self.assertIn('home_address', response.data)
        self.assertEqual(Order.objects.count(), 0)

    # ── Cancel order edge cases ──────────────────────────────────────────────

    def test_cancel_order_rejects_non_cancellable_status(self):
        """Cancelling a delivered order returns 400 and leaves status unchanged."""
        order = self._make_order(status='delivered')
        self.client.force_authenticate(self.customer)
        response = self.client.post(f'/api/orders/{order.id}/cancel/')
        self.assertEqual(response.status_code, 400)
        order.refresh_from_db()
        self.assertEqual(order.status, 'delivered')

    def test_cancel_order_rejects_another_customers_order(self):
        """A customer cannot cancel an order that belongs to someone else."""
        User = get_user_model()
        other = User.objects.create_user(
            email='other-tx@test.com', username='other_tx',
            first_name='O', last_name='T',
            password='StrongPass123!', role='customer',
        )
        order = self._make_order(status='pending')
        other_client = self.client_class()
        other_client.force_authenticate(other)
        response = other_client.post(f'/api/orders/{order.id}/cancel/')
        self.assertEqual(response.status_code, 404)
        order.refresh_from_db()
        self.assertEqual(order.status, 'pending')

    # ── Return request edge cases ────────────────────────────────────────────

    def test_return_request_rejects_non_delivered_order(self):
        """Returns can only be requested on delivered orders."""
        order = self._make_order(status='processing')
        self.client.force_authenticate(self.customer)
        order_item = order.items.first()
        response = self.client.post(
            f'/api/orders/{order.id}/returns/',
            {'order_item_id': order_item.id, 'quantity': 1},
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        order.refresh_from_db()
        self.assertEqual(order.status, 'processing')

    def test_return_request_rejects_after_30_day_window(self):
        """Return request is rejected if more than 30 days have passed since delivery."""
        order = self._make_order(status='delivered')
        Order.objects.filter(id=order.id).update(
            delivered_at=timezone.now() - timedelta(days=31)
        )
        self.client.force_authenticate(self.customer)
        order_item = order.items.first()
        response = self.client.post(
            f'/api/orders/{order.id}/returns/',
            {'order_item_id': order_item.id, 'quantity': 1},
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        order.refresh_from_db()
        self.assertEqual(order.status, 'delivered')

    def test_return_request_succeeds_within_30_day_window(self):
        """Item-level return request within 30 days succeeds without changing order status."""
        order = self._make_order(status='delivered')
        Order.objects.filter(id=order.id).update(
            delivered_at=timezone.now() - timedelta(days=15)
        )
        self.client.force_authenticate(self.customer)
        order_item = order.items.first()
        response = self.client.post(
            f'/api/orders/{order.id}/returns/',
            {'order_item_id': order_item.id, 'quantity': 1},
            format='json',
        )
        self.assertEqual(response.status_code, 201)
        order.refresh_from_db()
        self.assertEqual(order.status, 'delivered')
        self.assertIsNotNone(order.refund_requested_at)
        self.assertEqual(ReturnRequest.objects.count(), 1)
        return_request = ReturnRequest.objects.first()
        self.assertEqual(str(return_request.total_refund_amount), '120.00')

    def test_return_request_supports_partial_quantity_and_purchase_price(self):
        """Customer can return part of a line and refund uses captured unit price."""
        order = self._make_order(status='delivered')
        order.delivered_at = timezone.now()
        order.save(update_fields=['delivered_at'])
        order_item = order.items.first()
        order_item.unit_price = Decimal('84.50')
        order_item.save(update_fields=['unit_price'])
        self.client.force_authenticate(self.customer)

        response = self.client.post(
            f'/api/orders/{order.id}/returns/',
            {'order_item_id': order_item.id, 'quantity': 1},
            format='json',
        )

        self.assertEqual(response.status_code, 201)
        return_item = ReturnRequestItem.objects.get()
        self.assertEqual(return_item.quantity, 1)
        self.assertEqual(str(return_item.unit_refund_amount), '84.50')
        self.assertEqual(str(return_item.subtotal_refund_amount), '84.50')

    # ── Approve return edge cases ────────────────────────────────────────────

    def test_approve_return_rejects_wrong_status(self):
        """Approving a non-existing return for a pending order returns 400."""
        order = self._make_order(status='pending')
        self.client.force_authenticate(self.sales_manager)
        response = self.client.post(f'/api/orders/{order.id}/approve-refund/')
        self.assertEqual(response.status_code, 400)
        order.refresh_from_db()
        self.assertEqual(order.status, 'pending')

    def test_approve_return_rejects_non_sales_manager(self):
        """Customers cannot approve returns."""
        order = self._make_order(status='delivered')
        return_request = self._make_return_request(order)
        self.client.force_authenticate(self.customer)
        response = self.client.patch(
            f'/api/orders/returns/{return_request.id}/',
            {'status': 'approved'},
            format='json',
        )
        self.assertEqual(response.status_code, 403)


class OrderRaceConditionTests(TransactionTestCase):
    """
    Verifies that concurrent orders cannot oversell stock.

    Uses real threads + TransactionTestCase (data is committed, visible
    across connections) to simulate two requests racing to buy the last item.
    """

    def setUp(self):
        User = get_user_model()
        self.customer1 = User.objects.create_user(
            email='race1@test.com', username='race1',
            first_name='Race', last_name='One',
            password='StrongPass123!', role='customer',
            tax_id='RACE-001',
            home_address='1 Race One Home',
        )
        self.customer2 = User.objects.create_user(
            email='race2@test.com', username='race2',
            first_name='Race', last_name='Two',
            password='StrongPass123!', role='customer',
            tax_id='RACE-002',
            home_address='2 Race Two Home',
        )
        brand = Brand.objects.create(name='Race Brand', slug='race-brand')
        category = Category.objects.create(name='Race Cat', slug='race-cat')
        self.sneaker = Sneaker.objects.create(
            brand=brand, category=category,
            name='Race Shoe', model_number='RACE-001',
            colorway='Red', sku='SKU-RACE-001',
            serial_number='SER-RACE-001',
            description='Race test sneaker.',
            price='100.00', is_active=True,
        )
        self.size = SneakerSize.objects.create(
            sneaker=self.sneaker,
            size_system='US', size='10', stock=1,
        )
        # Barrier ensures both threads reach the API call at the same time,
        # maximising the chance of a true race.
        self.barrier = threading.Barrier(2)

    @skipUnless(connection.vendor == 'postgresql', 'Row-level select_for_update concurrency test requires PostgreSQL.')
    def test_concurrent_orders_cannot_oversell(self):
        """
        Two customers simultaneously ordering the last item:
        exactly one order is created, stock never goes negative.
        """
        sneaker_id = self.sneaker.id
        size_id = self.size.id
        statuses = []
        lock = threading.Lock()

        def place_order(user_id):
            User = get_user_model()
            user = User.objects.get(id=user_id)
            client = APIClient()
            client.force_authenticate(user=user)
            self.barrier.wait()  # both threads fire at the same time
            response = client.post('/api/orders/create/', {
                'delivery_address': '1 Test Ave',
                'credit_card_last4': '1234',
                'items': [{'sneaker_id': sneaker_id, 'size_id': size_id, 'quantity': 1}],
            }, format='json')
            with lock:
                statuses.append(response.status_code)

        with ThreadPoolExecutor(max_workers=2) as executor:
            f1 = executor.submit(place_order, self.customer1.id)
            f2 = executor.submit(place_order, self.customer2.id)
            f1.result()
            f2.result()

        self.size.refresh_from_db()
        self.assertGreaterEqual(self.size.stock, 0)   # never went negative
        self.assertEqual(Order.objects.count(), 1)     # exactly one order created
        self.assertIn(201, statuses)                   # one request succeeded


class OrderCreateResponseTests(APITestCase):
    """
    Verifies that POST /api/orders/create/ returns the full order shape
    including invoice_number, as required for the on-screen invoice display.
    """

    def setUp(self):
        self.customer = get_user_model().objects.create_user(
            email='invoice-customer@test.com',
            username='invoice_customer',
            first_name='Invoice',
            last_name='Customer',
            password='StrongPass123!',
            role='customer',
            tax_id='INV-CUST-001',
            home_address='1 Invoice Customer Home',
        )
        brand    = Brand.objects.create(name='Invoice Brand', slug='invoice-brand')
        category = Category.objects.create(name='Invoice Cat',  slug='invoice-cat')
        self.sneaker = Sneaker.objects.create(
            brand=brand, category=category,
            name='Invoice Shoe', model_number='INV-001',
            colorway='Black', sku='SKU-INV-001',
            serial_number='SER-INV-001',
            description='Test.', price='99.00', is_active=True,
        )
        self.size = SneakerSize.objects.create(
            sneaker=self.sneaker, size_system='US', size='10', stock=5,
        )
        self.client.force_authenticate(self.customer)

    def _place_order(self):
        return self.client.post('/api/orders/create/', {
            'delivery_address':  '1 Invoice Ave',
            'credit_card_last4': '9999',
            'items': [{'sneaker_id': self.sneaker.id, 'size_id': self.size.id, 'quantity': 1}],
        }, format='json')

    def test_response_contains_invoice_number(self):
        """Order creation must return invoice_number for the on-screen invoice."""
        response = self._place_order()
        self.assertEqual(response.status_code, 201)
        self.assertIn('invoice_number', response.data)
        self.assertIsNotNone(response.data['invoice_number'])
        self.assertTrue(response.data['invoice_number'].startswith('INV-'))

    def test_response_contains_full_order_fields(self):
        """Response must include all fields needed to render the invoice."""
        response = self._place_order()
        self.assertEqual(response.status_code, 201)
        for field in ('id', 'total_price', 'delivery_address', 'credit_card_last4',
                      'items', 'created_at', 'status', 'invoice_number',
                      'delivery_status', 'delivery_status_label'):
            self.assertIn(field, response.data, msg=f"Missing field: {field}")
        self.assertEqual(response.data['status'], 'processing')
        self.assertEqual(response.data['delivery_status'], 'processing')
        self.assertEqual(response.data['delivery_status_label'], 'Processing')

    def test_response_items_include_subtotals(self):
        """Each line item in the response must expose subtotal for invoice rendering."""
        response = self._place_order()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(len(response.data['items']), 1)
        item = response.data['items'][0]
        self.assertIn('subtotal', item)
        self.assertEqual(float(item['subtotal']), float(item['unit_price']) * item['quantity'])
        self.assertEqual(item['size_system'], self.size.size_system)
        self.assertEqual(item['size_value'], self.size.size)

    def test_invoice_number_is_unique_per_order(self):
        """Two separate orders must receive different invoice numbers."""
        r1 = self._place_order()
        r2 = self._place_order()
        self.assertEqual(r1.status_code, 201)
        self.assertEqual(r2.status_code, 201)
        self.assertNotEqual(r1.data['invoice_number'], r2.data['invoice_number'])

    def test_order_create_generates_pdf_and_emails_invoice(self):
        """Successful order creation emails a PDF invoice and stores its path."""
        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(
                MEDIA_ROOT=media_root,
                EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend',
                DEFAULT_FROM_EMAIL='sales@solevault.test',
            ):
                response = self._place_order()

                self.assertEqual(response.status_code, 201)
                self.assertTrue(response.data['invoice_email_sent'])
                self.assertNotIn('invoice_email_error', response.data)

                invoice = Invoice.objects.get(order_id=response.data['id'])
                self.assertTrue(invoice.pdf_path)
                self.assertTrue(invoice.pdf_path.endswith('.pdf'))
                self.assertTrue(os.path.exists(os.path.join(media_root, invoice.pdf_path)))

                self.assertEqual(len(mail.outbox), 1)
                message = mail.outbox[0]
                self.assertEqual(message.to, [self.customer.email])
                self.assertIn(response.data['invoice_number'], message.subject)
                self.assertEqual(len(message.attachments), 1)
                filename, content, mimetype = message.attachments[0]
                self.assertTrue(filename.endswith('.pdf'))
                self.assertEqual(mimetype, 'application/pdf')
                self.assertTrue(content.startswith(b'%PDF'))

    @patch('django.core.mail.message.EmailMessage.send', side_effect=RuntimeError('SMTP unavailable'))
    def test_order_create_still_succeeds_when_invoice_email_fails(self, _send):
        """Email failure must not roll back payment/order success."""
        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                with self.assertLogs('orders.views', level='ERROR'):
                    response = self._place_order()

                self.assertEqual(response.status_code, 201)
                self.assertFalse(response.data['invoice_email_sent'])
                self.assertEqual(
                    response.data['invoice_email_error'],
                    'Invoice email could not be sent.',
                )
                invoice = Invoice.objects.get(order_id=response.data['id'])
                self.assertTrue(invoice.pdf_path)


class SalesManagerInvoiceReportTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.sales_manager = user_model.objects.create_user(
            email='sales-report@example.com',
            username='sales_report',
            first_name='Sales',
            last_name='Report',
            password='StrongPass123!',
            role='sales_manager',
        )
        self.customer = user_model.objects.create_user(
            email='report-customer@example.com',
            username='report_customer',
            first_name='Report',
            last_name='Customer',
            password='StrongPass123!',
            role='customer',
            tax_id='REPORT-001',
            home_address='1 Report Home',
        )
        brand = Brand.objects.create(name='Report Brand', slug='report-brand')
        category = Category.objects.create(name='Report Category', slug='report-category')
        self.sneaker = Sneaker.objects.create(
            brand=brand,
            category=category,
            name='Report Runner',
            model_number='REP-001',
            colorway='Black',
            sku='SKU-REP-001',
            serial_number='SER-REP-001',
            description='Report test sneaker.',
            price='100.00',
            cost_price='60.00',
            is_active=True,
        )
        self.size = SneakerSize.objects.create(
            sneaker=self.sneaker,
            size_system='US',
            size='10',
            stock=10,
        )
        self.client.force_authenticate(self.sales_manager)

    def _make_order(self, *, total, quantity, unit_price, status='delivered', invoice_number='INV-REPORT'):
        order = Order.objects.create(
            customer=self.customer,
            status=status,
            total_price=total,
            delivery_address='1 Report Street',
            credit_card_last4='4242',
        )
        OrderItem.objects.create(
            order=order,
            sneaker=self.sneaker,
            size=self.size,
            quantity=quantity,
            unit_price=unit_price,
        )
        invoice = Invoice.objects.create(order=order, invoice_number=invoice_number)
        return order, invoice

    def test_invoice_list_filters_by_date_range(self):
        inside_order, inside_invoice = self._make_order(
            total='100.00',
            quantity=1,
            unit_price='100.00',
            invoice_number='INV-RANGE-IN',
        )
        outside_order, outside_invoice = self._make_order(
            total='80.00',
            quantity=1,
            unit_price='80.00',
            invoice_number='INV-RANGE-OUT',
        )
        today = timezone.now()
        Invoice.objects.filter(id=inside_invoice.id).update(issued_at=today)
        Invoice.objects.filter(id=outside_invoice.id).update(issued_at=today - timedelta(days=10))

        response = self.client.get(
            f'/api/orders/invoices/?from={today.date().isoformat()}&to={today.date().isoformat()}'
        )

        self.assertEqual(response.status_code, 200)
        rows = response.data.get('results', response.data)
        invoice_numbers = {row['invoice_number'] for row in rows}
        self.assertIn(inside_invoice.invoice_number, invoice_numbers)
        self.assertNotIn(outside_invoice.invoice_number, invoice_numbers)
        self.assertEqual(inside_order.status, 'delivered')
        self.assertEqual(outside_order.status, 'delivered')

    def test_invoice_pdf_endpoint_is_sales_manager_only_and_generates_missing_pdf(self):
        order, invoice = self._make_order(
            total='100.00',
            quantity=1,
            unit_price='100.00',
            invoice_number='INV-PDF-REPORT',
        )
        self.assertFalse(invoice.pdf_path)

        customer_client = self.client_class()
        customer_client.force_authenticate(self.customer)
        denied = customer_client.get(f'/api/orders/invoices/{invoice.id}/pdf/')
        self.assertEqual(denied.status_code, 403)

        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                response = self.client.get(f'/api/orders/invoices/{invoice.id}/pdf/')

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response['Content-Type'], 'application/pdf')
                self.assertTrue(response.content.startswith(b'%PDF'))
                invoice.refresh_from_db()
                self.assertTrue(invoice.pdf_path.endswith('.pdf'))
                self.assertTrue(os.path.exists(os.path.join(media_root, invoice.pdf_path)))
                self.assertEqual(order.invoice.invoice_number, invoice.invoice_number)

    def test_sales_summary_computes_revenue_refunds_cost_profit_and_loss(self):
        today = timezone.now()
        delivered, _ = self._make_order(
            total='200.00',
            quantity=2,
            unit_price='100.00',
            status='delivered',
            invoice_number='INV-SUMMARY-DELIVERED',
        )
        returned, _ = self._make_order(
            total='50.00',
            quantity=1,
            unit_price='50.00',
            status='delivered',
            invoice_number='INV-SUMMARY-RETURNED',
        )
        cancelled, _ = self._make_order(
            total='90.00',
            quantity=1,
            unit_price='90.00',
            status='cancelled',
            invoice_number='INV-SUMMARY-CANCELLED',
        )
        Order.objects.filter(id=delivered.id).update(created_at=today)
        Order.objects.filter(id=returned.id).update(created_at=today)
        Order.objects.filter(id=cancelled.id).update(created_at=today)
        return_request = ReturnRequest.objects.create(
            customer=self.customer,
            order=returned,
            status='approved',
            approved_at=today,
            total_refund_amount='50.00',
        )
        ReturnRequestItem.objects.create(
            return_request=return_request,
            order_item=returned.items.first(),
            quantity=1,
            unit_refund_amount='50.00',
            subtotal_refund_amount='50.00',
        )

        response = self.client.get(
            f'/api/orders/reports/sales-summary/?from={today.date().isoformat()}&to={today.date().isoformat()}'
        )

        self.assertEqual(response.status_code, 200)
        totals = response.data['totals']
        self.assertEqual(totals['revenue'], '250.00')
        self.assertEqual(totals['refunds'], '50.00')
        self.assertEqual(totals['cost'], '180.00')
        self.assertEqual(totals['profit'], '20.00')
        self.assertEqual(totals['loss'], '0.00')
        self.assertEqual(totals['orders_count'], 2)
        self.assertEqual(totals['units_sold'], 3)
        self.assertEqual(len(response.data['series']), 1)
        self.assertEqual(response.data['series'][0]['profit'], '20.00')
