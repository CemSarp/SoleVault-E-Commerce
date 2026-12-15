import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Download,
  Lock,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  Trash2,
  Truck,
} from "lucide-react";

import InteractiveCreditCard from "../components/InteractiveCreditCard";
import Navbar from "../components/Navbar";
import { useAuth } from "../lib/auth";
import { extractErrorMessage, formatCurrency, formatDateTime } from "../lib/format";
import { httpRequest } from "../lib/http";
import { buildApiUrl } from "../utils/apiBase";

function formatCardNumberInput(raw) {
  const cleaned = raw.replace(/\s+/g, "").slice(0, 19);
  return cleaned.replace(/(.{4})/g, "$1 ").trim();
}

function formatExpiryInput(raw) {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  return digits.length >= 3 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

function validateExpiryString(raw) {
  const match = /^(\d{2})\/(\d{2})$/.exec(String(raw || "").trim());
  if (!match) {
    return { valid: false, reason: "Enter a valid expiry date in MM/YY format." };
  }
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  if (month < 1 || month > 12) {
    return { valid: false, reason: "Expiry month must be between 01 and 12." };
  }
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return { valid: false, reason: "This card has expired. Enter a future MM/YY date." };
  }
  return { valid: true, month: match[1], year: match[2] };
}

function getMissingProfileFields(profile) {
  if (!profile) return ["tax_id", "home_address"];
  return ["tax_id", "home_address"].filter((field) => !String(profile[field] || "").trim());
}

function buildComposedAddress(shipping) {
  const parts = [
    shipping.street.trim(),
    [shipping.city.trim(), shipping.postalCode.trim()].filter(Boolean).join(" "),
    shipping.country.trim(),
  ].filter(Boolean);
  const base = parts.join(", ");
  const note = shipping.note.trim();
  return note ? `${base} (${note})` : base;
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
  const [shipping, setShipping] = useState({
    fullName: [user?.first_name, user?.last_name].filter(Boolean).join(" ") || "",
    email: user?.email || "",
    street: user?.home_address || "",
    city: "",
    postalCode: "",
    country: "",
    note: "",
  });

  // Payment card state
  const [cardHolder, setCardHolder] = useState(
    [user?.first_name, user?.last_name].filter(Boolean).join(" ") || ""
  );
  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [cardFlipped, setCardFlipped] = useState(false);
  const [activeCardField, setActiveCardField] = useState("");

  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState("");
  const [invoiceOrder, setInvoiceOrder] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileForm, setProfileForm] = useState({
    tax_id: user?.tax_id || "",
    home_address: user?.home_address || "",
  });

  const total = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const expiryCheck = cardExpiry.length >= 5 ? validateExpiryString(cardExpiry) : { valid: true };

  const resetCheckoutFields = () => {
    setCardNumber("");
    setCardExpiry("");
    setCardCvv("");
    setCardFlipped(false);
    setActiveCardField("");
    setError("");
  };

  const resolveSneakerId = (item) =>
    Number(item.product_id) ||
    Number(String(item.slug || "").replace("sneaker-", "")) ||
    item.id;

  const handleStartCheckout = async () => {
    setError("");
    setInvoiceOrder(null);

    if (!isAuthenticated) {
      setStep("address");
      return;
    }

    setProfileLoading(true);
    try {
      const profile = await httpRequest("/api/auth/me/");
      saveSession({ user: profile });
      const missingFields = getMissingProfileFields(profile);
      setProfileForm({
        tax_id: profile.tax_id || "",
        home_address: profile.home_address || "",
      });

      const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.username || "";
      setShipping((prev) => ({
        ...prev,
        fullName: prev.fullName || fullName,
        email: profile.email || prev.email,
        street: prev.street || profile.home_address || "",
      }));
      setCardHolder((prev) => prev || fullName);

      if (missingFields.length) {
        setStep("profile");
        return;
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
      setShipping((prev) => ({
        ...prev,
        street: prev.street || profile.home_address || "",
      }));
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
    if (!shipping.fullName.trim()) {
      setError("Please enter the recipient's full name.");
      return;
    }
    if (!isAuthenticated && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(shipping.email.trim())) {
      setError("Enter a valid email address for your order receipt.");
      return;
    }
    if (!shipping.street.trim()) {
      setError("Enter a street address for delivery.");
      return;
    }
    if (!cardHolder.trim()) {
      setCardHolder(shipping.fullName.trim());
    }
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

    // Validate expiry date only (card number & CVV are for realistic demo presentation)
    const expiryResult = validateExpiryString(cardExpiry);
    if (!expiryResult.valid) {
      setError(expiryResult.reason);
      return;
    }

    const composedAddress = buildComposedAddress(shipping);
    if (!composedAddress) {
      setError("Please complete your delivery address.");
      setStep("address");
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

      // 2) Verify payment (expiry checked on server; works for guests & customers)
      const paymentResponse = await httpRequest("/api/payments/verify/", {
        method: "POST",
        skipAuth: !isAuthenticated,
        body: {
          card_number: cardNumber,
          expiry_month: expiryResult.month,
          expiry_year: expiryResult.year,
          cvv: cardCvv,
          amount: total.toFixed(2),
        },
      });

      // 3) Create order atomically (works for guests & customers)
      const orderPayload = {
        delivery_address: composedAddress,
        credit_card_last4: paymentResponse.last4 || "0000",
        items: itemPayloads,
      };
      if (!isAuthenticated) {
        orderPayload.guest_name = shipping.fullName.trim();
        orderPayload.guest_email = shipping.email.trim();
      }

      const order = await httpRequest("/api/orders/create/", {
        method: "POST",
        skipAuth: !isAuthenticated,
        body: orderPayload,
      });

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
      if (isAuthenticated && (payload.tax_id || payload.home_address)) {
        setProfileForm((prev) => ({
          tax_id: prev.tax_id,
          home_address: prev.home_address || composedAddress,
        }));
        setStep("profile");
      }
      setError(extractErrorMessage(err, "Could not complete your order."));
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadInvoicePdf = async () => {
    if (!invoiceOrder?.invoice_id || !invoiceOrder?.invoice_download_token) return;
    setDownloadingPdf(true);
    try {
      const url = buildApiUrl(
        `/api/orders/invoices/${invoiceOrder.invoice_id}/pdf/?token=${encodeURIComponent(
          invoiceOrder.invoice_download_token
        )}`
      );
      const response = await fetch(url);
      if (!response.ok) throw new Error("Could not download invoice PDF.");
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `${invoiceOrder.invoice_number || `order-${invoiceOrder.id}`}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not download invoice PDF."));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const renderCheckoutProgress = () => {
    const steps = [
      { id: "address", number: "01", label: "Shipping" },
      { id: "card", number: "02", label: "Payment" },
      { id: "invoice", number: "03", label: "Receipt" },
    ];
    const currentIndex =
      step === "address" || step === "profile" ? 0 : step === "card" ? 1 : 2;

    return (
      <ol className="checkout-stepper" aria-label="Checkout progress">
        {steps.map((s, idx) => (
          <li
            key={s.id}
            className={`checkout-stepper-item ${
              idx === currentIndex ? "is-current" : idx < currentIndex ? "is-complete" : ""
            }`}
          >
            <span className="checkout-stepper-num mono-value">{s.number}</span>
            <span className="checkout-stepper-label">{s.label}</span>
          </li>
        ))}
      </ol>
    );
  };

  const renderOrderSummarySidebar = () => (
    <aside className="checkout-sidebar" aria-label="Order summary">
      <div className="checkout-sidebar-header">
        <h3 className="checkout-sidebar-title">Order summary</h3>
        <span className="spec-tag">{cartCount} {cartCount === 1 ? "pair" : "pairs"}</span>
      </div>

      <div className="checkout-sidebar-items">
        {cartItems.map((item) => (
          <div key={item.id} className="checkout-sidebar-item">
            <div className="checkout-sidebar-thumb">
              {item.image ? (
                <img src={item.image} alt={item.name} />
              ) : (
                <span>{(item.brand || "SV").slice(0, 2).toUpperCase()}</span>
              )}
            </div>
            <div className="checkout-sidebar-item-copy">
              <span className="checkout-sidebar-item-brand">{item.brand || "SoleVault"}</span>
              <span className="checkout-sidebar-item-name">{item.name}</span>
              <span className="checkout-sidebar-item-meta mono-value">
                {item.size ? `${item.size_system} ${item.size}` : "Standard"} · Qty {item.quantity}
              </span>
            </div>
            <span className="checkout-sidebar-item-price mono-value">
              {formatCurrency(item.price * item.quantity)}
            </span>
          </div>
        ))}
      </div>

      <div className="checkout-sidebar-totals">
        <div className="checkout-sidebar-row">
          <span className="meta-label">Subtotal</span>
          <span className="mono-value">{formatCurrency(total)}</span>
        </div>
        <div className="checkout-sidebar-row">
          <span className="meta-label">Express courier</span>
          <span className="checkout-free-badge mono-value">FREE</span>
        </div>
        <div className="checkout-sidebar-row checkout-sidebar-row-total">
          <span>Total due</span>
          <strong className="mono-value">{formatCurrency(total)}</strong>
        </div>
      </div>

      <div className="checkout-trust-row">
        <ShieldCheck size={15} strokeWidth={1.75} aria-hidden="true" />
        <span>Instant PDF invoice &amp; 30-day return window</span>
      </div>
    </aside>
  );

  const renderInvoiceConfirmation = () => {
    const invoiceItems = invoiceOrder?.items || [];
    return (
      <section className="invoice-confirm-card">
        <header className="invoice-confirm-header">
          <div>
            <p className="invoice-confirm-status">
              <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>Order confirmed</span>
            </p>
            <h1 className="page-title">
              Invoice {invoiceOrder.invoice_number || `#${invoiceOrder.id}`}
            </h1>
            <p className="page-subtitle">
              Order #{invoiceOrder.id} · {formatDateTime(invoiceOrder.created_at)}
              {invoiceOrder.is_guest ? " · Guest checkout" : ""}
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
              ? `Invoice PDF sent to ${invoiceOrder.customer_email || user?.email}`
              : invoiceOrder.invoice_email_error || "Invoice ready for download below."}
          </p>
          <p className="section-note">
            <span className="meta-label">Delivery address:</span> {invoiceOrder.delivery_address}
          </p>
          {invoiceOrder.credit_card_last4 ? (
            <p className="section-note">
              <span className="meta-label">Payment:</span> Card ending{" "}
              <span className="mono-value">•••• {invoiceOrder.credit_card_last4}</span>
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
          {invoiceOrder.invoice_id && invoiceOrder.invoice_download_token ? (
            <button
              type="button"
              className="sv-btn-primary"
              onClick={handleDownloadInvoicePdf}
              disabled={downloadingPdf}
            >
              <Download size={15} strokeWidth={1.75} aria-hidden="true" />
              <span>{downloadingPdf ? "Preparing PDF..." : "Download PDF invoice"}</span>
            </button>
          ) : null}
          {isAuthenticated ? (
            <Link to="/orders" className="sv-btn-secondary">
              View orders
            </Link>
          ) : (
            <Link to="/signup" className="sv-btn-secondary">
              Create account
            </Link>
          )}
          <Link to="/home" className="sv-btn-ghost">
            Continue shopping
          </Link>
        </div>
      </section>
    );
  };

  const inCheckoutFlow = step === "profile" || step === "address" || step === "card";

  return (
    <div className="page">
      <Navbar user={user} cartCount={cartCount} />

      <main className="home-content">
        {invoiceOrder ? (
          renderInvoiceConfirmation()
        ) : (
          <>
            {!inCheckoutFlow ? (
              <section className="cart-layout">
                <div className="cart-copy">
                  <h1 className="page-title">Shopping cart</h1>
                  <p className="page-subtitle">
                    Review your selected pairs, adjust quantities, or check out instantly — no account required
                  </p>
                </div>

                <div className="cart-summary-card">
                  <div className="cart-summary-row">
                    <span className="meta-label">Items</span>
                    <span className="mono-value">{cartCount}</span>
                  </div>
                  <div className="cart-summary-row">
                    <span className="meta-label">Shipping</span>
                    <span className="checkout-free-badge mono-value">FREE</span>
                  </div>
                  <div className="cart-summary-row cart-summary-row-total">
                    <span className="meta-label">Estimated total</span>
                    <span className="cart-summary-total mono-value">{formatCurrency(total)}</span>
                  </div>

                  <div className="cart-summary-buttons">
                    {cartItems.length > 0 ? (
                      <button
                        type="button"
                        className="sv-btn-primary"
                        onClick={handleStartCheckout}
                        disabled={profileLoading}
                      >
                        <span>
                          {profileLoading
                            ? "Checking profile..."
                            : isAuthenticated
                              ? "Proceed to checkout"
                              : "Guest checkout"}
                        </span>
                        <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    ) : null}
                    {!isAuthenticated && cartItems.length > 0 ? (
                      <Link
                        to="/login"
                        state={{ redirectTo: "/cart" }}
                        className="sv-btn-secondary"
                      >
                        Sign in instead
                      </Link>
                    ) : (
                      <Link to="/home" className="sv-btn-secondary">
                        Continue shopping
                      </Link>
                    )}
                  </div>
                </div>
              </section>
            ) : (
              <section className="checkout-header-bar">
                <div>
                  <button
                    type="button"
                    className="sv-link-back"
                    onClick={() => {
                      setStep("cart");
                      setError("");
                    }}
                  >
                    <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>Back to cart</span>
                  </button>
                  <h1 className="page-title">Checkout</h1>
                </div>
                {renderCheckoutProgress()}
              </section>
            )}

            {error ? <p className="catalog-error" role="alert">{error}</p> : null}

            {inCheckoutFlow ? (
              <div className="checkout-workspace">
                <div className="checkout-main-col">
                  {step === "profile" ? (
                    <section className="checkout-step-card">
                      <p className="checkout-step-meta">Account details required</p>
                      <h2 className="section-title">Complete billing profile</h2>
                      <p className="section-note">
                        Tax ID and home address are required for signed-in invoice generation.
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
                      <div className="checkout-step-heading">
                        <span className="checkout-step-icon" aria-hidden="true">
                          <MapPin size={16} strokeWidth={1.75} />
                        </span>
                        <div>
                          <p className="checkout-step-meta">Step 1 of 2 · Shipping</p>
                          <h2 className="section-title">Delivery details</h2>
                        </div>
                      </div>

                      {!isAuthenticated ? (
                        <div className="checkout-guest-banner">
                          <span>Checking out as a guest — no account needed.</span>
                          <Link to="/login" state={{ redirectTo: "/cart" }}>
                            Have an account? Sign in
                          </Link>
                        </div>
                      ) : null}

                      <form onSubmit={handleAddressSubmit} className="auth-form">
                        <div className="form-row">
                          <div className="form-group">
                            <label htmlFor="shipping-full-name">Full name</label>
                            <input
                              id="shipping-full-name"
                              required
                              autoComplete="shipping name"
                              value={shipping.fullName}
                              onChange={(e) =>
                                setShipping((prev) => ({ ...prev, fullName: e.target.value }))
                              }
                              placeholder="Alex Runner"
                            />
                          </div>
                          <div className="form-group">
                            <label htmlFor="shipping-email">Email for receipt</label>
                            <input
                              id="shipping-email"
                              type="email"
                              required
                              readOnly={isAuthenticated}
                              autoComplete="email"
                              value={shipping.email}
                              onChange={(e) =>
                                setShipping((prev) => ({ ...prev, email: e.target.value }))
                              }
                              placeholder="alex@example.com"
                            />
                          </div>
                        </div>

                        <div className="form-group">
                          <label htmlFor="shipping-street">Street address &amp; apartment</label>
                          <input
                            id="shipping-street"
                            required
                            autoComplete="shipping street-address"
                            value={shipping.street}
                            onChange={(e) =>
                              setShipping((prev) => ({ ...prev, street: e.target.value }))
                            }
                            placeholder="15 Vault Avenue, Apt 4B"
                          />
                        </div>

                        <div className="checkout-address-grid">
                          <div className="form-group">
                            <label htmlFor="shipping-city">City</label>
                            <input
                              id="shipping-city"
                              autoComplete="shipping address-level2"
                              value={shipping.city}
                              onChange={(e) =>
                                setShipping((prev) => ({ ...prev, city: e.target.value }))
                              }
                              placeholder="Istanbul"
                            />
                          </div>
                          <div className="form-group">
                            <label htmlFor="shipping-postal">Postal code</label>
                            <input
                              id="shipping-postal"
                              autoComplete="shipping postal-code"
                              value={shipping.postalCode}
                              onChange={(e) =>
                                setShipping((prev) => ({ ...prev, postalCode: e.target.value }))
                              }
                              placeholder="34394"
                              className="mono-input"
                            />
                          </div>
                          <div className="form-group">
                            <label htmlFor="shipping-country">Country</label>
                            <input
                              id="shipping-country"
                              autoComplete="shipping country-name"
                              value={shipping.country}
                              onChange={(e) =>
                                setShipping((prev) => ({ ...prev, country: e.target.value }))
                              }
                              placeholder="Turkey"
                            />
                          </div>
                        </div>

                        <div className="form-group">
                          <label htmlFor="shipping-note">Delivery note (optional)</label>
                          <input
                            id="shipping-note"
                            value={shipping.note}
                            onChange={(e) =>
                              setShipping((prev) => ({ ...prev, note: e.target.value }))
                            }
                            placeholder="Gate code, reception drop-off, etc."
                          />
                        </div>

                        <div className="checkout-shipping-method">
                          <Truck size={16} strokeWidth={1.75} aria-hidden="true" />
                          <div>
                            <strong>SoleVault Express Courier</strong>
                            <span>2–4 business days · Tracked doorstep delivery</span>
                          </div>
                          <span className="checkout-free-badge mono-value">FREE</span>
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
                            <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                            <span>Back</span>
                          </button>
                          <button type="submit" className="sv-btn-primary">
                            <span>Continue to payment</span>
                            <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        </div>
                      </form>
                    </section>
                  ) : null}

                  {step === "card" ? (
                    <section className="checkout-step-card">
                      <div className="checkout-step-heading">
                        <span className="checkout-step-icon" aria-hidden="true">
                          <CreditCard size={16} strokeWidth={1.75} />
                        </span>
                        <div>
                          <p className="checkout-step-meta">Step 2 of 2 · Payment</p>
                          <h2 className="section-title">Payment details</h2>
                        </div>
                      </div>

                      <div className="checkout-card-stage">
                        <InteractiveCreditCard
                          cardNumber={cardNumber}
                          cardHolder={cardHolder}
                          cardExpiry={cardExpiry}
                          cardCvv={cardCvv}
                          isFlipped={cardFlipped}
                          activeField={activeCardField}
                          expiryInvalid={!expiryCheck.valid}
                          onToggleFlip={() => setCardFlipped((prev) => !prev)}
                        />
                        <p className="checkout-card-hint">
                          <Lock size={13} strokeWidth={1.75} aria-hidden="true" />
                          <span>
                            Interactive demo card · Expiry date is verified; click card or focus CVV to flip
                          </span>
                        </p>
                      </div>

                      <form onSubmit={handleConfirmOrder} className="auth-form">
                        <div className="form-group">
                          <label htmlFor="card-holder">Cardholder name</label>
                          <input
                            id="card-holder"
                            value={cardHolder}
                            onFocus={() => {
                              setCardFlipped(false);
                              setActiveCardField("holder");
                            }}
                            onBlur={() => setActiveCardField("")}
                            onChange={(event) => setCardHolder(event.target.value)}
                            placeholder="Alex Runner"
                            autoComplete="cc-name"
                          />
                        </div>

                        <div className="form-group">
                          <label htmlFor="card-number">Card number</label>
                          <input
                            id="card-number"
                            value={cardNumber}
                            onFocus={() => {
                              setCardFlipped(false);
                              setActiveCardField("number");
                            }}
                            onBlur={() => setActiveCardField("")}
                            onChange={(event) =>
                              setCardNumber(formatCardNumberInput(event.target.value))
                            }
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
                              onFocus={() => {
                                setCardFlipped(false);
                                setActiveCardField("expiry");
                              }}
                              onBlur={() => setActiveCardField("")}
                              onChange={(event) =>
                                setCardExpiry(formatExpiryInput(event.target.value))
                              }
                              placeholder="12/30"
                              inputMode="numeric"
                              autoComplete="cc-exp"
                              className="mono-input"
                              aria-invalid={!expiryCheck.valid}
                            />
                            {!expiryCheck.valid ? (
                              <span className="checkout-field-error">{expiryCheck.reason}</span>
                            ) : null}
                          </div>
                          <div className="form-group">
                            <label htmlFor="card-cvv">Security code</label>
                            <input
                              id="card-cvv"
                              maxLength={4}
                              value={cardCvv}
                              onFocus={() => {
                                setCardFlipped(true);
                                setActiveCardField("cvv");
                              }}
                              onBlur={() => {
                                setCardFlipped(false);
                                setActiveCardField("");
                              }}
                              onChange={(event) =>
                                setCardCvv(event.target.value.slice(0, 4))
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
                              setCardFlipped(false);
                              setError("");
                            }}
                            disabled={loading}
                          >
                            <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
                            <span>Back</span>
                          </button>
                          <button type="submit" className="sv-btn-primary" disabled={loading}>
                            {loading ? "Processing..." : `Pay ${formatCurrency(total)}`}
                          </button>
                        </div>
                      </form>
                    </section>
                  ) : null}
                </div>

                {renderOrderSummarySidebar()}
              </div>
            ) : !cartReady ? (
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
