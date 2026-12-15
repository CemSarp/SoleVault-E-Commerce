"""
Invoice Document & Email Delivery module.

- Lazy-imports ReportLab inside render_invoice_pdf_bytes() to minimize serverless cold starts.
- Renders PDF bytes cleanly in memory with multi-page wrapping for long addresses and item lists.
- Persists to MEDIA_ROOT when writable (local dev/tests) and degrades cleanly to in-memory
  streaming on read-only serverless filesystems (e.g. Vercel Functions).
"""

import io
import logging
import os
import textwrap

from django.conf import settings
from django.core.mail import EmailMessage
from django.utils import timezone

from products.pricing import format_currency

logger = logging.getLogger(__name__)


def _invoice_pdf_relative_path(invoice):
    return os.path.join('invoices', f'{invoice.invoice_number}.pdf')


def _safe_media_path(relative_path):
    media_root = os.path.abspath(str(settings.MEDIA_ROOT))
    candidate = os.path.abspath(os.path.join(media_root, relative_path))
    if not candidate.startswith(media_root + os.sep):
        raise ValueError('Invalid invoice path.')
    return candidate


def render_invoice_pdf_bytes(invoice):
    """Render the invoice PDF into an in-memory bytes buffer."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.units import inch
    from reportlab.pdfgen import canvas

    order = (
        invoice.order.__class__.objects
        .select_related('customer', 'invoice')
        .prefetch_related('items__sneaker', 'items__size')
        .get(id=invoice.order_id)
    )

    buffer = io.BytesIO()
    document = canvas.Canvas(buffer, pagesize=letter)
    width, height = letter
    y = height - 0.75 * inch

    def ensure_space(min_y=1.25 * inch, font=('Helvetica', 10)):
        nonlocal y
        if y < min_y:
            document.showPage()
            y = height - 0.75 * inch
            document.setFont(*font)

    document.setFont('Helvetica-Bold', 20)
    document.drawString(0.75 * inch, y, 'SOLEVAULT Invoice')
    document.setFont('Helvetica', 10)
    document.drawRightString(width - 0.75 * inch, y, invoice.invoice_number)

    y -= 0.45 * inch
    issued_at = timezone.localtime(invoice.issued_at).strftime('%Y-%m-%d %H:%M')
    document.drawString(0.75 * inch, y, f'Order #{order.id}')
    document.drawRightString(width - 0.75 * inch, y, f'Issued: {issued_at}')

    y -= 0.35 * inch
    customer_label = order.customer_display_email or order.customer_display_name
    document.drawString(0.75 * inch, y, f'Customer: {customer_label}')
    y -= 0.25 * inch
    document.drawString(0.75 * inch, y, f'Card: **** **** **** {order.credit_card_last4 or "----"}')

    y -= 0.35 * inch
    document.setFont('Helvetica-Bold', 11)
    document.drawString(0.75 * inch, y, 'Delivery Address')
    y -= 0.23 * inch
    document.setFont('Helvetica', 10)
    raw_lines = (order.delivery_address or '').splitlines() or ['-']
    for raw_line in raw_lines:
        wrapped = textwrap.wrap(raw_line, width=90) or ['']
        for chunk in wrapped:
            ensure_space(min_y=1.25 * inch, font=('Helvetica', 10))
            document.drawString(0.75 * inch, y, chunk)
            y -= 0.18 * inch

    ensure_space(min_y=1.8 * inch, font=('Helvetica', 10))
    y -= 0.2 * inch
    document.setStrokeColor(colors.HexColor('#333333'))
    document.line(0.75 * inch, y, width - 0.75 * inch, y)
    y -= 0.3 * inch

    document.setFont('Helvetica-Bold', 10)
    document.drawString(0.75 * inch, y, 'Item')
    document.drawString(3.85 * inch, y, 'Size')
    document.drawRightString(4.8 * inch, y, 'Qty')
    document.drawRightString(5.8 * inch, y, 'Unit')
    document.drawRightString(width - 0.75 * inch, y, 'Subtotal')
    y -= 0.2 * inch
    document.setFont('Helvetica', 9)

    for item in order.items.all():
        ensure_space(min_y=1.25 * inch, font=('Helvetica', 9))
        name = (item.sneaker.name or '')[:45]
        size = f'{item.size.size_system} {item.size.size}' if item.size else '-'
        document.drawString(0.75 * inch, y, name)
        document.drawString(3.85 * inch, y, size)
        document.drawRightString(4.8 * inch, y, str(item.quantity))
        document.drawRightString(5.8 * inch, y, format_currency(item.unit_price))
        document.drawRightString(width - 0.75 * inch, y, format_currency(item.subtotal))
        y -= 0.23 * inch

    ensure_space(min_y=1.1 * inch, font=('Helvetica-Bold', 12))
    y -= 0.15 * inch
    document.line(4.6 * inch, y, width - 0.75 * inch, y)
    y -= 0.3 * inch
    document.setFont('Helvetica-Bold', 12)
    document.drawRightString(5.8 * inch, y, 'Total')
    document.drawRightString(width - 0.75 * inch, y, format_currency(order.total_price))

    document.save()
    return buffer.getvalue()


def get_invoice_pdf_bytes(invoice):
    """
    Return invoice PDF bytes. Reads from MEDIA_ROOT if cached on disk, otherwise
    renders in memory and best-effort caches to disk (skipped on read-only FS).
    """
    if invoice.pdf_path:
        try:
            absolute_path = _safe_media_path(invoice.pdf_path)
            if os.path.exists(absolute_path):
                with open(absolute_path, 'rb') as pdf_file:
                    return pdf_file.read()
        except (ValueError, OSError):
            pass

    pdf_bytes = render_invoice_pdf_bytes(invoice)
    relative_path = _invoice_pdf_relative_path(invoice)
    try:
        absolute_path = _safe_media_path(relative_path)
        os.makedirs(os.path.dirname(absolute_path), exist_ok=True)
        with open(absolute_path, 'wb') as pdf_file:
            pdf_file.write(pdf_bytes)
        if invoice.pdf_path != relative_path:
            invoice.pdf_path = relative_path
            invoice.save(update_fields=['pdf_path'])
    except OSError:
        logger.info('Read-only filesystem; streaming invoice %s from memory.', invoice.invoice_number)
    return pdf_bytes


def generate_invoice_pdf(invoice):
    """Backward-compatible helper that generates and writes the invoice PDF when writable."""
    pdf_bytes = render_invoice_pdf_bytes(invoice)
    relative_path = _invoice_pdf_relative_path(invoice)
    absolute_path = _safe_media_path(relative_path)
    os.makedirs(os.path.dirname(absolute_path), exist_ok=True)
    with open(absolute_path, 'wb') as pdf_file:
        pdf_file.write(pdf_bytes)
    invoice.pdf_path = relative_path
    invoice.save(update_fields=['pdf_path'])
    return absolute_path


def email_invoice_pdf(invoice):
    """Render PDF in memory (and cache if writable) and attach bytes directly to email."""
    pdf_bytes = get_invoice_pdf_bytes(invoice)
    order = invoice.order
    recipient_email = order.customer_display_email
    if not recipient_email:
        return False
    subject = f'Your SoleVault invoice {invoice.invoice_number}'
    body = (
        f'Hi {order.customer_display_name},\n\n'
        f'Thank you for your SoleVault order #{order.id}. '
        'Your invoice PDF is attached.\n\n'
        'SoleVault'
    )
    message = EmailMessage(
        subject=subject,
        body=body,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[recipient_email],
    )
    message.attach(f'{invoice.invoice_number}.pdf', pdf_bytes, 'application/pdf')
    message.send(fail_silently=False)
    return True
