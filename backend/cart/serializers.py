from rest_framework import serializers

from products.pricing import effective_unit_price, format_money
from .models import Cart, CartItem


class CartItemSerializer(serializers.ModelSerializer):
    product_id = serializers.IntegerField(source='sneaker_id', read_only=True)
    size_id = serializers.IntegerField(source='size.id', read_only=True)
    size = serializers.CharField(source='size.size', read_only=True)
    size_system = serializers.CharField(source='size.size_system', read_only=True)
    unit_price = serializers.SerializerMethodField()

    class Meta:
        model = CartItem
        fields = [
            'id',
            'product_id',
            'product_slug',
            'product_name',
            'brand',
            'description',
            'accent',
            'image_url',
            'size_id',
            'size',
            'size_system',
            'unit_price',
            'quantity',
        ]
        read_only_fields = ['id']

    def get_unit_price(self, item):
        if item.sneaker_id and item.sneaker is not None and item.sneaker.price is not None:
            live = effective_unit_price(item.sneaker)
            if live is not None:
                return format_money(live)
        return format_money(item.unit_price)


class AddCartItemSerializer(serializers.Serializer):
    product_id = serializers.IntegerField(min_value=1)
    size_id = serializers.IntegerField(min_value=1)
    product_slug = serializers.SlugField(max_length=120, required=False, allow_blank=True)
    product_name = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')
    brand = serializers.CharField(max_length=120, required=False, allow_blank=True, default='')
    description = serializers.CharField(allow_blank=True, required=False, default='')
    accent = serializers.CharField(max_length=120, allow_blank=True, required=False, default='')
    image_url = serializers.CharField(max_length=500, allow_blank=True, required=False, default='')
    unit_price = serializers.DecimalField(max_digits=10, decimal_places=2, required=False, default=0)
    quantity = serializers.IntegerField(min_value=1, required=False, default=1)


class UpdateCartItemSerializer(serializers.Serializer):
    quantity = serializers.IntegerField(min_value=1)


class CartSerializer(serializers.ModelSerializer):
    items = CartItemSerializer(many=True, read_only=True)
    item_count = serializers.SerializerMethodField()
    total = serializers.SerializerMethodField()

    class Meta:
        model = Cart
        fields = ['id', 'items', 'item_count', 'total']

    def get_item_count(self, cart):
        return sum(item.quantity for item in cart.items.all())

    def get_total(self, cart):
        total = 0
        for item in cart.items.all():
            if item.sneaker_id and item.sneaker is not None and item.sneaker.price is not None:
                live = effective_unit_price(item.sneaker)
                unit = live if live is not None else item.unit_price
            else:
                unit = item.unit_price
            total += item.quantity * unit
        return format_money(total)
