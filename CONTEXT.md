# SoleVault Domain & Architecture Context

This file defines the canonical domain terms and deep-module seams for SoleVault. Keep terminology aligned with these definitions across code, tests, and architecture reviews.

## Domain Glossary

- **Sneaker**: A catalog footwear SKU with brand, category, model metadata, wholesale `cost_price`, optional retail `price`, optional `discount_percentage`, and an `is_active` soft-delete flag. Inactive sneakers are hidden from public storefront views and cannot be ordered, wishlisted, or reviewed.
- **Size Inventory**: A `SneakerSize` row representing available units for one `(sneaker, size_system, size)` tuple (EU, US, or UK). Stock mutations are always transactional and row-locked in deterministic sorted ID order to prevent overselling and deadlocks.
- **Effective Price**: The live customer-facing unit price for a Sneaker (`price * (1 - discount_percentage / 100)`, rounded `HALF_UP` to 2 decimal places). A 100% discount evaluates to `0.00`, never falling back to `price`.
- **Cart**: A persistent shopping cart per authenticated customer (or browser guest storage before sign-in). Cart line items always reflect the Sneaker's current Effective Price and available Size Inventory.
- **Order**: A purchased checkout snapshot containing immutable `OrderItem` rows (`unit_price`, `quantity`, `size`), a `status` lifecycle (`pending` -> `processing` -> `in_transit` -> `delivered`, or `cancelled` / `failed`), delivery tracking metadata, and a 1:1 `Invoice`.
- **Invoice**: A numbered billing document (`INV-...`) attached to an Order. PDF rendering is stateless/in-memory capable so it works identically on local disks and read-only serverless environments.
- **Return Request**: A customer-initiated partial or full return on a `delivered` Order within exactly 30 days of `delivered_at`. Follows `requested` -> `received` -> `approved` | `rejected`; approval atomically restores Size Inventory and updates `Order.refund_amount`.
- **Review**: A customer rating (1–5) and optional comment for an active Sneaker. Comments enter `pending` moderation until a Product Manager approves or rejects them; rating-only submissions publish immediately.
- **Roles**:
  - `customer`: Browses catalog, manages cart/wishlist, places/cancels orders, submits returns and reviews.
  - `product_manager`: Manages brands, categories, sneakers, sizes/stock, images, deliveries, and review moderation. Cannot mutate retail pricing (`price`, `original_price`, `discount_percentage`).
  - `sales_manager`: Manages retail pricing, single/batch discounts (triggering wishlist alerts), invoices/PDFs, return approvals/refunds, and revenue/profit analytics.

## Architectural Seams & Deep Modules

### Backend (`backend/`)
- **Pricing & Media Module** (`products/pricing.py`): Single authoritative implementation for Effective Price calculation, money formatting, media URL resolution, and manager pricing guards.
- **Order & Fulfillment Module** (`orders/domain.py`): Owns all transactional order placement, cancellation, return requests, return approval/rejection, delivery state-machine transitions, and sales summary aggregation behind a small, directly testable interface.
- **Invoice Document Module** (`orders/services.py`): Lazy-loads ReportLab to render multi-page PDF bytes in memory, behind a storage adapter seam that persists to `MEDIA_ROOT` locally and degrades gracefully to in-memory streaming on read-only serverless hosts.

### Frontend (`frontend/src/`)
- **HTTP Client Module** (`lib/http.js`): Unified transport seam supporting JSON, multipart uploads, PDF blobs, AbortController signals, automatic JWT access-token refresh on 401, and normalized error extraction.
- **Session & Auth Module** (`lib/auth.jsx`): Single `AuthProvider` / `useAuth` / `RequireRole` seam owning token persistence, `/api/auth/me/` hydration, cross-tab/logout sync, and role-based route protection.
- **Formatting & Normalization Module** (`lib/format.js`): Canonical currency (`$X.XX`), local date, star rating, and paginated response normalization.
- **Accessible Dialog & Dashboard Primitives** (`components/ui/Dialog.jsx`, `components/RoleDashboardLayout.jsx`): Native `<dialog>` modal primitive (focus management, Escape, light dismiss) and shared role-console layout.
