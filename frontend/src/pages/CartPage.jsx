import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Minus,
  Plus,
  Trash2,
} from "lucide-react";

import Navbar from "../components/Navbar";
import { useAuth } from "../lib/auth";
import { extractErrorMessage, formatCurrency, formatDateTime } from "../lib/format";
import { httpRequest } from "../lib/http";

function formatCardNumber(raw) {
  return raw.replace(/\D/g, "").slice(0, 16).replace(/(.{4})/g, "$1 ").trim();
}

function formatExpiry(raw) {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  return digits.length >= 3 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

function getMissingProfileFields(profile) {
  if (!profile) return ["tax_id", "home_address"];
  return ["tax_id", "home_address"].filter((field) => !String(profile[field] || "").trim());
}

function CartPage({
  cartItems,
  cartReady = true,
  onUpdateQuantity,
  onRemoveFromCart,
  onClearCart,
  cartCount,
}) {
  const { user, isAuthenticated, saveSession } = useAuth();

  const [step, setStep] = useState("cart");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [invoiceOrder, setInvoiceOrder] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileForm, setProfileForm] = useState({
    tax_id: user?.tax_id || "",
    home_address: user?.home_address || "",
  });

  const total = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const resetCheckoutFields = () => {
    setDeliveryAddress("");
    setCardNumber("");
    setCardExpiry("");
    setCardCvv("");
    setError("");
  };

  const resolveSneakerId = (item) =>
    Number(item.product_id) ||
    Number(String(item.slug || "").replace("sneaker-", "")) ||
    item.id;

  const handleStartCheckout = async () => {
    setError("");
    setInvoiceOrder(null);
    setProfileLoading(true);
    try {
      const profile = await httpRequest("/api/auth/me/");
      saveSession({ user: profile });
      const missingFields = getMissingProfileFields(profile);
      setProfileForm({
        tax_id: profile.tax_id || "",
        home_address: profile.home_address || "",
      });

      if (missingFields.length) {
        setStep("profile");
        return;
      }

      if (!deliveryAddress.trim() && profile.home_address) {
        setDeliveryAddress(profile.home_address);
      }
      setStep("address");
    } catch (err) {
      setError(extractErrorMessage(err, "Could not load your profile before checkout."));
    } finally {
      setProfileLoading(false);
    }
  };

  const handleProfileSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setProfileLoading(true);
    try {
      const profile = await httpRequest("/api/auth/me/", {
        method: "PATCH",
        body: {
          tax_id: profileForm.tax_id.trim(),
          home_address: profileForm.home_address.trim(),
        },
      });
      saveSession({ user: profile });
      if (!deliveryAddress.trim() && profile.home_address) {
        setDeliveryAddress(profile.home_address);
      }
      setStep("address");
    } catch (err) {
      setError(extractErrorMessage(err, "Could not update your customer profile."));
    } finally {
      setProfileLoading(false);
    }
  };

  const handleAddressSubmit = (event) => {
    event.preventDefault();
    setError("");
    setInvoiceOrder(null);
    setStep("card");
  };

  const handleQuantityChange = async (item, nextQuantity) => {
    setError("");
    try {
      await onUpdateQuantity(item.id, nextQuantity);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not update cart quantity."));
    }
  };

  const handleRemoveItem = async (itemId) => {
    setError("");
    try {
      await onRemoveFromCart(itemId);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not remove this item from cart."));
    }
  };

  const handleConfirmOrder = async (event) => {
    event.preventDefault();
    setError("");

    const digitsOnly = cardNumber.replace(/\D/g, "");
    const expiryMatch = /^(\d{2})\/(\d{2})$/.exec(cardExpiry.trim());
    if (digitsOnly.length < 13 || digitsOnly.length > 19) {
      setError("Enter a valid 13 to 19 digit card number.");
      return;
    }
    if (!expiryMatch) {
      setError("Enter card expiry in MM/YY format.");
      return;
    }
    if (!/^\d{3,4}$/.test(cardCvv.trim())) {
      setError("Enter a valid 3 or 4 digit security code.");
      return;
    }

    setLoading(true);
    try {
      // 1) Verify live stock for every cart line BEFORE authorizing payment
      const itemPayloads = await Promise.all(
        cartItems.map(async (item) => {
          if (!item.size_id) {
            throw new Error(`Size is required for "${item.name}". Remove and re-add the item.`);
          }
          const sneakerId = resolveSneakerId(item);
          const sneaker = await httpRequest(`/api/products/sneakers/${sneakerId}/`, {
            skipAuth: true,
          });
          const selectedSize = (sneaker.sizes || []).find((s) => s.id === item.size_id);
          if (!selectedSize) {
            throw new Error(`Selected size is no longer available for "${item.name}".`);
          }
          if (selectedSize.stock < item.quantity) {
            throw new Error(
              `Only ${selectedSize.stock} left for "${item.name}" (${selectedSize.size_system} ${selectedSize.size}).`
            );
          }
          return {
            sneaker_id: sneakerId,
            size_id: item.size_id,
            quantity: item.quantity,
          };
        })
      );

      // 2) Verify payment
      const [, month, year] = expiryMatch;
      await httpRequest("/api/payments/verify/", {
        method: "POST",
        body: {
          card_number: digitsOnly,
          expiry_month: month,
          expiry_year: year,
          cvv: cardCvv.trim(),
          amount: total.toFixed(2),
        },
      });

      // 3) Create order atomically
      const order = await httpRequest("/api/orders/create/", {
        method: "POST",
        body: {
          delivery_address: deliveryAddress.trim(),
          credit_card_last4: digitsOnly.slice(-4),
          items: itemPayloads,
        },
      });

      // Show invoice immediately even if cart-clear request hits a transient error
      setInvoiceOrder(order);
      resetCheckoutFields();
      setStep("invoice");
      try {
        await onClearCart();
      } catch {
        // Order already placed; avoid blocking confirmation
      }
    } catch (err) {
      const payload = err?.payload || err?.response?.data || {};
      if (payload.tax_id || payload.home_address) {
        setProfileForm((prev) => ({
          tax_id: prev.tax_id,
          home_address: prev.home_address || deliveryAddress,
        }));
        setStep("profile");
      }
      setError(extractErrorMessage(err, "Could not complete your order."));
    } finally {
      setLoading(false);
    }
  };

  const renderInvoiceConfirmation = () => {
    const invoiceItems = invoiceOrder?.items || [];
    return (
      <section className="invoice-confirm-card">
        <header className="invoice-confirm-header">
          <div>
            <p className="invoice-confirm-status">
              <CheckCircle2 size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Order confirmed</span>
            </p>
            <h1 className="page-title">
              Invoice {invoiceOrder.invoice_number || `#${invoiceOrder.id}`}
            </h1>
            <p className="page-subtitle">
              Order #{invoiceOrder.id} · {formatDateTime(invoiceOrder.created_at)}
            </p>
          </div>
          <div className="invoice-confirm-total">
            <span className="meta-label">Total paid</span>
            <strong className="mono-value">{formatCurrency(invoiceOrder.total_price)}</strong>
          </div>
        </header>

        <div className="invoice-confirm-meta">
          <p className={invoiceOrder.invoice_email_sent ? "detail-success" : "catalog-error"}>
            {invoiceOrder.invoice_email_sent
              ? `Invoice PDF emailed to ${invoiceOrder.customer_email || user?.email}`
              : invoiceOrder.invoice_email_error || "Invoice email delivery was skipped."}
          </p>
          <p className="section-note">
            <span className="meta-label">Delivery address:</span> {invoiceOrder.delivery_address}
          </p>
          {invoiceOrder.credit_card_last4 ? (
            <p className="section-note">
              <span className="meta-label">Payment:</span> Card ending{" "}
              <span className="mono-value">{invoiceOrder.credit_card_last4}</span>
            </p>
          ) : null}
        </div>

        <div className="order-items-stack">
          {invoiceItems.map((item) => {
            const name =
              item.sneaker_detail?.name ||
              item.sneaker_detail?.brand_name ||
              `Sneaker #${item.sneaker}`;
            const brand = item.sneaker_detail?.brand_name;
            const size = item.size_value ? `${item.size_system} ${item.size_value}` : "—";
            return (
              <div key={item.id} className="order-item-row">
                <div className="order-item-info">
                  {brand ? <span className="order-item-brand">{brand}</span> : null}
                  <span className="order-item-name">{name}</span>
                  <p className="order-item-meta">
                    <span className="mono-value">{size}</span> · Qty {item.quantity} ·{" "}
                    <span className="mono-value">{formatCurrency(item.unit_price)}</span>
                  </p>
                </div>
                <span className="order-item-subtotal mono-value">
                  {formatCurrency(item.subtotal)}
                </span>
              </div>
            );
          })}
        </div>

        <div className="invoice-confirm-actions">
          <Link to="/orders" className="sv-btn-primary">
            View orders
          </Link>
          <Link to="/home" className="sv-btn-secondary">
            Continue shopping
          </Link>
        </div>
      </section>
    );
  };

  return (
    <div className="page">
      <Navbar user={user} cartCount={cartCount} />

      <main className="home-content">
        {invoiceOrder ? (
          renderInvoiceConfirmation()
        ) : (
          <>
            <section className="cart-layout">
              <div className="cart-copy">
                <h1 className="page-title">Shopping cart</h1>
                <p className="page-subtitle">
                  Review your selected pairs, adjust quantities, or proceed to checkout
                </p>
              </div>

              <div className="cart-summary-card">
                <div className="cart-summary-row">
                  <span className="meta-label">Items</span>
                  <span className="mono-value">{cartCount}</span>
                </div>
                <div className="cart-summary-row cart-summary-row-total">
                  <span className="meta-label">Estimated total</span>
                  <span className="cart-summary-total mono-value">{formatCurrency(total)}</span>
                </div>

                <div className="cart-summary-buttons">
                  {cartItems.length > 0 && step === "cart" ? (
                    isAuthenticated ? (
                      <button
                        type="button"
                        className="sv-btn-primary"
                        onClick={handleStartCheckout}
                        disabled={profileLoading}
                      >
                        {profileLoading ? "Checking profile..." : "Proceed to checkout"}
                      </button>
                    ) : (
                      <Link
                        to="/login"
                        state={{ redirectTo: "/cart" }}
                        className="sv-btn-primary"
                      >
                        Sign in to checkout
                      </Link>
                    )
                  ) : null}
                  <Link to="/home" className="sv-btn-secondary">
                    Continue shopping
                  </Link>
                </div>
              </div>
            </section>

            {error ? <p className="catalog-error" role="alert">{error}</p> : null}

            {step === "profile" ? (
              <section className="checkout-step-card">
                <p className="checkout-step-meta">Account details required</p>
                <h2 className="section-title">Complete billing profile</h2>
                <p className="section-note">
                  Tax ID and home address are required for invoice generation.
                </p>
                <form className="auth-form" onSubmit={handleProfileSubmit}>
                  <div className="form-group">
                    <label htmlFor="checkout-tax-id">Tax ID</label>
                    <input
                      id="checkout-tax-id"
                      value={profileForm.tax_id}
                      onChange={(event) =>
                        setProfileForm((prev) => ({ ...prev, tax_id: event.target.value }))
                      }
                      required
                      autoComplete="off"
                      placeholder="TR-000-000"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="checkout-home-address">Home address</label>
                    <textarea
                      id="checkout-home-address"
                      value={profileForm.home_address}
                      onChange={(event) =>
                        setProfileForm((prev) => ({ ...prev, home_address: event.target.value }))
                      }
                      required
                      rows={3}
                      autoComplete="street-address"
                      placeholder="Street, apartment, city, country"
                    />
                  </div>
                  <div className="checkout-step-actions">
                    <button
                      type="button"
                      className="sv-btn-secondary"
                      onClick={() => {
                        setStep("cart");
                        setError("");
                      }}
                      disabled={profileLoading}
                    >
                      Back to cart
                    </button>
                    <button type="submit" className="sv-btn-primary" disabled={profileLoading}>
                      {profileLoading ? "Saving..." : "Save and continue"}
                    </button>
                  </div>
                </form>
              </section>
            ) : null}

            {step === "address" ? (
              <section className="checkout-step-card">
                <p className="checkout-step-meta">Step 1 of 2</p>
                <h2 className="section-title">Delivery address</h2>
                <p className="section-note">Confirm where this order should be shipped.</p>
                <form onSubmit={handleAddressSubmit} className="auth-form">
                  <div className="form-group">
                    <label htmlFor="delivery-address">Shipping address</label>
                    <textarea
                      id="delivery-address"
                      required
                      rows={3}
                      autoComplete="shipping street-address"
                      value={deliveryAddress}
                      onChange={(event) => setDeliveryAddress(event.target.value)}
                      placeholder="Street, apartment, city, country"
                    />
                  </div>
                  <div className="checkout-step-actions">
                    <button
                      type="button"
                      className="sv-btn-secondary"
                      onClick={() => {
                        setStep("cart");
                        setError("");
                      }}
                    >
                      <ArrowLeft size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>Back</span>
                    </button>
                    <button type="submit" className="sv-btn-primary">
                      <span>Continue to payment</span>
                      <ArrowRight size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  </div>
                </form>
              </section>
            ) : null}

            {step === "card" ? (
              <section className="checkout-step-card">
                <p className="checkout-step-meta">Step 2 of 2</p>
                <h2 className="section-title">Payment details</h2>
                <p className="section-note">
                  Total due: <strong className="mono-value">{formatCurrency(total)}</strong>. Only
                  the last four digits are stored on your receipt.
                </p>
                <form onSubmit={handleConfirmOrder} className="auth-form">
                  <div className="form-group">
                    <label htmlFor="card-number">Card number</label>
                    <input
                      id="card-number"
                      required
                      value={cardNumber}
                      onChange={(event) => setCardNumber(formatCardNumber(event.target.value))}
                      placeholder="4242 4242 4242 4242"
                      inputMode="numeric"
                      autoComplete="cc-number"
                      className="mono-input"
                    />
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label htmlFor="card-expiry">Expiry (MM/YY)</label>
                      <input
                        id="card-expiry"
                        required
                        value={cardExpiry}
                        onChange={(event) => setCardExpiry(formatExpiry(event.target.value))}
                        placeholder="12/30"
                        inputMode="numeric"
                        autoComplete="cc-exp"
                        className="mono-input"
                      />
                    </div>
                    <div className="form-group">
                      <label htmlFor="card-cvv">Security code</label>
                      <input
                        id="card-cvv"
                        required
                        maxLength={4}
                        value={cardCvv}
                        onChange={(event) =>
                          setCardCvv(event.target.value.replace(/\D/g, "").slice(0, 4))
                        }
                        placeholder="123"
                        inputMode="numeric"
                        autoComplete="cc-csc"
                        className="mono-input"
                      />
                    </div>
                  </div>
                  <div className="checkout-step-actions">
                    <button
                      type="button"
                      className="sv-btn-secondary"
                      onClick={() => {
                        setStep("address");
                        setError("");
                      }}
                      disabled={loading}
                    >
                      <ArrowLeft size={15} strokeWidth={1.5} aria-hidden="true" />
                      <span>Back</span>
                    </button>
                    <button type="submit" className="sv-btn-primary" disabled={loading}>
                      {loading ? "Processing..." : `Pay ${formatCurrency(total)}`}
                    </button>
                  </div>
                </form>
              </section>
            ) : null}

            {!cartReady ? (
              <p className="catalog-loading">Loading cart</p>
            ) : cartItems.length === 0 ? (
              <section className="cart-empty">
                <h2 className="section-title">Your cart is empty</h2>
                <p className="section-note">
                  Select a pair from the catalog to begin an order.
                </p>
                <Link to="/home" className="sv-btn-primary">
                  Browse catalog
                </Link>
              </section>
            ) : (
              <section className="cart-items">
                {cartItems.map((item) => {
                  const detailPath = `/sneakers/${resolveSneakerId(item)}`;
                  const brandLabel = item.brand || "SoleVault";
                  return (
                    <article key={item.id} className="cart-item-card">
                      <Link to={detailPath} className="cart-item-media" aria-label={item.name}>
                        {item.image ? (
                          <img
                            className="cart-item-image"
                            src={item.image}
                            alt={`${brandLabel} ${item.name}`}
                          />
                        ) : (
                          <div className="cart-item-fallback" aria-hidden="true">
                            <span>{brandLabel.slice(0, 2).toUpperCase()}</span>
                          </div>
                        )}
                      </Link>

                      <div className="cart-item-info">
                        <span className="sneaker-brand">{brandLabel}</span>
                        <h2 className="sneaker-name">
                          <Link to={detailPath} className="sneaker-name-link">
                            {item.name}
                          </Link>
                        </h2>
                        {item.size_id ? (
                          <span className="spec-tag">
                            {item.size_system} {item.size}
                          </span>
                        ) : null}
                      </div>

                      <div className="cart-item-actions">
                        <div className="cart-qty-controls">
                          <button
                            type="button"
                            className="cart-qty-btn"
                            onClick={() =>
                              item.quantity === 1
                                ? handleRemoveItem(item.id)
                                : handleQuantityChange(item, item.quantity - 1)
                            }
                            aria-label={`Decrease quantity of ${item.name}`}
                          >
                            <Minus size={14} strokeWidth={1.5} aria-hidden="true" />
                          </button>
                          <span className="cart-qty-value">{item.quantity}</span>
                          <button
                            type="button"
                            className="cart-qty-btn"
                            onClick={() => handleQuantityChange(item, item.quantity + 1)}
                            aria-label={`Increase quantity of ${item.name}`}
                          >
                            <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
                          </button>
                        </div>

                        <p className="cart-item-total mono-value">
                          {formatCurrency(item.price * item.quantity)}
                        </p>

                        <button
                          type="button"
                          className="sv-btn-danger-ghost"
                          onClick={() => handleRemoveItem(item.id)}
                          aria-label={`Remove ${item.name}`}
                        >
                          <Trash2 size={15} strokeWidth={1.5} aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default CartPage;
