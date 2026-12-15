"""
WSGI config for SoleVault Django backend.
Exposes both ``application`` (standard WSGI) and ``app`` (Vercel Python runtime).
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

application = get_wsgi_application()

# Initialize stateless demo SQLite database only when running on Vercel without an external DB
from config.demo_bootstrap import ensure_demo_database  # noqa: E402
ensure_demo_database()

app = application
