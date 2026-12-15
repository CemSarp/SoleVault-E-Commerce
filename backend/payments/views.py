import uuid
from datetime import date

from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from config.security import PaymentThrottle


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([PaymentThrottle])
def verify_payment(request):
    """
    Simulated demo payment verification.
    Allows both guests and authenticated shoppers; validates expiry date only
    (card number and CVV are accepted for realistic interactive demo display).
    """
    if not isinstance(request.data, dict):
        return Response({'approved': False, 'reason': 'Invalid payment payload.'}, status=400)

    raw_card = str(request.data.get('card_number', '')).strip()
    digits_only = ''.join(ch for ch in raw_card if ch.isdigit())
    expiry_month_raw = str(request.data.get('expiry_month', '')).strip()
    expiry_year_raw = str(request.data.get('expiry_year', '')).strip()

    if not expiry_month_raw.isdigit() or not expiry_year_raw.isdigit():
        return Response({'approved': False, 'reason': 'Invalid expiry date.'}, status=400)

    month = int(expiry_month_raw)
    year = int(expiry_year_raw)
    if len(expiry_year_raw) == 2:
        year += 2000

    today = date.today()
    if not (1 <= month <= 12) or (year, month) < (today.year, today.month):
        return Response({'approved': False, 'reason': 'Card expiry date is invalid or expired.'}, status=400)

    last4 = digits_only[-4:] if len(digits_only) >= 4 else (digits_only.zfill(4) if digits_only else '0000')

    return Response({
        'approved': True,
        'transaction_id': f'TXN-{uuid.uuid4().hex[:12].upper()}',
        'last4': last4,
    })
