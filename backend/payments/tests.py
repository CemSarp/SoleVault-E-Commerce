from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase


class PaymentVerifyTests(APITestCase):
    """
    Tests for POST /api/payments/verify/ (mock demo payment endpoint).
    Allows both guests and authenticated customers and validates card expiry only.
    """

    def setUp(self):
        self.customer = get_user_model().objects.create_user(
            email='pay-customer@test.com',
            username='pay_customer',
            first_name='Pay',
            last_name='Customer',
            password='StrongPass123!',
            role='customer',
        )
        self.client.force_authenticate(self.customer)

        self.valid_payload = {
            'card_number': '4111111111111111',
            'expiry_month': '12',
            'expiry_year': '28',
            'cvv': '123',
            'amount': '150.00',
        }

    # ── Guest & authenticated access ────────────────────────────────────

    def test_guest_request_is_allowed(self):
        self.client.force_authenticate(user=None)
        response = self.client.post('/api/payments/verify/', self.valid_payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['approved'])

    # ── Happy path ──────────────────────────────────────────────────────

    def test_valid_card_returns_approved_true(self):
        response = self.client.post('/api/payments/verify/', self.valid_payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['approved'])

    def test_valid_card_response_includes_transaction_id(self):
        response = self.client.post('/api/payments/verify/', self.valid_payload, format='json')
        self.assertIn('transaction_id', response.data)
        self.assertTrue(response.data['transaction_id'].startswith('TXN-'))

    def test_each_call_returns_unique_transaction_id(self):
        r1 = self.client.post('/api/payments/verify/', self.valid_payload, format='json')
        r2 = self.client.post('/api/payments/verify/', self.valid_payload, format='json')
        self.assertNotEqual(r1.data['transaction_id'], r2.data['transaction_id'])

    def test_response_includes_correct_last4(self):
        response = self.client.post('/api/payments/verify/', self.valid_payload, format='json')
        self.assertEqual(response.data['last4'], '1111')

    def test_card_number_with_spaces_is_accepted(self):
        payload = {**self.valid_payload, 'card_number': '4111 1111 1111 1111'}
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['approved'])
        self.assertEqual(response.data['last4'], '1111')

    def test_demo_card_and_cvv_formats_are_accepted_when_expiry_valid(self):
        payload = {
            'card_number': '1234',
            'expiry_month': '12',
            'expiry_year': '29',
            'cvv': '9',
        }
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['approved'])
        self.assertEqual(response.data['last4'], '1234')

    def test_four_digit_expiry_year_accepted(self):
        payload = {**self.valid_payload, 'expiry_month': '06', 'expiry_year': '2030'}
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['approved'])

    # ── Expiry validation (authoritative) ───────────────────────────────

    def test_expired_card_rejected(self):
        payload = {**self.valid_payload, 'expiry_month': '01', 'expiry_year': '2020'}
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(response.data['approved'])

    def test_invalid_month_rejected(self):
        payload = {**self.valid_payload, 'expiry_month': '13', 'expiry_year': '30'}
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(response.data['approved'])

    def test_missing_expiry_month_rejected(self):
        payload = {**self.valid_payload, 'expiry_month': ''}
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(response.data['approved'])

    def test_missing_expiry_year_rejected(self):
        payload = {**self.valid_payload, 'expiry_year': ''}
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertFalse(response.data['approved'])

    def test_missing_both_expiry_fields_rejected(self):
        payload = {
            k: v for k, v in self.valid_payload.items()
            if k not in ('expiry_month', 'expiry_year')
        }
        response = self.client.post('/api/payments/verify/', payload, format='json')
        self.assertEqual(response.status_code, 400)
