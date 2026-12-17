"""
Server-side API Security, Scoped Rate Limiting, and Automatic IP Ban Protection.

Provides defense-in-depth behind Vercel's edge DDoS/WAF layer:
- Reliable client IP extraction (respecting Vercel's trusted proxy headers)
- Static IP/CIDR blocklist via BLOCKED_IPS environment variable
- Automatic temporary IP banning on repeated exploit probes, auth failures, or 429 bursts
- Scoped DRF throttles for auth, guest/customer checkout, payment verification, and PDF generation
- Security response headers (Permissions-Policy, X-Content-Type-Options, Referrer-Policy)
"""

import ipaddress
import logging
import time

from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse
from rest_framework.throttling import SimpleRateThrottle

logger = logging.getLogger(__name__)

EXPLOIT_PROBE_PREFIXES = (
    '/.env',
    '/.git',
    '/.aws',
    '/wp-admin',
    '/wp-login',
    '/wp-content',
    '/xmlrpc.php',
    '/phpmyadmin',
    '/pma',
    '/cgi-bin',
    '/actuator',
)

STRIKE_WINDOW_SECONDS = 600       # 10 minutes
BAN_THRESHOLD_STRIKES = 12        # 12 abusive events in 10 min -> temp ban
PROBE_STRIKE_WEIGHT = 4           # 3 exploit probes -> immediate temp ban
DEFAULT_BAN_SECONDS = 900         # 15 minutes


def get_client_ip(request):
    """
    Extract the client IP address.
    On Vercel, x-vercel-forwarded-for / x-forwarded-for contains the verified edge client IP.
    """
    vercel_ip = request.META.get('HTTP_X_VERCEL_FORWARDED_FOR')
    if vercel_ip:
        return vercel_ip.split(',')[0].strip()

    forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR')
    if forwarded_for:
        return forwarded_for.split(',')[0].strip()

    return (request.META.get('REMOTE_ADDR') or '127.0.0.1').strip()


def _parse_blocked_networks():
    raw_list = getattr(settings, 'BLOCKED_IPS', []) or []
    networks = []
    for entry in raw_list:
        try:
            networks.append(ipaddress.ip_network(entry.strip(), strict=False))
        except ValueError:
            logger.warning('Ignoring invalid BLOCKED_IPS entry: %s', entry)
    return networks


def is_ip_statically_blocked(ip_str):
    if not ip_str:
        return False
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    return any(ip_obj in net for net in _parse_blocked_networks())


def _ban_cache_key(ip_str):
    return f'sv:ip_ban:{ip_str}'


def _strike_cache_key(ip_str):
    return f'sv:ip_strikes:{ip_str}'


def record_ip_strike(ip_str, weight=1, ban_seconds=DEFAULT_BAN_SECONDS):
    """Increment abuse strike counter for an IP; ban temporarily once threshold is crossed."""
    key = _strike_cache_key(ip_str)
    current = cache.get(key, 0) + weight
    cache.set(key, current, timeout=STRIKE_WINDOW_SECONDS)
    if current >= BAN_THRESHOLD_STRIKES:
        ban_until = int(time.time()) + ban_seconds
        cache.set(_ban_cache_key(ip_str), ban_until, timeout=ban_seconds)
        logger.warning('Temporarily banned IP %s for %ss (%s strikes).', ip_str, ban_seconds, current)
        return True
    return False


def get_ip_ban_remaining_seconds(ip_str):
    ban_until = cache.get(_ban_cache_key(ip_str))
    if not ban_until:
        return 0
    remaining = int(ban_until - time.time())
    return max(remaining, 0)


class IPAbuseProtectionMiddleware:
    """
    Blocks statically banned IPs, temporarily bans abusive IPs that repeatedly trigger
    429s / auth failures / exploit probes, and attaches defense-in-depth security headers.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        enabled = getattr(settings, 'IP_ABUSE_PROTECTION_ENABLED', not settings.RUNNING_TESTS)
        client_ip = get_client_ip(request)
        path_lower = (request.path or '').lower()

        if enabled:
            if is_ip_statically_blocked(client_ip):
                return JsonResponse(
                    {'detail': 'Access denied.'},
                    status=403,
                )

            remaining = get_ip_ban_remaining_seconds(client_ip)
            if remaining > 0:
                response = JsonResponse(
                    {'detail': 'Too many suspicious requests. Your IP is temporarily blocked.'},
                    status=403,
                )
                response['Retry-After'] = str(remaining)
                return response

            if any(path_lower.startswith(prefix) for prefix in EXPLOIT_PROBE_PREFIXES):
                record_ip_strike(client_ip, weight=PROBE_STRIKE_WEIGHT, ban_seconds=1800)
                return JsonResponse({'detail': 'Forbidden.'}, status=403)

        response = self.get_response(request)

        if enabled:
            if response.status_code == 429:
                record_ip_strike(client_ip, weight=2)
            elif response.status_code in (400, 401) and path_lower.startswith('/api/auth/login'):
                record_ip_strike(client_ip, weight=2)
            elif (
                request.method == 'POST'
                and path_lower.startswith('/admin/login')
                and response.status_code != 302
            ):
                record_ip_strike(client_ip, weight=2)

        response.setdefault('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
        response.setdefault('X-Content-Type-Options', 'nosniff')
        response.setdefault('Referrer-Policy', 'strict-origin-when-cross-origin')
        return response


# ─── Scoped DRF Throttles ─────────────────────────────────────────────────────

class ClientIPRateThrottle(SimpleRateThrottle):
    """Base IP-keyed scoped throttle that respects Vercel proxy headers."""

    def get_cache_key(self, request, view):
        ident = (
            f'user:{request.user.pk}'
            if getattr(request, 'user', None) and request.user.is_authenticated
            else f'ip:{get_client_ip(request)}'
        )
        return self.cache_format % {'scope': self.scope, 'ident': ident}

    def allow_request(self, request, view):
        if getattr(settings, 'RUNNING_TESTS', False) and not getattr(settings, 'FORCE_THROTTLE_IN_TESTS', False):
            return True
        return super().allow_request(request, view)


class AuthLoginThrottle(ClientIPRateThrottle):
    scope = 'auth_login'


class AuthRegisterThrottle(ClientIPRateThrottle):
    scope = 'auth_register'


class CheckoutThrottle(ClientIPRateThrottle):
    scope = 'checkout'


class PaymentThrottle(ClientIPRateThrottle):
    scope = 'payment'


class InvoicePdfThrottle(ClientIPRateThrottle):
    scope = 'invoice_pdf'
