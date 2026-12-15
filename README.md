# SoleVault — Full-Stack Sneaker E-Commerce Platform

[![Live Demo](https://img.shields.io/badge/Live_Demo-solevault--e--commerce.vercel.app-2a1937?style=for-the-badge&logo=vercel&logoColor=dfff66)](https://solevault-e-commerce.vercel.app)
[![Backend](https://img.shields.io/badge/Django_6_+_DRF-137_Tests_Passing-2a1937?style=for-the-badge&logo=django&logoColor=dcd2f4)](#testing)
[![Frontend](https://img.shields.io/badge/React_19_+_Vite-ESLint_Clean-2a1937?style=for-the-badge&logo=react&logoColor=dfff66)](#tech-stack)

**SoleVault** is a production-hardened, role-based sneaker e-commerce platform built with **Django 6 / Django REST Framework** and **React 19 / Vite**. Beyond a sporty storefront with live US-size inventory, **no-account guest checkout**, an **interactive 3D payment card**, wishlists, returns, and instant downloadable PDF invoices, SoleVault models a real retail organization with strict separation of duties between **Customers**, **Product Managers**, and **Sales Managers**.

---

## Live Demo

Explore the live production deployment hosted on Vercel:

**https://solevault-e-commerce.vercel.app**

Use any of the pre-seeded demo accounts below to test every role end-to-end:

| Role | Email | Password | Landing Workspace |
| --- | --- | --- | --- |
| **Customer** | `customer@test.com` | `TestPass123!` | Storefront, cart, checkout, order history, returns & wishlist (`/home`) |
| **Product Manager** | `product@test.com` | `TestPass123!` | Catalog Console: products, sizes/stock, categories, deliveries & review moderation (`/manager/dashboard`) |
| **Sales Manager** | `sales@test.com` | `TestPass123!` | Sales Console: retail pricing, batch discounts, PDF invoices, profit analytics & refunds (`/sales/dashboard`) |

> **Demo data note:** When deployed on Vercel without an external `DATABASE_URL`, the API automatically bootstraps a seeded demo database (25 sneakers, 60 reviews, 5 historical orders & invoices, and the 3 role accounts) so every workflow works out of the box. Attach a PostgreSQL `DATABASE_URL` environment variable in Vercel for persistent production storage.

---

## Visual Tour

### Storefront & Featured Drop
Sport-lab dark-mode showcase in **Black Plum (`#2a1937`)**, **Haze Lavender (`#dcd2f4`)**, and **Acid Citron (`#dfff66`)** highlighting featured sneakers on studio pedestals with live search, sort, and brand/category navigation.

![SoleVault Storefront Hero](docs/screenshots/storefront-hero.png)

### Filterable Catalog & Quick Size Picker
Browse 25+ sneakers with server-side search, brand & category filters, effective-price sorting, wishlist toggles, and an accessible native `<dialog>` quick size picker.

![SoleVault Catalog Grid](docs/screenshots/catalog-grid.png)

### Sneaker Detail, Live US Sizing & Verified Reviews
Per-size stock counts, full product specs (SKU, model number, colorway, warranty), verified-buyer review submission, and related brand recommendations.

![SoleVault Sneaker Detail](docs/screenshots/sneaker-detail.png)

### Guest Checkout & Interactive 3D Payment Card
Shoppers can check out without creating an account. Structured shipping inputs pair with a sticky order summary sidebar and a 3D animated card that mirrors typed details live, flips to the back on CVV focus, validates card expiry, and issues a signed one-click PDF invoice receipt.

![SoleVault Checkout with Interactive 3D Card](docs/screenshots/checkout-3d-card.png)

### Catalog Console (Product Manager)
Manage products, size-level stock inventory, categories, fulfillment delivery transitions (`Processing → In Transit → Delivered`), and customer review moderation—with retail pricing controls strictly isolated from catalog staff.

![SoleVault Catalog Console](docs/screenshots/catalog-console.png)

### Sales Console (Sales Manager)
Configure retail prices and batch discount campaigns (triggering wishlist notifications), filter and download on-the-fly **ReportLab PDF invoices**, inspect revenue/cost/refund/net-profit trends, and approve or reject 30-day customer return requests.

![SoleVault Sales Console Analytics](docs/screenshots/sales-console-analytics.png)

---

## What SoleVault Does & Why It Exists

Retail sneaker commerce breaks down quickly when pricing, inventory, and fulfillment logic are scattered across frontend code or left unguarded against concurrent checkouts. SoleVault was designed around three core goals:

1. **Role-Driven Commerce Operations**
   - **Customers** browse sneakers by brand, category, search term, price range, or popularity; shop as guests with automatic cart merging upon sign-in; save wishlists; check out with simulated payment validation; download PDF invoices; cancel unshipped orders; submit verified-buyer reviews; and request returns within 30 days of delivery.
   - **Product Managers** own catalog curation (creating/archiving sneakers, updating per-size inventory, managing categories), updating shipment tracking & delivery statuses, and moderating customer reviews. They **cannot** alter retail prices or discounts.
   - **Sales Managers** own commercial operations: setting retail prices, launching batch percentage discounts, reviewing date-filtered invoices, tracking revenue vs. wholesale cost and net profit, and inspecting/approving return refunds (which atomically restock returned units).

2. **Transactional & Financial Integrity**
   - Stock cannot be oversold under concurrent checkout: `place_order()` locks `SneakerSize` rows in deterministic ID order using `select_for_update()` inside `transaction.atomic()` and uses atomic `F()` expressions.
   - All pricing, discount, refund, and profit math uses exact `Decimal` arithmetic (`ROUND_HALF_UP`), safely handling edge cases like 100% discounts (`$0.00`).
   - State machines prevent double cancellations, duplicate return item submissions, resurrecting cancelled deliveries, or double-approving refunds.
   - Wholesale `cost_price` is never exposed to anonymous shoppers or customer accounts.

3. **Maintainable, AI-Navigable Architecture**
   - Business rules are consolidated into deep domain modules instead of duplicated across serializers and views.
   - A curated domain glossary ([`CONTEXT.md`](CONTEXT.md)) and an interactive codebase knowledge graph (`.ua/knowledge-graph.json` — 376 nodes, 1,010 edges, 8 architectural layers, 10-step guided tour) document every seam and invariant.

---

## Architecture

```mermaid
flowchart LR
  Browser["Browser (React 19 + Vite SPA)"]
  subgraph Vercel["Vercel Services Deployment"]
    FE["Frontend Service<br/>(Static SPA /dist)"]
    API["Backend Service<br/>(Django 6 WSGI /api/* + /media/*)"]
  end
  subgraph Domain["Deep Backend Modules"]
    Pricing["products/pricing.py<br/>Decimal pricing, media URLs, RBAC field guard"]
    Orders["orders/domain.py<br/>Checkout, cancellation, returns, deliveries, analytics"]
    Invoices["orders/services.py<br/>In-memory ReportLab PDF & SMTP email"]
  end
  DB[("PostgreSQL<br/>(or Vercel Demo SQLite)")]

  Browser -->|SPA routes| FE
  Browser -->|/api/* & /media/*| API
  API --> Pricing
  API --> Orders
  API --> Invoices
  Pricing --> DB
  Orders --> DB
```

### Deep Modules & Key Engineering Choices

| Layer | Module | Responsibility |
| --- | --- | --- |
| **Backend — Commerce** | [`backend/orders/domain.py`](backend/orders/domain.py) | Single source of truth for atomic checkout (`place_order`), idempotent cancellation (`cancel_customer_order`), 30-day return requests (`create_customer_return_request`), refund approval & restocking (`transition_return_request`), delivery state transitions (`transition_delivery`), and bounded sales/profit reporting (`compute_sales_summary`). |
| **Backend — Pricing & Media** | [`backend/products/pricing.py`](backend/products/pricing.py) | Canonical `Decimal` discount calculation, effective unit price resolution, currency formatting, absolute media URL construction, image URL validation, and pricing-field write guards for Product Managers. |
| **Backend — Documents** | [`backend/orders/services.py`](backend/orders/services.py) | Lazy-imported ReportLab multi-page wrapped PDF invoice renderer (`render_invoice_pdf_bytes`) that caches to disk when writable and streams directly from memory on read-only serverless filesystems. |
| **Backend — Security** | [`backend/config/security.py`](backend/config/security.py) | Scoped DRF rate limiting (`auth_login`, `auth_register`, `checkout`, `payment`, `invoice_pdf`), static `BLOCKED_IPS` CIDR blocklist, automatic temporary IP banning on repeated exploit probes / 429s / auth failures, 2 MB payload cap, and hardened response headers. |
| **Frontend — Networking** | [`frontend/src/lib/http.js`](frontend/src/lib/http.js) | Unified HTTP client supporting JSON, `FormData`, `Blob` PDF downloads, `AbortSignal`, and single-flight JWT refresh on `401` responses. |
| **Frontend — Auth & Routing** | [`frontend/src/lib/auth.jsx`](frontend/src/lib/auth.jsx) & [`frontend/src/App.jsx`](frontend/src/App.jsx) | React Context auth state (`AuthProvider`, `useAuth`, `RequireRole`), role-based route protection, and `React.lazy` code splitting for manager consoles. |
| **Frontend — Design System** | [`frontend/src/index.css`](frontend/src/index.css) & [`frontend/src/components/InteractiveCreditCard.jsx`](frontend/src/components/InteractiveCreditCard.jsx) | Sport-lab Black Plum (`#2a1937`) + Haze Lavender (`#dcd2f4`) + Acid Citron (`#dfff66`) palette, `Space Grotesk` + `DM Sans` + `JetBrains Mono` typography, studio stone pedestals with `mix-blend-mode: multiply`, accessible native `<dialog>` modals, and 3D flippable payment card. |

---

## Tech Stack

- **Backend:** Python 3.12, Django 6.0, Django REST Framework 3.16, SimpleJWT (with token blacklisting), PostgreSQL (`psycopg2-binary`), ReportLab (PDF invoices), WhiteNoise
- **Frontend:** React 19, Vite 7, React Router 7, Lucide React, ESLint 9
- **Deployment:** Vercel Services (Beta) multi-service monorepo (`frontend` Vite SPA + `backend` Django WSGI serverless function)

---

## API Overview

| Domain | Endpoints | Highlights |
| --- | --- | --- |
| **Health** | `GET /api/health/` | Service readiness check |
| **Auth** | `POST /api/auth/register/`, `login/`, `logout/`, `token/refresh/`, `change-password/`, `GET/PATCH /api/auth/me/` | Case-insensitive email login, JWT refresh rotation + blacklist on logout & password change |
| **Catalog** | `GET/POST /api/products/sneakers/`, `GET/PATCH/DELETE /sneakers/:id/`, `POST /sneakers/bulk-discount/`, `GET /brands/`, `GET/POST/DELETE /categories/` | Effective-price filtering & sorting, server-side search, RBAC-gated `cost_price` and pricing writes |
| **Reviews & Wishlist** | `GET/POST /api/products/sneakers/:id/reviews/`, `PATCH /reviews/:id/moderate/`, `GET/POST/DELETE /wishlist/` | Verified-buyer check, moderation workflow, discount email alerts |
| **Cart** | `GET /api/cart/`, `POST /cart/add/`, `PATCH/DELETE /cart/items/:id/`, `POST /cart/merge/` | Guest session cart persisted and merged on login |
| **Orders & Fulfillment** | `GET /api/orders/`, `POST /orders/create/`, `POST /orders/:id/cancel/`, `GET/POST /orders/:id/returns/`, `GET/PATCH /orders/returns/:id/`, `GET/PATCH /orders/deliveries/:id/` | Guest & customer checkout, row-locked stock deduction, 10-pair guest cap, 30-day return window, restocking on refund approval |
| **Invoices & Reports** | `GET /api/orders/invoices/`, `GET /orders/invoices/:id/pdf/`, `GET /orders/reports/sales-summary/` | Sales Manager & signed-token guest PDF streaming, date-range validated revenue/cost/profit series |
| **Payments** | `POST /api/payments/verify/` | Guest-enabled demo payment check with server-side expiry (`MM/YY`) validation and scoped throttling |

---

## Local Development Setup

### Prerequisites
- Python 3.12+
- Node.js 20+
- PostgreSQL 14+ (optional for running tests—SQLite works out of the box)

### 1. Backend Setup

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Configure `backend/.env` with your local PostgreSQL credentials (or set `DATABASE_URL`):

```env
DJANGO_SECRET_KEY=replace-with-a-random-secret
DJANGO_DEBUG=true
DB_NAME=cs308_db
DB_USER=postgres
DB_PASSWORD=your_password
DB_HOST=localhost
DB_PORT=5432
CORS_ALLOWED_ORIGINS=http://localhost:5173
```

Run migrations, seed the full catalog & demo accounts, and start the API server:

```bash
python manage.py migrate
python manage.py prepare_demo_flow
python manage.py runserver 127.0.0.1:8000
```

### 2. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. In local development, the frontend automatically connects to `http://localhost:8000` (override with `VITE_API_URL` if needed).

---

## Testing

### Fast Zero-Setup Backend Suite (SQLite, ~0.5s)

```bash
cd backend
python manage.py test --settings=config.test_settings
```

### Full PostgreSQL Backend Suite (includes multi-threaded checkout concurrency test)

```bash
cd backend
python manage.py test
```

### Frontend Lint & Production Build

```bash
cd frontend
npm run lint
npm run build
```

---

## Deploying to Vercel

This repository is pre-configured for **Vercel Services** (currently in Beta) via the root [`vercel.json`](vercel.json):

- `frontend` (`root: "frontend"`) builds the Vite SPA and serves `/` and all client routes.
- `backend` (`root: "backend"`, `entrypoint: "config/wsgi.py"`) serves `/api/*` and `/media/*` on Python 3.12 with `media/products/**` bundled.

To deploy your own instance:
1. Import the repository into Vercel (no custom build overrides needed—`vercel.json` handles both services).
2. *(Optional for persistent storage)* Set `DATABASE_URL` (e.g., Supabase or Neon PostgreSQL) and `DJANGO_SECRET_KEY` in Vercel Project Settings → Environment Variables, then run `python manage.py migrate`.
3. Without `DATABASE_URL`, the backend automatically runs in self-seeded demo mode.

---

## Repository Map

```text
SoleVault-E-Commerce/
├── backend/
│   ├── accounts/          # Custom User model, JWT auth, role checks
│   ├── cart/              # Authenticated & guest carts + merge flow
│   ├── config/            # Settings, URLs, WSGI, demo bootstrap, permissions
│   ├── media/products/    # Bundled sneaker photography
│   ├── orders/            # Deep order/fulfillment domain, PDF invoices, analytics
│   ├── payments/          # Simulated payment validation
│   └── products/          # Catalog, pricing/media domain, reviews, wishlist
├── frontend/
│   ├── src/
│   │   ├── components/    # Navbar, SneakerCard, ShoeSlider, Dialog, Dashboard layout
│   │   ├── lib/           # Unified HTTP + single-flight JWT refresh, AuthProvider, formatters
│   │   └── pages/         # Storefront, detail, cart, orders, wishlist & manager consoles
│   └── vite.config.ts
├── docs/screenshots/      # Real application screenshots used in this README
├── CONTEXT.md             # Domain glossary & business invariants
├── .ua/                   # Understand-Anything knowledge graph & onboarding tour
└── vercel.json            # Multi-service Vercel deployment manifest
```
