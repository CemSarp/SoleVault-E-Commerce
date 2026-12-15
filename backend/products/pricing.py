"""
Deep Pricing & Media module.

Single authoritative implementation for:
- Effective / discounted price calculation (Decimal HALF_UP, 100%-discount safe)
- Money formatting
- Media URL resolution across products, cart, and orders
- Role-based pricing field enforcement
"""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from django.conf import settings

QUANT = Decimal('0.01')
HUNDRED = Decimal('100')

# Fields product managers cannot alter on update
PRICING_FIELDS = frozenset({'price', 'original_price', 'cost_price', 'discount_percentage'})

# Retail pricing fields product managers cannot set even when creating a sneaker
# (cost_price IS set by product managers at onboarding; sales managers own retail price & discounts)
RETAIL_PRICING_FIELDS = frozenset({'price', 'original_price', 'discount_percentage'})

MANAGER_ROLES = frozenset({'product_manager', 'sales_manager'})


def to_decimal(value, default=Decimal('0.00')):
    if value is None or value == '':
        return default
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return default


def calculate_discounted_price(price, discount_percentage):
    """
    Compute the customer-facing discounted price using Decimal ROUND_HALF_UP.
    Returns None when price is None.
    Correctly returns Decimal('0.00') for a 100% discount.
    """
    if price is None:
        return None
    price_dec = to_decimal(price, default=None)
    if price_dec is None:
        return None
    discount_dec = to_decimal(discount_percentage, default=Decimal('0'))
    if discount_dec <= 0:
        return price_dec.quantize(QUANT, rounding=ROUND_HALF_UP)
    if discount_dec >= HUNDRED:
        return Decimal('0.00')
    net = price_dec * (HUNDRED - discount_dec) / HUNDRED
    return net.quantize(QUANT, rounding=ROUND_HALF_UP)


def effective_unit_price(sneaker):
    """
    Authoritative unit price for cart/order calculations.
    Never uses Python truthiness (`or`) so a 100% discount (0.00) stays 0.00.
    """
    return calculate_discounted_price(sneaker.price, sneaker.discount_percentage)


def format_money(value):
    amount = to_decimal(value).quantize(QUANT, rounding=ROUND_HALF_UP)
    return f'{amount:.2f}'


def format_currency(value):
    return f'${format_money(value)}'


def is_manager_user(user):
    return bool(
        user
        and getattr(user, 'is_authenticated', False)
        and getattr(user, 'role', None) in MANAGER_ROLES
    )


def find_blocked_pricing_fields(data, *, allow_cost_price=False):
    if not isinstance(data, dict):
        return []
    blocked_set = RETAIL_PRICING_FIELDS if allow_cost_price else PRICING_FIELDS
    return sorted(blocked_set.intersection(data.keys()))


def build_media_url(request, file_field):
    if not file_field:
        return None
    if isinstance(file_field, str):
        cleaned = file_field.strip()
        if not cleaned:
            return None
        if cleaned.startswith(('http://', 'https://')):
            return cleaned
        media_url = settings.MEDIA_URL
        if not media_url.endswith('/'):
            media_url = f'{media_url}/'
        relative = f'{media_url}{cleaned.lstrip("/")}'
        if request is None:
            return relative
        return request.build_absolute_uri(relative)
    name = getattr(file_field, 'name', '')
    if isinstance(name, str) and name.startswith(('http://', 'https://')):
        return name
    url = file_field.url
    if request is None:
        return url
    return request.build_absolute_uri(url)


def sanitize_image_url(url):
    """Allow only safe relative or http(s) URLs."""
    if not url or not isinstance(url, str):
        return ''
    trimmed = url.strip()
    lower = trimmed.lower()
    if lower.startswith(('http://', 'https://', '/')):
        return trimmed[:500]
    return ''
