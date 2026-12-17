import os
import sys
from datetime import timedelta
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

# Load backend/.env only when not running on Vercel (Vercel injects env vars directly)
if not os.getenv('VERCEL'):
    load_dotenv(BASE_DIR / '.env')


def env_bool(key, default=False):
    value = os.getenv(key)
    if value is None:
        return default
    return value.strip().lower() in {'1', 'true', 'yes', 'on'}


def env_int(key, default=0):
    value = os.getenv(key)
    if value is None:
        return default
    try:
        return int(value)
    except ValueError:
        return default


def env_csv(key, default=''):
    return [item.strip() for item in os.getenv(key, default).split(',') if item.strip()]


IS_VERCEL = env_bool('VERCEL', False) or bool(os.getenv('VERCEL_ENV'))
DEBUG = env_bool('DJANGO_DEBUG', env_bool('DEBUG', False))
RUNNING_TESTS = 'test' in sys.argv
SECURITY_DEFAULTS_ENABLED = (not DEBUG) and (not RUNNING_TESTS)

SECRET_KEY = os.getenv('DJANGO_SECRET_KEY') or os.getenv('SECRET_KEY')
if not SECRET_KEY:
    if DEBUG or RUNNING_TESTS:
        SECRET_KEY = 'dev-local-only-1f86f20e-f120-4ce8-9bf6-c5cb3df2f365-4k7w'
    elif IS_VERCEL:
        SECRET_KEY = 'vercel-demo-ephemeral-key-set-django-secret-key-in-prod-9f2c8b1e'
    else:
        raise RuntimeError('Set DJANGO_SECRET_KEY or SECRET_KEY when DJANGO_DEBUG is false.')

ALLOWED_HOSTS = env_csv(
    'DJANGO_ALLOWED_HOSTS',
    os.getenv('ALLOWED_HOSTS', '127.0.0.1,localhost'),
)
if IS_VERCEL:
    for vercel_host in (
        os.getenv('VERCEL_URL'),
        os.getenv('VERCEL_BRANCH_URL'),
        os.getenv('VERCEL_PROJECT_PRODUCTION_URL'),
        '.vercel.app',
    ):
        if vercel_host and vercel_host not in ALLOWED_HOSTS:
            ALLOWED_HOSTS.append(vercel_host)

# ─── Applications ─────────────────────────────────────────────────────────────

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',

    # Third-party
    'rest_framework',
    'rest_framework_simplejwt',
    'rest_framework_simplejwt.token_blacklist',
    'corsheaders',

    # Local apps
    'accounts',
    'cart',
    'products',
    'orders',
    'payments',
]

# ─── Middleware ────────────────────────────────────────────────────────────────

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'config.security.IPAbuseProtectionMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

# ─── Database ─────────────────────────────────────────────────────────────────

def _build_database_config():
    database_url = (
        os.getenv('DATABASE_URL')
        or os.getenv('POSTGRES_URL')
        or os.getenv('POSTGRES_PRISMA_URL')
    )
    default_conn_max_age = 0 if (DEBUG or IS_VERCEL) else 60
    conn_max_age = env_int('DB_CONN_MAX_AGE', default_conn_max_age)
    conn_health_checks = env_bool('DB_CONN_HEALTH_CHECKS', not DEBUG)

    if database_url:
        parsed = urlparse(database_url)
        query = parse_qs(parsed.query)
        options = {}
        sslmode = query.get('sslmode', [None])[0]
        if sslmode:
            options['sslmode'] = sslmode
        elif parsed.hostname not in (None, 'localhost', '127.0.0.1'):
            options['sslmode'] = 'require'
        cfg = {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': unquote((parsed.path or '').lstrip('/')),
            'USER': unquote(parsed.username or ''),
            'PASSWORD': unquote(parsed.password or ''),
            'HOST': parsed.hostname or 'localhost',
            'PORT': str(parsed.port or 5432),
            'CONN_MAX_AGE': conn_max_age,
            'CONN_HEALTH_CHECKS': conn_health_checks,
            'DISABLE_SERVER_SIDE_CURSORS': IS_VERCEL,
        }
        if options:
            cfg['OPTIONS'] = options
        return cfg

    db_name = os.getenv('DB_NAME')
    db_host = os.getenv('DB_HOST', 'localhost')
    if IS_VERCEL and not db_name:
        return {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': '/tmp/solevault_demo.sqlite3',
        }

    cfg = {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': db_name,
        'USER': os.getenv('DB_USER'),
        'PASSWORD': os.getenv('DB_PASSWORD'),
        'HOST': db_host,
        'PORT': os.getenv('DB_PORT', '5432'),
        'CONN_MAX_AGE': conn_max_age,
        'CONN_HEALTH_CHECKS': conn_health_checks,
        'DISABLE_SERVER_SIDE_CURSORS': IS_VERCEL,
    }
    if db_host not in ('localhost', '127.0.0.1', ''):
        cfg['OPTIONS'] = {'sslmode': os.getenv('DB_SSLMODE', 'require')}
    return cfg


DATABASES = {
    'default': _build_database_config(),
}
DEMO_SQLITE_MODE = (
    IS_VERCEL
    and DATABASES['default'].get('ENGINE') == 'django.db.backends.sqlite3'
    and not RUNNING_TESTS
)
DJANGO_ADMIN_ENABLED = env_bool('DJANGO_ADMIN_ENABLED', not DEMO_SQLITE_MODE)

# ─── Custom User Model ────────────────────────────────────────────────────────

AUTH_USER_MODEL = 'accounts.User'

# ─── Password Validation ──────────────────────────────────────────────────────

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

# ─── Internationalisation ─────────────────────────────────────────────────────

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

# ─── Static & Media Files ─────────────────────────────────────────────────────

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# ─── Email ───────────────────────────────────────────────────────────────────

EMAIL_HOST = os.getenv('EMAIL_HOST', 'localhost')
EMAIL_PORT = env_int('EMAIL_PORT', 587)
EMAIL_HOST_USER = os.getenv('EMAIL_HOST_USER', '')
EMAIL_HOST_PASSWORD = os.getenv('EMAIL_HOST_PASSWORD', '')
EMAIL_USE_TLS = env_bool('EMAIL_USE_TLS', not DEBUG)
EMAIL_USE_SSL = env_bool('EMAIL_USE_SSL', False)
DEFAULT_FROM_EMAIL = os.getenv('DEFAULT_FROM_EMAIL', 'no-reply@solevault.local')
SMTP_CONFIGURED = bool(
    EMAIL_HOST_USER
    and EMAIL_HOST_PASSWORD
    and '*' not in EMAIL_HOST_PASSWORD
)
EMAIL_BACKEND = os.getenv(
    'EMAIL_BACKEND',
    'django.core.mail.backends.smtp.EmailBackend'
    if SMTP_CONFIGURED else
    'django.core.mail.backends.console.EmailBackend',
)

# ─── Django REST Framework ────────────────────────────────────────────────────

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticatedOrReadOnly',
    ),
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 20,
    'DEFAULT_THROTTLE_CLASSES': (
        [] if (DEBUG or RUNNING_TESTS) else [
            'rest_framework.throttling.AnonRateThrottle',
            'rest_framework.throttling.UserRateThrottle',
        ]
    ),
    'DEFAULT_THROTTLE_RATES': {
        'anon': os.getenv('DRF_THROTTLE_ANON', '90/minute'),
        'user': os.getenv('DRF_THROTTLE_USER', '240/minute'),
        'auth_login': os.getenv('DRF_THROTTLE_AUTH_LOGIN', '10/minute'),
        'auth_register': os.getenv('DRF_THROTTLE_AUTH_REGISTER', '5/minute'),
        'checkout': os.getenv('DRF_THROTTLE_CHECKOUT', '10/minute'),
        'payment': os.getenv('DRF_THROTTLE_PAYMENT', '15/minute'),
        'invoice_pdf': os.getenv('DRF_THROTTLE_INVOICE_PDF', '20/minute'),
    },
}

# ─── JWT Configuration ────────────────────────────────────────────────────────

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(minutes=60),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=7),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': True,
    'UPDATE_LAST_LOGIN': True,
    'AUTH_HEADER_TYPES': ('Bearer',),
    'AUTH_TOKEN_CLASSES': ('rest_framework_simplejwt.tokens.AccessToken',),
}

# ─── CORS & CSRF ──────────────────────────────────────────────────────────────

CORS_ALLOWED_ORIGINS = env_csv(
    'CORS_ALLOWED_ORIGINS',
    'http://localhost:5173,http://localhost:3000',
)
CORS_ALLOW_CREDENTIALS = False

CSRF_TRUSTED_ORIGINS = env_csv('CSRF_TRUSTED_ORIGINS', '')
if IS_VERCEL:
    for vercel_host in (
        os.getenv('VERCEL_URL'),
        os.getenv('VERCEL_BRANCH_URL'),
        os.getenv('VERCEL_PROJECT_PRODUCTION_URL'),
    ):
        if vercel_host:
            origin = f'https://{vercel_host}'
            if origin not in CSRF_TRUSTED_ORIGINS:
                CSRF_TRUSTED_ORIGINS.append(origin)
            if origin not in CORS_ALLOWED_ORIGINS:
                CORS_ALLOWED_ORIGINS.append(origin)

# ─── Security (production defaults) ───────────────────────────────────────────

BLOCKED_IPS = env_csv('BLOCKED_IPS', '')
IP_ABUSE_PROTECTION_ENABLED = env_bool('IP_ABUSE_PROTECTION_ENABLED', not RUNNING_TESTS)
DATA_UPLOAD_MAX_MEMORY_SIZE = env_int('DATA_UPLOAD_MAX_MEMORY_SIZE', 2 * 1024 * 1024)  # 2 MB
FILE_UPLOAD_MAX_MEMORY_SIZE = env_int('FILE_UPLOAD_MAX_MEMORY_SIZE', 2 * 1024 * 1024)  # 2 MB

SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
SECURE_HSTS_SECONDS = env_int(
    'DJANGO_SECURE_HSTS_SECONDS',
    31536000 if SECURITY_DEFAULTS_ENABLED else 0,
)
SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool(
    'DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS',
    SECURITY_DEFAULTS_ENABLED,
)
SECURE_HSTS_PRELOAD = env_bool('DJANGO_SECURE_HSTS_PRELOAD', SECURITY_DEFAULTS_ENABLED)
SECURE_SSL_REDIRECT = env_bool('DJANGO_SECURE_SSL_REDIRECT', SECURITY_DEFAULTS_ENABLED and not IS_VERCEL)
SESSION_COOKIE_SECURE = env_bool('DJANGO_SESSION_COOKIE_SECURE', SECURITY_DEFAULTS_ENABLED)
CSRF_COOKIE_SECURE = env_bool('DJANGO_CSRF_COOKIE_SECURE', SECURITY_DEFAULTS_ENABLED)
