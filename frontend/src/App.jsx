import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import { CheckCircle2, X } from "lucide-react";

import { AuthProvider, RequireRole, useAuth } from "./lib/auth";
import { httpRequest } from "./lib/http";
import {
  addToGuestCart,
  clearGuestCart,
  getGuestCart,
  mergeGuestCartToServer,
  removeGuestCartItem,
  toCartPayload,
  updateGuestCartItem,
} from "./utils/cart";
import CartPage from "./pages/CartPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import OrdersPage from "./pages/OrdersPage";
import SignupPage from "./pages/SignupPage";
import SneakerDetail from "./pages/SneakerDetail";
import WishlistPage from "./pages/WishlistPage";

const ProductManagerDashboard = lazy(() => import("./pages/ProductManagerDashboard"));
const SalesManagerDashboard = lazy(() => import("./pages/SalesManagerDashboard"));

function normalizeCart(cart) {
  return [...(cart?.items ?? [])]
    .sort((a, b) => Number(a.id || 0) - Number(b.id || 0))
    .map((item) => ({
      id: item.id,
      slug: item.product_slug,
      name: item.product_name,
      brand: item.brand,
      description: item.description,
      accent: item.accent,
      image: item.image_url,
      size_id: item.size_id,
      size: item.size,
      size_system: item.size_system,
      product_id:
        Number(item.product_id) ||
        Number(String(item.product_slug || "").replace("sneaker-", "")) ||
        null,
      price: Number(item.unit_price),
      quantity: item.quantity,
    }));
}

function AppRoutes() {
  const { token, isAuthenticated, isCustomer, role, clearSession } = useAuth();
  const [addToast, setAddToast] = useState(null);
  const [cartItems, setCartItems] = useState(() =>
    localStorage.getItem("access_token") ? [] : getGuestCart()
  );
  const [cartReady, setCartReady] = useState(() => !localStorage.getItem("access_token"));

  const showAddToast = useCallback((sneaker, sizeOption, quantity = 1) => {
    const sizeLabel = `${sizeOption.size_system} ${sizeOption.size}`;
    const qtyPrefix = quantity > 1 ? `${quantity}× ` : "";
    setAddToast({
      key: Date.now(),
      message: `${qtyPrefix}${sneaker.name} (${sizeLabel}) added to cart`,
    });
  }, []);

  useEffect(() => {
    if (!addToast) return undefined;
    const timer = setTimeout(() => setAddToast(null), 5000);
    return () => clearTimeout(timer);
  }, [addToast]);

  useEffect(() => {
    if (!isAuthenticated) {
      setCartItems(getGuestCart());
      setCartReady(true);
      return undefined;
    }
    if (role && !isCustomer) {
      setCartItems([]);
      setCartReady(true);
      return undefined;
    }

    let cancelled = false;
    setCartReady(false);

    const loadCart = async () => {
      try {
        await mergeGuestCartToServer();
        const data = await httpRequest("/api/cart/");
        if (!cancelled) {
          setCartItems(normalizeCart(data));
        }
      } catch (error) {
        if (cancelled) return;
        if (error?.status === 401) {
          clearSession();
          setCartItems(getGuestCart());
        } else {
          setCartItems([]);
        }
      } finally {
        if (!cancelled) {
          setCartReady(true);
        }
      }
    };

    loadCart();
    return () => {
      cancelled = true;
    };
  }, [token, isAuthenticated, isCustomer, role, clearSession]);

  const addToCart = useCallback(
    async (sneaker, sizeOption, quantity = 1) => {
      if (!sizeOption?.id) {
        throw new Error("Select a size before adding to cart.");
      }

      if (!isAuthenticated) {
        const nextCart = addToGuestCart(sneaker, sizeOption, quantity);
        setCartItems(nextCart);
        showAddToast(sneaker, sizeOption, quantity);
        return;
      }

      try {
        const data = await httpRequest("/api/cart/items/", {
          method: "POST",
          body: toCartPayload(sneaker, sizeOption, quantity),
        });
        setCartItems(normalizeCart(data));
        showAddToast(sneaker, sizeOption, quantity);
      } catch (error) {
        if (error?.status === 401) {
          clearSession();
          const nextCart = addToGuestCart(sneaker, sizeOption, quantity);
          setCartItems(nextCart);
          showAddToast(sneaker, sizeOption, quantity);
          return;
        }
        throw error;
      }
    },
    [isAuthenticated, clearSession, showAddToast]
  );

  const updateCartQuantity = useCallback(
    async (id, quantity) => {
      if (!isAuthenticated) {
        const currentItem = cartItems.find((item) => item.id === id);
        if (currentItem && quantity > currentItem.quantity) {
          const sneakerId =
            currentItem.product_id ??
            Number(String(currentItem.slug || "").replace("sneaker-", ""));
          const detail = await httpRequest(`/api/products/sneakers/${sneakerId}/`, {
            skipAuth: true,
          });
          const selectedSize = (detail?.sizes || []).find(
            (size) => size.id === currentItem.size_id
          );
          const stock = Number(selectedSize?.stock ?? 0);
          if (!selectedSize) {
            throw new Error("The selected size is no longer available.");
          }
          if (quantity > stock) {
            throw new Error(
              `Only ${stock} left for size ${selectedSize.size_system} ${selectedSize.size}.`
            );
          }
        }
        setCartItems(updateGuestCartItem(id, quantity));
        return;
      }

      try {
        const data = await httpRequest(`/api/cart/items/${id}/`, {
          method: "PATCH",
          body: { quantity },
        });
        setCartItems(normalizeCart(data));
      } catch (error) {
        if (error?.status === 401) {
          clearSession();
          setCartItems(getGuestCart());
        }
        throw error;
      }
    },
    [isAuthenticated, cartItems, clearSession]
  );

  const removeFromCart = useCallback(
    async (id) => {
      if (!isAuthenticated) {
        setCartItems(removeGuestCartItem(id));
        return;
      }
      try {
        const data = await httpRequest(`/api/cart/items/${id}/delete/`, {
          method: "DELETE",
        });
        setCartItems(normalizeCart(data));
      } catch (error) {
        if (error?.status === 401) {
          clearSession();
          setCartItems(getGuestCart());
        }
        throw error;
      }
    },
    [isAuthenticated, clearSession]
  );

  const clearCart = useCallback(async () => {
    if (!isAuthenticated) {
      clearGuestCart();
      setCartItems([]);
      return;
    }
    try {
      await httpRequest("/api/cart/clear/", { method: "POST" });
    } catch (error) {
      if (error?.status === 401) {
        clearSession();
      }
      throw error;
    }
    setCartItems([]);
  }, [isAuthenticated, clearSession]);

  const cartCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <>
      <Suspense
        fallback={
          <div className="page-loading-shell">
            <p className="page-loading-text">Loading view</p>
          </div>
        }
      >
      <Routes>
        <Route path="/" element={<Navigate to="/home" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />

        <Route
          path="/home"
          element={<HomePage onAddToCart={addToCart} cartCount={cartCount} />}
        />

        <Route
          path="/manager/dashboard"
          element={
            <RequireRole allowedRoles={["product_manager"]}>
              <ProductManagerDashboard cartCount={cartCount} />
            </RequireRole>
          }
        />

        <Route
          path="/sales/dashboard"
          element={
            <RequireRole allowedRoles={["sales_manager"]}>
              <SalesManagerDashboard cartCount={cartCount} />
            </RequireRole>
          }
        />

        <Route
          path="/sneakers/:id"
          element={<SneakerDetail onAddToCart={addToCart} cartCount={cartCount} />}
        />

        <Route
          path="/cart"
          element={
            <RequireRole allowedRoles={["customer"]} allowGuest>
              <CartPage
                cartItems={cartItems}
                cartReady={cartReady}
                onUpdateQuantity={updateCartQuantity}
                onRemoveFromCart={removeFromCart}
                onClearCart={clearCart}
                cartCount={cartCount}
              />
            </RequireRole>
          }
        />

        <Route
          path="/orders"
          element={
            <RequireRole allowedRoles={["customer"]}>
              <OrdersPage cartCount={cartCount} />
            </RequireRole>
          }
        />

        <Route
          path="/wishlist"
          element={
            <RequireRole allowedRoles={["customer"]}>
              <WishlistPage cartCount={cartCount} />
            </RequireRole>
          }
        />

        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
      </Suspense>

      {addToast ? (
        <div className="cart-action-toast" role="status" aria-live="polite" key={addToast.key}>
          <div className="cart-action-toast-head">
            <CheckCircle2 size={16} strokeWidth={1.5} className="toast-icon" aria-hidden="true" />
            <p>{addToast.message}</p>
            <button
              type="button"
              className="sv-icon-btn"
              onClick={() => setAddToast(null)}
              aria-label="Dismiss notification"
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
          <div className="cart-action-toast-actions">
            <Link to="/cart" className="sv-btn-primary" onClick={() => setAddToast(null)}>
              View cart
            </Link>
            <button
              type="button"
              className="sv-btn-secondary"
              onClick={() => setAddToast(null)}
            >
              Keep browsing
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
