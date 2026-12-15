import logging
from datetime import timedelta

from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
from django.db.models import Prefetch
from django.http import HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import generics, status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from config.permissions import IsCustomer, IsCustomerOrGuest, IsProductManager, IsSalesManager
from config.security import CheckoutThrottle, InvoicePdfThrottle
from products.models import Sneaker, SneakerImage
from products.pricing import is_manager_user
from products.querysets import sneaker_summary_queryset
from .domain import (
    DomainError,
    cancel_customer_order,
    compute_sales_summary,
    create_customer_return_request,
    transition_delivery,
    transition_return_request,
)
from .models import Invoice, Order, OrderItem, ReturnRequest, ReturnRequestItem
from .serializers import (
    DeliverySerializer,
    InvoiceListSerializer,
    OrderCreateSerializer,
    OrderSerializer,
    ReturnRequestSerializer,
)
from .services import email_invoice_pdf, get_invoice_pdf_bytes

logger = logging.getLogger(__name__)


def parse_report_range(request):
    today = timezone.localdate()
    from_raw = request.query_params.get('from')
    to_raw = request.query_params.get('to')
    from_date = parse_date(from_raw) if from_raw else today - timedelta(days=30)
    to_date = parse_date(to_raw) if to_raw else today

    if from_date is None or to_date is None:
        return None, None, Response(
            {'detail': 'Use YYYY-MM-DD dates for from and to.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if from_date > to_date:
        return None, None, Response(
            {'detail': 'from must be before or equal to to.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return from_date, to_date, None


def optimized_order_queryset():
    return (
        Order.objects.select_related('customer', 'invoice')
        .prefetch_related(
            Prefetch(
                'items',
                queryset=OrderItem.objects.select_related('size').prefetch_related(
                    Prefetch(
                        'sneaker',
                        queryset=sneaker_summary_queryset(
                            Sneaker.objects.select_related('brand', 'category')
                        ),
                    ),
                    Prefetch(
                        'return_request_items',
                        queryset=ReturnRequestItem.objects.select_related('return_request'),
                        to_attr='prefetched_return_request_items',
                    ),
                ),
            ),
            Prefetch(
                'return_requests',
                queryset=ReturnRequest.objects.prefetch_related('items'),
                to_attr='prefetched_return_requests',
            ),
        )
    )


def return_request_queryset():
    return ReturnRequest.objects.select_related('customer', 'order').prefetch_related(
        Prefetch(
            'items',
            queryset=ReturnRequestItem.objects.select_related(
                'order_item__sneaker__brand',
                'order_item__size',
            ),
        )
    )


def _normalize_return_items_payload(request):
    if not isinstance(request.data, dict):
        return []
    if isinstance(request.data.get('items'), list):
        return request.data.get('items')
    if request.data.get('order_item_id') is not None:
        return [{
            'order_item_id': request.data.get('order_item_id'),
            'quantity': request.data.get('quantity', 1),
        }]
    return []


# ─── Orders ───────────────────────────────────────────────────────────────────

class OrderListView(generics.ListAPIView):
    """
    GET /api/orders/
    Customers see their own orders. Managers see all orders.
    """
    serializer_class = OrderSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        base_queryset = optimized_order_queryset()
        user = self.request.user
        if is_manager_user(user):
            return base_queryset
        return base_queryset.filter(customer=user)


INVOICE_RECEIPT_SIGNER = TimestampSigner(salt='solevault-invoice-receipt')
INVOICE_RECEIPT_MAX_AGE_SECONDS = 60 * 60 * 24  # 24 hours


def sign_invoice_download_token(invoice_id):
    return INVOICE_RECEIPT_SIGNER.sign(str(invoice_id))


def verify_invoice_download_token(token, invoice_id):
    if not token:
        return False
    try:
        unsigned = INVOICE_RECEIPT_SIGNER.unsign(token, max_age=INVOICE_RECEIPT_MAX_AGE_SECONDS)
    except (BadSignature, SignatureExpired):
        return False
    return unsigned == str(invoice_id)


class OrderCreateView(generics.CreateAPIView):
    """
    POST /api/orders/create/
    Customers and guests. Returns the full order plus invoice_number and a signed receipt token.
    """
    serializer_class = OrderCreateSerializer
    permission_classes = [IsCustomerOrGuest]
    throttle_classes = [CheckoutThrottle]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        order = serializer.save()
        order = optimized_order_queryset().get(pk=order.pk)
        data = OrderSerializer(order, context={'request': request}).data
        try:
            data['invoice_id'] = order.invoice.id
            data['invoice_number'] = order.invoice.invoice_number
            data['invoice_download_token'] = sign_invoice_download_token(order.invoice.id)
        except Exception:
            data['invoice_id'] = None
            data['invoice_number'] = None
            data['invoice_download_token'] = None
        try:
            email_invoice_pdf(order.invoice)
            data['invoice_email_sent'] = True
        except Exception:
            logger.exception('Invoice email failed for order %s', order.id)
            data['invoice_email_sent'] = False
            data['invoice_email_error'] = 'Invoice email could not be sent.'
        return Response(data, status=status.HTTP_201_CREATED)


class OrderDetailView(generics.RetrieveAPIView):
    """
    GET /api/orders/<pk>/
    """
    serializer_class = OrderSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        base_queryset = optimized_order_queryset()
        user = self.request.user
        if is_manager_user(user):
            return base_queryset
        return base_queryset.filter(customer=user)


@api_view(['POST'])
@permission_classes([IsCustomer])
def cancel_order(request, pk):
    """
    POST /api/orders/<pk>/cancel/
    Customers can cancel pending or processing orders.
    """
    try:
        order = cancel_customer_order(order_id=pk, customer=request.user)
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    order = optimized_order_queryset().get(pk=order.pk)
    return Response(OrderSerializer(order, context={'request': request}).data)


# ─── Returns & Refunds ────────────────────────────────────────────────────────

@api_view(['POST'])
@permission_classes([IsCustomer])
def create_return_request(request, pk):
    """
    POST /api/orders/<pk>/returns/
    Customer requests a partial item-level return within 30 days of delivery.
    """
    try:
        return_request = create_customer_return_request(
            order_id=pk,
            customer=request.user,
            raw_items=_normalize_return_items_payload(request),
            full_order=False,
        )
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    return_request = return_request_queryset().get(pk=return_request.pk)
    return Response(ReturnRequestSerializer(return_request).data, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsCustomer])
def request_refund(request, pk):
    """
    Backward-compatible full-order refund request.
    """
    try:
        return_request = create_customer_return_request(
            order_id=pk,
            customer=request.user,
            full_order=True,
        )
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    return_request = return_request_queryset().get(pk=return_request.pk)
    return Response(ReturnRequestSerializer(return_request).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsSalesManager])
def return_request_list(request):
    queryset = return_request_queryset()
    status_filter = (request.query_params.get('status') or '').strip().lower()
    if status_filter:
        if status_filter not in {'requested', 'received', 'approved', 'rejected'}:
            return Response({'detail': 'Invalid return request status.'}, status=400)
        queryset = queryset.filter(status=status_filter)
    return Response(ReturnRequestSerializer(queryset, many=True).data)


@api_view(['GET', 'PATCH'])
@permission_classes([IsSalesManager])
def return_request_detail(request, pk):
    if request.method == 'GET':
        try:
            return_request = return_request_queryset().get(pk=pk)
        except ReturnRequest.DoesNotExist:
            return Response({'detail': 'Not found.'}, status=404)
        return Response(ReturnRequestSerializer(return_request).data)

    new_status = request.data.get('status')
    manager_note = request.data.get('manager_note')
    try:
        return_request = transition_return_request(
            return_request_id=pk,
            new_status=new_status,
            manager_note=manager_note,
        )
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    return_request = return_request_queryset().get(pk=return_request.pk)
    return Response(ReturnRequestSerializer(return_request).data)


@api_view(['POST'])
@permission_classes([IsSalesManager])
def approve_refund(request, pk):
    """
    Backward-compatible endpoint: approve the oldest open return for an order.
    """
    candidate = (
        ReturnRequest.objects
        .filter(order_id=pk, status__in=['requested', 'received'])
        .order_by('requested_at')
        .first()
    )
    if candidate is None:
        return Response({'detail': 'Order is not awaiting refund.'}, status=400)

    try:
        return_request = transition_return_request(
            return_request_id=candidate.pk,
            new_status='approved',
        )
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    return_request = return_request_queryset().get(pk=return_request.pk)
    return Response(ReturnRequestSerializer(return_request).data)


# ─── Invoices ─────────────────────────────────────────────────────────────────

class InvoiceListView(generics.ListAPIView):
    """
    GET /api/orders/invoices/
    Sales managers can filter by date: ?from=2024-01-01&to=2024-12-31
    """
    serializer_class = InvoiceListSerializer
    permission_classes = [IsSalesManager]

    def get_queryset(self):
        qs = Invoice.objects.select_related('order__customer').only(
            'id',
            'invoice_number',
            'issued_at',
            'pdf_path',
            'notes',
            'order__id',
            'order__customer_id',
            'order__customer__email',
            'order__guest_name',
            'order__guest_email',
            'order__status',
            'order__total_price',
            'order__delivery_address',
            'order__credit_card_last4',
            'order__created_at',
            'order__updated_at',
        )
        from_raw = self.request.query_params.get('from')
        to_raw = self.request.query_params.get('to')
        if from_raw:
            parsed_from = parse_date(from_raw)
            if parsed_from is None:
                raise ValidationError({'from': 'Use YYYY-MM-DD format.'})
            qs = qs.filter(issued_at__date__gte=parsed_from)
        if to_raw:
            parsed_to = parse_date(to_raw)
            if parsed_to is None:
                raise ValidationError({'to': 'Use YYYY-MM-DD format.'})
            qs = qs.filter(issued_at__date__lte=parsed_to)
        return qs


@api_view(['GET'])
@permission_classes([AllowAny])
@throttle_classes([InvoicePdfThrottle])
def invoice_pdf(request, pk):
    """
    GET /api/orders/invoices/<pk>/pdf/
    Accessible to Sales Managers or callers presenting a valid signed receipt ?token=...
    """
    token = (request.query_params.get('token') or '').strip()
    is_sales_manager = bool(
        request.user and request.user.is_authenticated and request.user.role == 'sales_manager'
    )
    has_valid_token = verify_invoice_download_token(token, pk)

    if not is_sales_manager and not has_valid_token:
        if not request.user or not request.user.is_authenticated:
            return Response(
                {'detail': 'Authentication credentials were not provided.'},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        return Response(
            {'detail': 'You do not have permission to perform this action.'},
            status=status.HTTP_403_FORBIDDEN,
        )

    try:
        invoice = Invoice.objects.select_related('order__customer').get(pk=pk)
    except Invoice.DoesNotExist:
        return Response({'detail': 'Not found.'}, status=404)

    pdf_bytes = get_invoice_pdf_bytes(invoice)
    response = HttpResponse(pdf_bytes, content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="{invoice.invoice_number}.pdf"'
    return response


@api_view(['GET'])
@permission_classes([IsSalesManager])
def sales_summary_report(request):
    """
    GET /api/orders/reports/sales-summary/?from=YYYY-MM-DD&to=YYYY-MM-DD
    Revenue excludes cancelled and failed orders. Profit subtracts product cost and approved refunds.
    """
    from_date, to_date, error_response = parse_report_range(request)
    if error_response is not None:
        return error_response

    try:
        report = compute_sales_summary(from_date=from_date, to_date=to_date)
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    return Response(report)


# ─── Deliveries ───────────────────────────────────────────────────────────────

def delivery_order_queryset():
    return (
        Order.objects.select_related('invoice')
        .only(
            'id',
            'status',
            'tracking_number',
            'delivery_address',
            'is_completed',
            'dispatched_at',
            'delivered_at',
            'delivery_notes',
            'customer_id',
            'total_price',
            'created_at',
            'invoice__invoice_number',
        )
        .prefetch_related(
            Prefetch(
                'items',
                queryset=OrderItem.objects.select_related('sneaker__brand').only(
                    'id',
                    'order_id',
                    'sneaker_id',
                    'sneaker__id',
                    'sneaker__name',
                    'sneaker__brand_id',
                    'sneaker__brand__id',
                    'sneaker__brand__name',
                    'quantity',
                ),
            )
        )
        .prefetch_related(
            Prefetch(
                'items__sneaker__images',
                queryset=SneakerImage.objects.order_by('-is_primary', 'order', 'id'),
                to_attr='prefetched_images',
            )
        )
        .order_by('-id')
    )


class DeliveryListView(generics.ListAPIView):
    """
    GET /api/orders/deliveries/
    Product managers only.
    """
    serializer_class = DeliverySerializer
    permission_classes = [IsProductManager]

    def get_queryset(self):
        queryset = delivery_order_queryset()
        status_filter = (self.request.query_params.get('status') or '').strip().lower()
        if status_filter:
            queryset = queryset.filter(status=status_filter)
        return queryset


@api_view(['PATCH'])
@permission_classes([IsProductManager])
def update_delivery(request, pk):
    """
    PATCH /api/orders/deliveries/<pk>/
    Product managers update delivery status.
    """
    new_status = request.data.get('status')
    parsed_completed = None
    if 'is_completed' in request.data:
        raw_completed = request.data.get('is_completed')
        if isinstance(raw_completed, bool):
            parsed_completed = raw_completed
        elif isinstance(raw_completed, str):
            lowered = raw_completed.strip().lower()
            if lowered in {'true', '1', 'yes'}:
                parsed_completed = True
            elif lowered in {'false', '0', 'no'}:
                parsed_completed = False
            else:
                return Response({'detail': 'Invalid is_completed value.'}, status=400)
        else:
            return Response({'detail': 'Invalid is_completed value.'}, status=400)

    tracking_kwarg = request.data.get('tracking_number') if 'tracking_number' in request.data else ...
    notes_kwarg = request.data.get('notes') if 'notes' in request.data else ...

    try:
        order = transition_delivery(
            order_id=pk,
            new_status=new_status,
            is_completed=parsed_completed,
            tracking_number=tracking_kwarg,
            notes=notes_kwarg,
        )
    except DomainError as exc:
        return Response({'detail': exc.detail}, status=exc.status_code)

    order = delivery_order_queryset().get(pk=order.pk)
    return Response(DeliverySerializer(order, context={'request': request}).data)
