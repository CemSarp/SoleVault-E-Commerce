from decimal import Decimal

from django.db import transaction
from django.db.models import Prefetch
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from products.models import Sneaker, SneakerSize
from products.pricing import build_media_url, effective_unit_price, sanitize_image_url
from products.querysets import sneaker_summary_queryset
from .models import Cart, CartItem
from .serializers import (
    AddCartItemSerializer,
    CartSerializer,
    UpdateCartItemSerializer,
)


def get_user_cart(user):
    cart, _ = Cart.objects.get_or_create(user=user)
    return cart


def get_user_cart_with_items(user):
    cart_items = CartItem.objects.select_related('size', 'sneaker').order_by('created_at', 'id')
    cart = (
        Cart.objects.filter(user=user)
        .prefetch_related(Prefetch('items', queryset=cart_items))
        .first()
    )
    if cart is not None:
        return cart

    cart = get_user_cart(user)
    return Cart.objects.prefetch_related(Prefetch('items', queryset=cart_items)).get(pk=cart.pk)


def get_active_sneaker(product_id):
    return (
        sneaker_summary_queryset(Sneaker.objects.select_related('brand'))
        .get(pk=product_id, is_active=True)
    )


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def cart_detail(request):
    cart = get_user_cart_with_items(request.user)
    return Response(CartSerializer(cart).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def add_cart_item(request):
    serializer = AddCartItemSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)

    data = serializer.validated_data
    quantity = data.get('quantity', 1)
    product_id = data['product_id']
    size_id = data['size_id']
    fallback_image = sanitize_image_url(data.get('image_url', ''))
    accent = (data.get('accent') or '')[:120]

    try:
        sneaker = get_active_sneaker(product_id)
    except Sneaker.DoesNotExist:
        return Response(
            {'detail': 'Product not found.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if not sneaker.is_in_stock:
        return Response(
            {'detail': 'This product is out of stock.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if sneaker.price is None:
        return Response(
            {'detail': 'This product is not available for purchase yet.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    with transaction.atomic():
        cart = get_user_cart(request.user)
        try:
            size = SneakerSize.objects.select_for_update().get(pk=size_id)
        except SneakerSize.DoesNotExist:
            return Response(
                {'detail': 'Selected size was not found.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if size.sneaker_id != sneaker.id:
            return Response(
                {'detail': 'Selected size does not belong to this product.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if size.stock <= 0:
            return Response(
                {'detail': 'Selected size is out of stock.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if quantity > size.stock:
            return Response(
                {'detail': f'Only {size.stock} left for size {size.size_system} {size.size}.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        primary_image = getattr(sneaker, 'primary_image', None)
        live_price = effective_unit_price(sneaker)

        product_slug = f'sneaker-{sneaker.id}'
        product_name = sneaker.name
        brand = sneaker.brand.name
        description = sneaker.description or ''
        image_url = build_media_url(request, primary_image) if primary_image else fallback_image
        unit_price = Decimal(str(live_price))

        item = (
            CartItem.objects.select_for_update()
            .filter(cart=cart, sneaker=sneaker, size=size)
            .first()
        )
        if item is None:
            CartItem.objects.create(
                cart=cart,
                sneaker=sneaker,
                size=size,
                product_slug=product_slug,
                product_name=product_name,
                brand=brand,
                description=description,
                accent=accent,
                image_url=image_url or '',
                unit_price=unit_price,
                quantity=quantity,
            )
        else:
            next_quantity = item.quantity + quantity
            if next_quantity > size.stock:
                return Response(
                    {'detail': f'Only {size.stock} left for size {size.size_system} {size.size}.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            item.quantity = next_quantity
            item.product_slug = product_slug
            item.product_name = product_name
            item.brand = brand
            item.description = description
            item.accent = accent
            item.image_url = image_url or ''
            item.unit_price = unit_price
            item.save()

    cart = get_user_cart_with_items(request.user)
    return Response(CartSerializer(cart).data, status=status.HTTP_201_CREATED)


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def update_cart_item(request, item_id):
    serializer = UpdateCartItemSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)

    new_quantity = serializer.validated_data['quantity']

    with transaction.atomic():
        cart = get_user_cart(request.user)
        try:
            item = (
                cart.items.select_for_update()
                .select_related('size', 'sneaker')
                .get(id=item_id)
            )
        except CartItem.DoesNotExist:
            return Response({'detail': 'Cart item not found.'}, status=status.HTTP_404_NOT_FOUND)

        if item.sneaker and (not item.sneaker.is_active or item.sneaker.price is None):
            return Response(
                {'detail': 'This product is no longer available for purchase.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        stock = item.size.stock if item.size else 0
        if new_quantity > stock:
            if item.size:
                detail = f'Only {stock} left for size {item.size.size_system} {item.size.size}.'
            else:
                detail = 'This cart item no longer has a valid size selection.'
            return Response({'detail': detail}, status=status.HTTP_400_BAD_REQUEST)

        item.quantity = new_quantity
        if item.sneaker and item.sneaker.price is not None:
            item.unit_price = effective_unit_price(item.sneaker)
        item.save(update_fields=['quantity', 'unit_price', 'updated_at'])

    cart = get_user_cart_with_items(request.user)
    return Response(CartSerializer(cart).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def clear_cart(request):
    cart = get_user_cart(request.user)
    cart.items.all().delete()
    return Response({'detail': 'Cart cleared.'})


@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def delete_cart_item(request, item_id):
    cart = get_user_cart(request.user)
    try:
        item = cart.items.get(id=item_id)
    except CartItem.DoesNotExist:
        return Response({'detail': 'Cart item not found.'}, status=status.HTTP_404_NOT_FOUND)

    item.delete()
    cart = get_user_cart_with_items(request.user)
    return Response(CartSerializer(cart).data)
