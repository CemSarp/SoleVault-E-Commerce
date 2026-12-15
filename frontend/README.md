# SoleVault Frontend

React 19 + Vite 8 storefront and role consoles for the SoleVault sneaker e-commerce platform.

## Architecture

- `src/lib/http.js` — Unified HTTP transport with single-flight JWT refresh, AbortSignal cancellation, multipart uploads, and PDF blob downloads.
- `src/lib/auth.jsx` — Session provider (`AuthProvider`, `useAuth`, `RequireRole`) enforcing role access across customer, product manager, and sales manager routes.
- `src/lib/format.js` — Canonical USD currency (`$X.XX`), local ISO date, error normalization, and paginated payload helpers.
- `src/components/ui/Dialog.jsx` — Native `<dialog>` modal and confirmation primitive (`showModal()`, Escape, light-dismiss, scroll containment).
- `src/components/RoleDashboardLayout.jsx` — Shared tabbed console shell for Product Manager and Sales Manager dashboards (code-split via `React.lazy`).

## Commands

```bash
npm install
npm run dev      # http://localhost:5173 (proxies / calls VITE_API_URL or localhost:8000)
npm run lint     # ESLint across src/**/*.{js,jsx}
npm run build    # Production bundle in dist/
```
