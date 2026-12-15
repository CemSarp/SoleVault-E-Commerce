import uuid
from datetime import date

from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def verify_payment(request):
    if not isinstance(request.data, dict):
        return Response({'approved': False, 'reason': 'Invalid payment payload.'}, status=400)

    card_number = str(request.data.get('card_number', '')).replace(' ', '').replace('-', '').strip()
    expiry_month_raw = str(request.data.get('expiry_month', '')).strip()
    expiry_year_raw = str(request.data.get('expiry_year', '')).strip()
    cvv = str(request.data.get('cvv', '')).strip()

    if not card_number.isdigit() or not (13 <= len(card_number) <= 19):
        return Response({'approved': False, 'reason': 'Invalid card number.'}, status=400)

    if not expiry_month_raw.isdigit() or not expiry_year_raw.isdigit():
        return Response({'approved': False, 'reason': 'Invalid expiry date.'}, status=400)

    month = int(expiry_month_raw)
    year = int(expiry_year_raw)
    if len(expiry_year_raw) == 2:
        year += 2000

    today = date.today()
    if not (1 <= month <= 12) or (year, month) < (today.year, today.month):
        return Response({'approved': False, 'reason': 'Card expiry date is invalid or expired.'}, status=400)

    if not cvv.isdigit() or not (3 <= len(cvv) <= 4):
        return Response({'approved': False, 'reason': 'Invalid CVV.'}, status=400)

    return Response({
        'approved': True,
        'transaction_id': f'TXN-{uuid.uuid4().hex[:12].upper()}',
        'last4': card_number[-4:],
    })
