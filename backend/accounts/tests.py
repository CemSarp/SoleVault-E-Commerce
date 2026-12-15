from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

User = get_user_model()


class AccountsAuthTests(APITestCase):
    def setUp(self):
        self.register_payload = {
            'email': 'Alice.Test@Example.com',
            'username': 'alicetest',
            'first_name': 'Alice',
            'last_name': 'Runner',
            'password': 'StrongPassword!99',
        }

    def test_register_normalizes_email_and_forces_customer_role(self):
        payload = {**self.register_payload, 'role': 'sales_manager'}
        res = self.client.post('/api/auth/register/', payload, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data['user']['email'], 'alice.test@example.com')
        self.assertEqual(res.data['user']['role'], 'customer')
        self.assertIn('access', res.data)
        self.assertIn('refresh', res.data)

    def test_register_rejects_case_insensitive_duplicate_email(self):
        self.client.post('/api/auth/register/', self.register_payload, format='json')
        dup = {**self.register_payload, 'email': 'alice.test@example.com', 'username': 'alice2'}
        res = self.client.post('/api/auth/register/', dup, format='json')
        self.assertEqual(res.status_code, 400)

    def test_login_case_insensitive_updates_last_login_and_inactive_returns_403(self):
        user = User.objects.create_user(
            email='case@example.com',
            username='caseuser',
            first_name='Case',
            last_name='User',
            password='StrongPassword!99',
            role='customer',
        )
        self.assertIsNone(user.last_login)

        res = self.client.post('/api/auth/login/', {
            'email': 'CASE@EXAMPLE.COM',
            'password': 'StrongPassword!99',
        }, format='json')
        self.assertEqual(res.status_code, 200)
        user.refresh_from_db()
        self.assertIsNotNone(user.last_login)

        user.is_active = False
        user.save(update_fields=['is_active'])
        res_inactive = self.client.post('/api/auth/login/', {
            'email': 'case@example.com',
            'password': 'StrongPassword!99',
        }, format='json')
        self.assertEqual(res_inactive.status_code, 403)

    def test_logout_validates_payload_and_blacklists_token(self):
        reg = self.client.post('/api/auth/register/', self.register_payload, format='json')
        access = reg.data['access']
        refresh = reg.data['refresh']
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access}')

        # Null / non-string refresh returns 400, not 500
        bad = self.client.post('/api/auth/logout/', {'refresh': None}, format='json')
        self.assertEqual(bad.status_code, 400)

        ok = self.client.post('/api/auth/logout/', {'refresh': refresh}, format='json')
        self.assertEqual(ok.status_code, 200)

        # Reusing blacklisted refresh fails
        again = self.client.post('/api/auth/token/refresh/', {'refresh': refresh}, format='json')
        self.assertEqual(again.status_code, 401)

    def test_change_password_blacklists_existing_refresh_tokens(self):
        reg = self.client.post('/api/auth/register/', self.register_payload, format='json')
        access = reg.data['access']
        refresh = reg.data['refresh']
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access}')

        res = self.client.post('/api/auth/change-password/', {
            'old_password': 'StrongPassword!99',
            'new_password': 'EvenStrongerPassword!88',
            'new_password2': 'EvenStrongerPassword!88',
        }, format='json')
        self.assertEqual(res.status_code, 200)

        stale = self.client.post('/api/auth/token/refresh/', {'refresh': refresh}, format='json')
        self.assertEqual(stale.status_code, 401)
