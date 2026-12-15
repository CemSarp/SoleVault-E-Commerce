import logging
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.core.mail import EmailMessage, get_connection
from django.db import IntegrityError, transaction
from django.db.models import DecimalField, ExpressionWrapper, F, Prefetch, ProtectedError, Q
from django.db.models.functions import Coalesce
from django.http import Http404
from rest_framework import filters, generics, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from config.permissions import IsCustomer, IsProductManager, IsSalesManager
from .models import Brand, Category, Review, Sneaker, SneakerImage, SneakerSize, Wishlist
from .pricing import (
    find_blocked_pricing_fields,
    format_currency,
    is_manager_user,
)
from .querysets import sneaker_detail_queryset, sneaker_summary_queryset
from .serializers import (
    BrandSerializer,
    CategorySerializer,
    ReviewSerializer,
    SneakerBatchDiscountSerializer,
    SneakerDetailSerializer,
    SneakerImageManageSerializer,
    SneakerListSerializer,
    SneakerPriceUpdateSerializer,
    SneakerSizeCreateSerializer,
    SneakerSizeStockSerializer,
    WishlistSerializer,
)

logger = logging.getLogger(__name__)
MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB


def send_discount_email(customer_email, sneaker, connection=None):
    new_price = format_currency(sneaker.discounted_price)
    subject = f'Discount on {sneaker.name}'
    body = (
        f'Good news from SoleVault.\n\n'
        f'{sneaker.brand.name} {sneaker.name} now has a '
        f'{sneaker.discount_percentage}% discount. '
        f'The new price is {new_price}.\n\n'
        f'SoleVault'
    )
    message = EmailMessage(
        subject=subject,
        body=body,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[customer_email],
        connection=connection,
    )
    message.send(fail_silently=False)


def notify_discount_watchers(sneaker, connection=None):
    if (
        sneaker.price is None
        or not sneaker.discount_percentage
        or sneaker.discount_percentage <= 0
    ):
        return {'notification_count': 0, 'failed_notification_count': 0}

    wishlist_items = list(
        Wishlist.objects.filter(sneaker=sneaker)
        .select_related('customer')
        .exclude(customer__email='')
    )
    if not wishlist_items:
        return {'notification_count': 0, 'failed_notification_count': 0}

    notified = 0
    failed = 0
    own_connection = connection is None
    if own_connection:
        connection = get_connection(fail_silently=False)

    try:
        for item in wishlist_items:
            try:
                send_discount_email(item.customer.email, sneaker, connection=connection)
                notified += 1
            except Exception:
                failed += 1
                logger.exception(
                    'Discount notification failed for sneaker %s and customer %s',
                    sneaker.id,
                    item.customer_id,
                )
    finally:
        if own_connection:
            try:
                connection.close()
            except Exception:
                pass

    return {'notification_count': notified, 'failed_notification_count': failed}


def ensure_primary_image(sneaker, preferred_image_id=None):
    """
    Enforce "at most one primary" and keep one primary when images exist.
    Locks the sneaker row inside the caller's transaction to prevent races.
    """
    Sneaker.objects.select_for_update().filter(pk=sneaker.pk).exists()
    images = sneaker.images.order_by('order', 'id')
    if not images.exists():
        return

    if preferred_image_id is not None:
        images.exclude(id=preferred_image_id).update(is_primary=False)
        images.filter(id=preferred_image_id).update(is_primary=True)
        return

    current_primary = images.filter(is_primary=True).first()
    if current_primary:
        images.exclude(id=current_primary.id).update(is_primary=False)
        return

    first_image = images.first()
    images.exclude(id=first_image.id).update(is_primary=False)
    images.filter(id=first_image.id).update(is_primary=True)


def _parse_int_list(raw_values, param_name):
    parsed = []
    for raw in raw_values:
        try:
            value = int(raw)
        except (TypeError, ValueError):
            raise ValidationError({param_name: f'Invalid integer value "{raw}".'})
        parsed.append(value)
    return parsed


def _parse_decimal_param(raw, param_name):
    if raw is None or raw == '':
        return None
    try:
        return Decimal(str(raw))
    except (InvalidOperation, TypeError, ValueError):
        raise ValidationError({param_name: f'Invalid numeric value "{raw}".'})


# ─── Brands ───────────────────────────────────────────────────────────────────

class BrandListCreateView(generics.ListCreateAPIView):
    queryset = Brand.objects.all()
    serializer_class = BrandSerializer

    def get_permissions(self):
        if self.request.method == 'POST':
            return [IsProductManager()]
        return [AllowAny()]


class BrandDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = Brand.objects.all()
    serializer_class = BrandSerializer

    def get_permissions(self):
        if self.request.method == 'GET':
            return [AllowAny()]
        return [IsProductManager()]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        try:
            instance.delete()
        except ProtectedError:
            return Response(
                {'detail': 'Cannot delete this brand while sneakers are still assigned to it.'},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(status=status.HTTP_204_NO_CONTENT)


# ─── Categories ───────────────────────────────────────────────────────────────

class CategoryListCreateView(generics.ListCreateAPIView):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer

    def get_permissions(self):
        if self.request.method == 'POST':
            return [IsProductManager()]
        return [AllowAny()]


class CategoryDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = Category.objects.all()
    serializer_class = CategorySerializer

    def get_permissions(self):
        if self.request.method == 'GET':
            return [AllowAny()]
        return [IsProductManager()]


# ─── Sneakers ─────────────────────────────────────────────────────────────────

class SneakerListView(generics.ListAPIView):
    """
    GET /api/products/sneakers/
    Supports: ?search=air force, ?brand=1, ?category=2, ?min_price=50, ?max_price=200
    """
    serializer_class = SneakerListSerializer
    permission_classes = [AllowAny]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ['name', 'description', 'sku', 'model_number', 'brand__name', 'category__name']
    ordering_fields = ['effective_price', 'price', 'popularity_score', 'created_at']
    ordering = ['-popularity_score']

    def get_queryset(self):
        qs = sneaker_summary_queryset(Sneaker.objects.select_related('brand', 'category'))
        qs = qs.annotate(
            effective_price=ExpressionWrapper(
                F('price') * (Decimal('1.00') - Coalesce(F('discount_percentage'), Decimal('0.00')) / Decimal('100.00')),
                output_field=DecimalField(max_digits=10, decimal_places=2),
            )
        )

        include_inactive = self.request.query_params.get('include_inactive') == 'true'
        if not (include_inactive and is_manager_user(self.request.user)):
            qs = qs.filter(is_active=True)

        brand_ids = _parse_int_list(self.request.query_params.getlist('brand'), 'brand')
        category_ids = _parse_int_list(self.request.query_params.getlist('category'), 'category')
        size_filters = self.request.query_params.getlist('size')
        min_price = _parse_decimal_param(self.request.query_params.get('min_price'), 'min_price')
        max_price = _parse_decimal_param(self.request.query_params.get('max_price'), 'max_price')
        featured = self.request.query_params.get('featured')

        if brand_ids:
            qs = qs.filter(brand_id__in=brand_ids)
        if category_ids:
            qs = qs.filter(category_id__in=category_ids)
        if min_price is not None:
            qs = qs.filter(effective_price__gte=min_price)
        if max_price is not None:
            qs = qs.filter(effective_price__lte=max_price)
        if featured == 'true':
            qs = qs.filter(is_featured=True)

        if size_filters:
            size_query = Q()
            for raw_size in size_filters:
                if ':' not in raw_size:
                    continue
                size_system, size_value = raw_size.split(':', 1)
                size_system = size_system.strip().upper()
                size_value = size_value.strip()
                if not size_system or not size_value:
                    continue
                size_query |= Q(
                    sizes__size_system=size_system,
                    sizes__size=size_value,
                )
            if size_query:
                qs = qs.filter(size_query).distinct()

        return qs


class SneakerSizeOptionsView(generics.GenericAPIView):
    """
    GET /api/products/sizes/options/
    Returns distinct size options for active sneakers.
    """
    permission_classes = [AllowAny]

    def get(self, request, *args, **kwargs):
        size_options = (
            SneakerSize.objects.filter(sneaker__is_active=True)
            .values('size_system', 'size')
            .distinct()
            .order_by('size_system', 'size')
        )
        return Response(list(size_options))


class SneakerDetailView(generics.RetrieveUpdateDestroyAPIView):
    """
    GET    /api/products/sneakers/<id>/    — anyone (active only unless manager)
    PATCH  /api/products/sneakers/<id>/   — product manager
    DELETE /api/products/sneakers/<id>/   — product manager
    """
    serializer_class = SneakerDetailSerializer

    def get_queryset(self):
        qs = sneaker_detail_queryset(
            Sneaker.objects.select_related('brand', 'category').prefetch_related('sizes', 'images')
        )
        if not is_manager_user(self.request.user):
            qs = qs.filter(is_active=True)
        return qs

    def get_permissions(self):
        if self.request.method == 'GET':
            return [AllowAny()]
        return [IsProductManager()]

    def update(self, request, *args, **kwargs):
        blocked_fields = find_blocked_pricing_fields(request.data, allow_cost_price=False)
        if blocked_fields:
            return Response(
                {
                    'detail': (
                        'Product managers cannot update pricing fields. '
                        f'Blocked: {", ".join(blocked_fields)}.'
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().update(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        Sneaker.objects.filter(pk=instance.pk).update(view_count=F('view_count') + 1)
        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if not instance.is_active:
            return Response(status=status.HTTP_204_NO_CONTENT)
        instance.is_active = False
        instance.save(update_fields=['is_active', 'updated_at'])
        return Response(status=status.HTTP_204_NO_CONTENT)


class SneakerCreateView(generics.CreateAPIView):
    """
    POST /api/products/sneakers/create/
    Product managers only. Retail pricing fields are owned by sales managers.
    """
    queryset = Sneaker.objects.all()
    serializer_class = SneakerDetailSerializer
    permission_classes = [IsProductManager]

    def create(self, request, *args, **kwargs):
        blocked_fields = find_blocked_pricing_fields(request.data, allow_cost_price=True)
        if blocked_fields:
            return Response(
                {
                    'detail': (
                        'Product managers cannot set retail pricing fields. '
                        f'Blocked: {", ".join(blocked_fields)}.'
                    )
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        return super().create(request, *args, **kwargs)


class SneakerSizeStockUpdateView(generics.UpdateAPIView):
    queryset = SneakerSize.objects.select_related('sneaker')
    serializer_class = SneakerSizeStockSerializer
    permission_classes = [IsProductManager]
    http_method_names = ['patch']


class SneakerSizeCreateView(generics.CreateAPIView):
    queryset = SneakerSize.objects.select_related('sneaker')
    serializer_class = SneakerSizeCreateSerializer
    permission_classes = [IsProductManager]


class SneakerImageCreateView(generics.CreateAPIView):
    queryset = SneakerImage.objects.select_related('sneaker')
    serializer_class = SneakerImageManageSerializer
    permission_classes = [IsProductManager]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def perform_create(self, serializer):
        uploaded = self.request.FILES.get('image')
        if uploaded is not None and uploaded.size > MAX_IMAGE_UPLOAD_BYTES:
            raise ValidationError({'image': 'Image file size cannot exceed 5 MB.'})

        try:
            sneaker = Sneaker.objects.get(pk=self.kwargs['pk'])
        except Sneaker.DoesNotExist:
            raise Http404('Sneaker not found.')

        with transaction.atomic():
            image = serializer.save(sneaker=sneaker)
            preferred_id = image.id if image.is_primary else None
            ensure_primary_image(sneaker, preferred_id)


class SneakerImageDetailView(generics.RetrieveUpdateDestroyAPIView):
    queryset = SneakerImage.objects.select_related('sneaker')
    serializer_class = SneakerImageManageSerializer
    permission_classes = [IsProductManager]
    http_method_names = ['patch', 'delete']
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def perform_update(self, serializer):
        with transaction.atomic():
            image = serializer.save()
            preferred_id = image.id if image.is_primary else None
            ensure_primary_image(image.sneaker, preferred_id)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        sneaker = instance.sneaker
        with transaction.atomic():
            instance.delete()
            ensure_primary_image(sneaker)
        return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(['PATCH'])
@permission_classes([IsSalesManager])
def set_sneaker_price(request, pk):
    """
    PATCH /api/products/sneakers/<pk>/set-price/
    Body: { price, discount_percentage }
    Sales managers only.
    """
    try:
        sneaker = (
            sneaker_detail_queryset(
                Sneaker.objects.select_related('brand', 'category').prefetch_related('sizes', 'images')
            )
            .get(pk=pk)
        )
    except Sneaker.DoesNotExist:
        return Response({'detail': 'Not found.'}, status=status.HTTP_404_NOT_FOUND)

    serializer = SneakerPriceUpdateSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    validated = serializer.validated_data
    previous_discount = sneaker.discount_percentage or Decimal('0.00')
    update_fields = []

    if 'price' in validated:
        sneaker.price = validated['price']
        update_fields.append('price')
    if 'discount_percentage' in validated:
        sneaker.discount_percentage = validated['discount_percentage']
        update_fields.append('discount_percentage')

    if update_fields:
        update_fields.append('updated_at')
        sneaker.save(update_fields=update_fields)

    notification_summary = {'notification_count': 0, 'failed_notification_count': 0}
    if (
        'discount_percentage' in validated
        and sneaker.price is not None
        and sneaker.discount_percentage > 0
        and sneaker.discount_percentage >= previous_discount
    ):
        notification_summary = notify_discount_watchers(sneaker)

    response_data = SneakerDetailSerializer(sneaker, context={'request': request}).data
    response_data.update(notification_summary)
    return Response(response_data)


@api_view(['PATCH'])
@permission_classes([IsSalesManager])
def batch_discount_sneakers(request):
    """
    PATCH /api/products/sneakers/batch-discount/
    Body: { product_ids: [1, 2], discount_percentage: "15.00" }
    Sales managers only.
    """
    serializer = SneakerBatchDiscountSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    product_ids = serializer.validated_data['product_ids']
    discount_percentage = serializer.validated_data['discount_percentage']

    with transaction.atomic():
        sneakers = list(
            sneaker_summary_queryset(
                Sneaker.objects.filter(id__in=product_ids).select_related('brand', 'category')
            )
        )
        found_ids = {sneaker.id for sneaker in sneakers}
        missing_ids = [product_id for product_id in product_ids if product_id not in found_ids]
        if missing_ids:
            return Response(
                {'product_ids': [f'Unknown product id(s): {", ".join(map(str, missing_ids))}.']},
                status=status.HTTP_400_BAD_REQUEST,
            )

        Sneaker.objects.filter(id__in=product_ids).update(
            discount_percentage=discount_percentage
        )
        for sneaker in sneakers:
            sneaker.discount_percentage = discount_percentage

    notification_count = 0
    failed_notification_count = 0
    if discount_percentage > 0:
        connection = get_connection(fail_silently=False)
        try:
            for sneaker in sneakers:
                if sneaker.price is None:
                    continue
                summary = notify_discount_watchers(sneaker, connection=connection)
                notification_count += summary['notification_count']
                failed_notification_count += summary['failed_notification_count']
        finally:
            try:
                connection.close()
            except Exception:
                pass

    return Response({
        'updated_count': len(sneakers),
        'notification_count': notification_count,
        'failed_notification_count': failed_notification_count,
        'products': SneakerListSerializer(
            sneakers,
            many=True,
            context={'request': request},
        ).data,
    })


# ─── Wishlist ─────────────────────────────────────────────────────────────────

class WishlistView(generics.ListCreateAPIView):
    """
    GET  /api/products/wishlist/   — customer's wishlist
    POST /api/products/wishlist/   — add a sneaker { sneaker_id: X }
    """
    serializer_class = WishlistSerializer
    permission_classes = [IsCustomer]

    def get_queryset(self):
        return Wishlist.objects.filter(customer=self.request.user).prefetch_related(
            Prefetch(
                'sneaker',
                queryset=sneaker_summary_queryset(
                    Sneaker.objects.select_related('brand', 'category')
                ),
            )
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                serializer.save(customer=request.user)
        except IntegrityError:
            return Response(
                {'detail': 'This sneaker is already in your wishlist.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)


@api_view(['DELETE'])
@permission_classes([IsCustomer])
def wishlist_remove(request, pk):
    """
    DELETE /api/products/wishlist/<sneaker_pk>/
    """
    try:
        item = Wishlist.objects.get(customer=request.user, sneaker_id=pk)
        item.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    except Wishlist.DoesNotExist:
        return Response({'detail': 'Not in wishlist.'}, status=status.HTTP_404_NOT_FOUND)


# ─── Reviews ──────────────────────────────────────────────────────────────────

class ReviewListView(generics.ListAPIView):
    """
    GET /api/products/sneakers/<pk>/reviews/
    Returns only approved reviews publicly.
    """
    serializer_class = ReviewSerializer
    permission_classes = [AllowAny]

    def get_queryset(self):
        return (
            Review.objects.filter(
                sneaker_id=self.kwargs['pk'],
                status='approved',
            )
            .exclude(comment='')
            .select_related('customer', 'sneaker')
            .order_by('-created_at')
        )


class ReviewCreateView(generics.CreateAPIView):
    """
    POST /api/products/sneakers/<pk>/reviews/create/
    Customers only. Reviews with comments require product-manager approval.
    """
    serializer_class = ReviewSerializer
    permission_classes = [IsCustomer]

    def create(self, request, *args, **kwargs):
        try:
            sneaker = Sneaker.objects.get(pk=self.kwargs['pk'], is_active=True)
        except Sneaker.DoesNotExist:
            return Response({'detail': 'Sneaker not found.'}, status=status.HTTP_404_NOT_FOUND)

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        rating = serializer.validated_data['rating']
        comment = serializer.validated_data.get('comment', '').strip()

        review, created = Review.objects.get_or_create(
            sneaker=sneaker,
            customer=request.user,
            defaults={
                'rating': rating,
                'comment': comment,
                'status': 'pending' if comment else 'approved',
            },
        )

        if not created:
            review.rating = rating
            update_fields = ['rating', 'updated_at']
            if comment:
                review.comment = comment
                review.status = 'pending'
                update_fields.extend(['comment', 'status'])
            elif not review.comment:
                review.status = 'approved'
                update_fields.append('status')
            review.save(update_fields=update_fields)

        response_serializer = self.get_serializer(review)
        return Response(
            response_serializer.data,
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class PendingReviewListView(generics.ListAPIView):
    serializer_class = ReviewSerializer
    permission_classes = [IsProductManager]

    def get_queryset(self):
        return (
            Review.objects.filter(status='pending')
            .select_related('customer', 'sneaker')
            .order_by('-created_at')
        )


class ReviewManagementListView(generics.ListAPIView):
    """
    GET /api/products/reviews/
    Product managers can list all reviews, optionally filtered by status.
    """
    serializer_class = ReviewSerializer
    permission_classes = [IsProductManager]

    def get_queryset(self):
        queryset = Review.objects.select_related('customer', 'sneaker').order_by('-created_at')
        status_filter = (self.request.query_params.get('status') or '').strip().lower()
        if status_filter:
            if status_filter not in {'pending', 'approved', 'rejected'}:
                return Review.objects.none()
            queryset = queryset.filter(status=status_filter)
        return queryset


class ReviewDeleteView(generics.DestroyAPIView):
    queryset = Review.objects.all()
    serializer_class = ReviewSerializer
    permission_classes = [IsProductManager]
    http_method_names = ['delete']


@api_view(['DELETE'])
@permission_classes([IsProductManager])
def clear_rejected_reviews(request):
    deleted_count, _ = Review.objects.filter(status='rejected').delete()
    return Response({'deleted_count': deleted_count})


@api_view(['PATCH'])
@permission_classes([IsProductManager])
def moderate_review(request, pk):
    try:
        review = Review.objects.select_related('customer', 'sneaker').get(pk=pk)
    except Review.DoesNotExist:
        return Response({'detail': 'Not found.'}, status=status.HTTP_404_NOT_FOUND)

    new_status = request.data.get('status')
    if new_status not in ('pending', 'approved', 'rejected'):
        return Response(
            {'detail': 'Status must be pending, approved, or rejected.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    review.status = new_status
    review.save(update_fields=['status', 'updated_at'])
    return Response(ReviewSerializer(review).data)
