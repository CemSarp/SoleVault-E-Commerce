"""
Deep Order & Fulfillment domain module.

Owns every transactional order, inventory, return, delivery, and sales-summary
operation behind a small, directly testable interface:
- place_order(...)
- cancel_customer_order(...)
- create_customer_return_request(...)
- transition_return_request(...)
- transition_delivery(...)
- compute_sales_summary(...)
"""

import uuid
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import F, Prefetch
from django.utils import timezone

from products.models import Sneaker, SneakerSize
from products.pricing import effective_unit_price, format_money
from .models import Invoice, Order, OrderItem, ReturnRequest, ReturnRequestItem

MAX_REPORT_RANGE_DAYS = 366
RETURN_WINDOW = timedelta(days=30)
ACTIVE_RETURN_STATUSES = ('requested', 'received', 'approved')
ALLOWED_DELIVERY_STATUSES = frozenset({'pending', 'processing', 'in_transit', 'delivered', 'failed'})


class DomainError(Exception):
    """Raised when a domain invariant or state-machine guard fails."""

    def __init__(self, detail, status_code=400):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _parse_positive_int(raw, field_name):
    if isinstance(raw, bool):
        raise DomainError(f'{field_name} must be a positive integer.')
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise DomainError(f'{field_name} must be a positive integer.')
    if value < 1:
        raise DomainError(f'{field_name} must be at least 1.')
    return value


def _normalize_order_lines(items_data):
    """
    Validate and merge duplicate (sneaker_id, size_id) lines so stock checks
    and row locks operate on aggregated quantities in deterministic order.
    """
    if not isinstance(items_data, list) or not items_data:
        raise DomainError('Order must contain at least one item.')

    merged = {}
    order_of_keys = []
    for raw in items_data:
        if not isinstance(raw, dict):
            raise DomainError('Each order item must be an object with sneaker_id, size_id, and quantity.')
        if 'sneaker_id' not in raw or 'size_id' not in raw:
            raise DomainError('Each order item requires sneaker_id and size_id.')
        sneaker_id = _parse_positive_int(raw.get('sneaker_id'), 'sneaker_id')
        size_id = _parse_positive_int(raw.get('size_id'), 'size_id')
        quantity = _parse_positive_int(raw.get('quantity', 1), 'quantity')
        key = (sneaker_id, size_id)
        if key not in merged:
            merged[key] = 0
            order_of_keys.append(key)
        merged[key] += quantity

    return [(sneaker_id, size_id, merged[(sneaker_id, size_id)]) for sneaker_id, size_id in order_of_keys]


def _restore_sizes_locked(size_qty_pairs):
    """
    Restore stock for [(size_id, qty), ...] in deterministic sorted size_id order
    using row locks and F() expressions to prevent deadlocks and lost updates.
    """
    aggregated = defaultdict(int)
    for size_id, qty in size_qty_pairs:
        if size_id and qty > 0:
            aggregated[size_id] += qty
    if not aggregated:
        return

    locked_sizes = {
        s.id: s
        for s in SneakerSize.objects.select_for_update()
        .filter(id__in=sorted(aggregated.keys()))
        .order_by('id')
    }
    for size_id in sorted(aggregated.keys()):
        if size_id in locked_sizes:
            SneakerSize.objects.filter(pk=size_id).update(
                stock=F('stock') + aggregated[size_id]
            )


def _create_unique_invoice(order):
    for _ in range(5):
        candidate = f'INV-{uuid.uuid4().hex[:8].upper()}'
        try:
            with transaction.atomic():
                return Invoice.objects.create(order=order, invoice_number=candidate)
        except IntegrityError:
            continue
    return Invoice.objects.create(
        order=order,
        invoice_number=f'INV-{uuid.uuid4().hex[:12].upper()}',
    )


def validate_order_items_preview(items_data):
    """
    Lightweight pre-validation for serializer.validate_items before entering
    the write transaction. Authoritative locking happens inside place_order().
    """
    lines = _normalize_order_lines(items_data)
    sneaker_ids = {s_id for s_id, _, _ in lines}
    size_ids = {sz_id for _, sz_id, _ in lines}

    sneakers = {s.id: s for s in Sneaker.objects.filter(id__in=sneaker_ids)}
    sizes = {sz.id: sz for sz in SneakerSize.objects.filter(id__in=size_ids)}

    for sneaker_id, size_id, quantity in lines:
        sneaker = sneakers.get(sneaker_id)
        if sneaker is None or not sneaker.is_active:
            raise DomainError(f'Sneaker {sneaker_id} not found.')
        if sneaker.price is None:
            raise DomainError(f'{sneaker.name} does not have a price set yet.')
        size = sizes.get(size_id)
        if size is None:
            raise DomainError(f'Size {size_id} not found.')
        if size.sneaker_id != sneaker.id:
            raise DomainError(f'Size {size_id} does not belong to {sneaker.name}.')
        if size.stock < quantity:
            raise DomainError(f'Insufficient stock for {sneaker.name} size {size.size}.')

    return items_data


@transaction.atomic
def place_order(
    *,
    customer,
    delivery_address,
    credit_card_last4,
    items_data,
    guest_name='',
    guest_email='',
):
    """
    Atomically lock sizes in sorted order, validate active/price/ownership/stock,
    deduct inventory, increment popularity via F(), create Order + OrderItems + Invoice.
    """
    lines = _normalize_order_lines(items_data)
    if customer is None and sum(qty for _, _, qty in lines) > 10:
        raise DomainError('Guest orders are limited to 10 total pairs per checkout.')
    sneaker_ids = sorted({s_id for s_id, _, _ in lines})
    size_ids = sorted({sz_id for _, sz_id, _ in lines})

    # Lock SneakerSize rows in ascending ID order to prevent deadlocks
    locked_sizes = {
        sz.id: sz
        for sz in SneakerSize.objects.select_for_update()
        .filter(id__in=size_ids)
        .order_by('id')
    }
    sneakers = {s.id: s for s in Sneaker.objects.filter(id__in=sneaker_ids)}

    resolved = []
    for sneaker_id, size_id, quantity in lines:
        sneaker = sneakers.get(sneaker_id)
        if sneaker is None or not sneaker.is_active:
            raise DomainError(f'Sneaker {sneaker_id} not found.')
        if sneaker.price is None:
            raise DomainError(f'{sneaker.name} does not have a price set yet.')
        size = locked_sizes.get(size_id)
        if size is None:
            raise DomainError(f'Size {size_id} not found.')
        if size.sneaker_id != sneaker.id:
            raise DomainError(f'Size {size_id} does not belong to {sneaker.name}.')
        if size.stock < quantity:
            raise DomainError(f'Insufficient stock for {sneaker.name} size {size.size}.')
        unit_price = effective_unit_price(sneaker)
        resolved.append((sneaker, size, quantity, unit_price))

    order = Order.objects.create(
        customer=customer,
        guest_name='' if customer else (guest_name or '').strip()[:150],
        guest_email='' if customer else (guest_email or '').strip().lower(),
        status='processing',
        delivery_address=delivery_address,
        credit_card_last4=(credit_card_last4 or '')[:4],
    )

    total = Decimal('0.00')
    popularity_deltas = defaultdict(int)
    for sneaker, size, quantity, unit_price in resolved:
        OrderItem.objects.create(
            order=order,
            sneaker=sneaker,
            size=size,
            quantity=quantity,
            unit_price=unit_price,
        )
        size.stock -= quantity
        size.save(update_fields=['stock'])
        popularity_deltas[sneaker.id] += quantity
        total += unit_price * quantity

    for sneaker_id, delta in popularity_deltas.items():
        Sneaker.objects.filter(pk=sneaker_id).update(
            popularity_score=F('popularity_score') + delta
        )

    order.total_price = total
    order.save(update_fields=['total_price', 'updated_at'])
    _create_unique_invoice(order)
    return order


@transaction.atomic
def cancel_customer_order(*, order_id, customer):
    """
    Atomically lock Order, enforce cancellable status, restore size inventory,
    and mark cancelled. Prevents double-cancel stock inflation.
    """
    try:
        order = Order.objects.select_for_update().get(pk=order_id, customer=customer)
    except Order.DoesNotExist:
        raise DomainError('Order not found.', status_code=404)

    if order.status not in ('pending', 'processing'):
        raise DomainError(f'Cannot cancel an order with status "{order.status}".')

    items = list(order.items.values_list('size_id', 'quantity'))
    _restore_sizes_locked(items)

    order.status = 'cancelled'
    order.is_completed = False
    order.delivered_at = None
    order.save(update_fields=['status', 'is_completed', 'delivered_at', 'updated_at'])
    return order


def check_return_window(order):
    if order.status != 'delivered':
        return 'Only delivered orders can be refunded.'
    if not order.delivered_at:
        return 'Delivery completion date is missing for this order.'
    if timezone.now() - order.delivered_at > RETURN_WINDOW:
        return 'Refund window of 30 days has passed.'
    return ''


def _already_requested_quantity(order_item):
    return sum(
        req_item.quantity
        for req_item in order_item.return_request_items.select_related('return_request').filter(
            return_request__status__in=ACTIVE_RETURN_STATUSES
        )
    )


@transaction.atomic
def create_customer_return_request(*, order_id, customer, raw_items=None, full_order=False):
    """
    Lock Order, verify exact 30-day delivery window, aggregate duplicate item IDs,
    validate remaining returnable quantity under lock, and create ReturnRequest.
    """
    try:
        order = Order.objects.select_for_update().get(pk=order_id, customer=customer)
    except Order.DoesNotExist:
        raise DomainError('Order not found.', status_code=404)

    window_error = check_return_window(order)
    if window_error:
        raise DomainError(window_error)

    order_items_by_id = {item.id: item for item in order.items.all()}

    if full_order:
        normalized_items = []
        for item in order_items_by_id.values():
            remaining = item.quantity - _already_requested_quantity(item)
            if remaining > 0:
                normalized_items.append((item, remaining))
        if not normalized_items:
            raise DomainError('No returnable items remain for this order.')
    else:
        if not isinstance(raw_items, list) or not raw_items:
            raise DomainError('Select at least one purchased item to return.')

        requested_by_item = defaultdict(int)
        item_order = []
        for raw_item in raw_items:
            if not isinstance(raw_item, dict):
                raise DomainError('Return items need valid order_item_id and quantity.')
            try:
                raw_id = raw_item.get('order_item_id')
                raw_qty = raw_item.get('quantity', 1)
                if isinstance(raw_id, bool) or isinstance(raw_qty, bool):
                    raise ValueError
                order_item_id = int(raw_id)
                quantity = int(raw_qty)
            except (TypeError, ValueError):
                raise DomainError('Return items need valid order_item_id and quantity.')
            if quantity < 1:
                raise DomainError('Return quantity must be at least 1.')
            if order_item_id not in order_items_by_id:
                raise DomainError(f'Order item {order_item_id} does not belong to this order.')
            if order_item_id not in requested_by_item:
                item_order.append(order_item_id)
            requested_by_item[order_item_id] += quantity

        normalized_items = []
        for order_item_id in item_order:
            order_item = order_items_by_id[order_item_id]
            quantity = requested_by_item[order_item_id]
            remaining = order_item.quantity - _already_requested_quantity(order_item)
            if quantity > remaining:
                raise DomainError(
                    f'Only {remaining} unit(s) remain returnable for item {order_item_id}.'
                )
            normalized_items.append((order_item, quantity))

    return_request = ReturnRequest.objects.create(
        customer=customer,
        order=order,
        status='requested',
    )
    total = Decimal('0.00')
    for order_item, quantity in normalized_items:
        unit_amount = Decimal(order_item.unit_price or 0)
        subtotal = unit_amount * quantity
        ReturnRequestItem.objects.create(
            return_request=return_request,
            order_item=order_item,
            quantity=quantity,
            unit_refund_amount=unit_amount,
            subtotal_refund_amount=subtotal,
        )
        total += subtotal
    return_request.total_refund_amount = total
    return_request.save(update_fields=['total_refund_amount'])
    if order.refund_requested_at is None:
        order.refund_requested_at = timezone.now()
        order.save(update_fields=['refund_requested_at', 'updated_at'])
    return return_request


@transaction.atomic
def transition_return_request(*, return_request_id, new_status, manager_note=None):
    """
    Single locked transition path for BOTH return_request_detail and approve_refund.
    Locks ReturnRequest BEFORE inspecting status so concurrent approvals cannot
    double-restore stock or double-count refunds.
    """
    if new_status not in {'received', 'approved', 'rejected'}:
        raise DomainError('Status must be received, approved, or rejected.')

    try:
        return_request = (
            ReturnRequest.objects.select_for_update()
            .select_related('order')
            .get(pk=return_request_id)
        )
    except ReturnRequest.DoesNotExist:
        raise DomainError('Not found.', status_code=404)

    if return_request.status in {'approved', 'rejected'}:
        raise DomainError('This return request is already closed.')
    if new_status == 'approved' and return_request.status not in {'requested', 'received'}:
        raise DomainError('Return request cannot be approved from its current status.')

    now = timezone.now()
    if manager_note is not None:
        return_request.manager_note = str(manager_note)

    if new_status == 'received':
        return_request.status = 'received'
        return_request.received_at = return_request.received_at or now
    elif new_status == 'rejected':
        return_request.status = 'rejected'
        return_request.rejected_at = now
    elif new_status == 'approved':
        restock_pairs = list(
            return_request.items.values_list('order_item__size_id', 'quantity')
        )
        _restore_sizes_locked(restock_pairs)

        return_request.status = 'approved'
        return_request.received_at = return_request.received_at or now
        return_request.approved_at = now
        return_request.save()

        order = Order.objects.select_for_update().get(pk=return_request.order_id)
        total_refund = sum(
            Decimal(req.total_refund_amount or 0)
            for req in ReturnRequest.objects.filter(order=order, status='approved')
        )
        order.refund_approved_at = now
        order.refund_amount = total_refund
        order.save(update_fields=['refund_approved_at', 'refund_amount', 'updated_at'])
        return return_request

    return_request.save()
    return return_request


@transaction.atomic
def transition_delivery(
    *,
    order_id,
    new_status=None,
    is_completed=None,
    tracking_number=...,
    notes=...,
):
    """
    Lock Order and transition delivery metadata/status with state-machine guards:
    - Never resurrect a cancelled order
    - Never revert a delivered order that already has return requests
    - Never write NULL into non-nullable tracking_number / delivery_notes fields
    """
    if new_status is not None and new_status not in ALLOWED_DELIVERY_STATUSES:
        raise DomainError('Invalid status.')

    try:
        order = Order.objects.select_for_update().get(pk=order_id)
    except Order.DoesNotExist:
        raise DomainError('Not found.', status_code=404)

    if order.status == 'cancelled':
        raise DomainError('Cannot modify delivery status of a cancelled order.')

    if (
        order.status == 'delivered'
        and new_status is not None
        and new_status != 'delivered'
        and order.return_requests.exists()
    ):
        raise DomainError('Cannot revert a delivered order that has return requests.')

    if new_status is not None:
        order.status = new_status

    if order.status in {'pending', 'processing', 'in_transit', 'failed'}:
        order.is_completed = False
        if order.status in {'pending', 'processing', 'failed'}:
            order.delivered_at = None
        if order.status == 'in_transit' and order.dispatched_at is None:
            order.dispatched_at = timezone.now()
    elif order.status == 'delivered':
        order.is_completed = True
        order.delivered_at = order.delivered_at or timezone.now()

    if new_status is None and is_completed is not None:
        order.is_completed = bool(is_completed)
        if order.is_completed and order.status != 'delivered':
            order.status = 'delivered'
            order.delivered_at = order.delivered_at or timezone.now()

    if tracking_number is not ...:
        order.tracking_number = '' if tracking_number is None else str(tracking_number)[:100]
    if notes is not ...:
        order.delivery_notes = '' if notes is None else str(notes)

    order.save()
    return order


def compute_sales_summary(*, from_date, to_date):
    """
    Aggregate daily and total revenue, approved refunds, wholesale cost, and profit/loss
    for a bounded date window (max 366 days). Excludes cancelled and failed orders.
    """
    if (to_date - from_date).days > MAX_REPORT_RANGE_DAYS:
        raise DomainError(f'Date range cannot exceed {MAX_REPORT_RANGE_DAYS} days.')

    orders = (
        Order.objects.exclude(status__in=['cancelled', 'failed'])
        .filter(created_at__date__gte=from_date, created_at__date__lte=to_date)
        .only('id', 'status', 'total_price', 'created_at')
        .prefetch_related(
            Prefetch(
                'items',
                queryset=OrderItem.objects.select_related('sneaker').only(
                    'id',
                    'order_id',
                    'sneaker_id',
                    'sneaker__id',
                    'sneaker__cost_price',
                    'quantity',
                ),
            )
        )
        .order_by('created_at')
    )
    refunds = (
        ReturnRequest.objects.filter(
            status='approved',
            approved_at__date__gte=from_date,
            approved_at__date__lte=to_date,
        )
        .only('id', 'approved_at', 'total_refund_amount')
        .order_by('approved_at')
    )

    daily = defaultdict(lambda: {
        'revenue': Decimal('0.00'),
        'refunds': Decimal('0.00'),
        'cost': Decimal('0.00'),
        'orders_count': 0,
        'units_sold': 0,
    })

    for order in orders:
        day = timezone.localtime(order.created_at).date().isoformat()
        daily[day]['revenue'] += Decimal(order.total_price or 0)
        daily[day]['orders_count'] += 1
        for item in order.items.all():
            quantity = int(item.quantity or 0)
            daily[day]['units_sold'] += quantity
            daily[day]['cost'] += Decimal(item.sneaker.cost_price or 0) * quantity

    for refund in refunds:
        day = timezone.localtime(refund.approved_at).date().isoformat()
        daily[day]['refunds'] += Decimal(refund.total_refund_amount or 0)

    totals_raw = {
        'revenue': Decimal('0.00'),
        'refunds': Decimal('0.00'),
        'cost': Decimal('0.00'),
        'orders_count': 0,
        'units_sold': 0,
    }
    series = []
    current_day = from_date
    while current_day <= to_date:
        key = current_day.isoformat()
        row = daily[key]
        net_profit = row['revenue'] - row['refunds'] - row['cost']
        profit = max(net_profit, Decimal('0.00'))
        loss = max(-net_profit, Decimal('0.00'))
        for field in totals_raw:
            totals_raw[field] += row[field]
        if row['orders_count'] or row['units_sold'] or row['refunds']:
            series.append({
                'date': key,
                'revenue': format_money(row['revenue']),
                'refunds': format_money(row['refunds']),
                'cost': format_money(row['cost']),
                'profit': format_money(profit),
                'loss': format_money(loss),
                'net_profit': format_money(net_profit),
                'orders_count': row['orders_count'],
                'units_sold': row['units_sold'],
            })
        current_day += timedelta(days=1)

    total_net_profit = totals_raw['revenue'] - totals_raw['refunds'] - totals_raw['cost']
    totals = {
        'revenue': format_money(totals_raw['revenue']),
        'refunds': format_money(totals_raw['refunds']),
        'cost': format_money(totals_raw['cost']),
        'profit': format_money(max(total_net_profit, Decimal('0.00'))),
        'loss': format_money(max(-total_net_profit, Decimal('0.00'))),
        'net_profit': format_money(total_net_profit),
        'orders_count': totals_raw['orders_count'],
        'units_sold': totals_raw['units_sold'],
    }

    return {
        'from': from_date.isoformat(),
        'to': to_date.isoformat(),
        'totals': totals,
        'series': series,
    }
