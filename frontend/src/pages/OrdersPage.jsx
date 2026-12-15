import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RotateCcw, XCircle } from "lucide-react";

import Navbar from "../components/Navbar";
import { ConfirmDialog } from "../components/ui/Dialog";
import { useAuth } from "../lib/auth";
import { extractErrorMessage, formatCurrency, formatDateTime } from "../lib/format";
import { fetchAllPages, httpRequest } from "../lib/http";

const STATUS_LABEL = {
  pending: "Pending",
  processing: "Processing",
  in_transit: "In transit",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  failed: "Failed",
};

const RETURN_STATUS_META = {
  requested: { label: "Return requested", tone: "requested" },
  received: { label: "Return received", tone: "received" },
  approved: { label: "Returned", tone: "approved" },
};

function buildReturnStatusByItem(order) {
  const priority = { requested: 1, received: 2, approved: 3 };
  const result = {};
  (order.return_requests || []).forEach((returnRequest) => {
    const status = returnRequest.status;
    if (!RETURN_STATUS_META[status]) return;
    (returnRequest.items || []).forEach((returnItem) => {
      const itemId = returnItem.order_item_id;
      if (!itemId) return;
      const previous = result[itemId];
      if (!previous || priority[status] > priority[previous.status]) {
        result[itemId] = {
          status,
          quantity: Number(returnItem.quantity || 0),
        };
      }
    });
  });
  return result;
}

function OrdersPage({ cartCount }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [returnQuantities, setReturnQuantities] = useState({});
  const [pendingConfirm, setPendingConfirm] = useState(null);

  const loadOrders = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const list = await fetchAllPages("/api/orders/", { signal });
      setOrders(list);
    } catch (err) {
      if (err?.name !== "AbortError") {
        setError(extractErrorMessage(err, "Could not load your orders."));
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadOrders(controller.signal);
    return () => controller.abort();
  }, [loadOrders]);

  const executeConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setActionBusy(true);
    setActionError("");
    try {
      if (pendingConfirm.type === "cancel") {
        await httpRequest(`/api/orders/${pendingConfirm.orderId}/cancel/`, {
          method: "POST",
        });
      } else if (pendingConfirm.type === "return") {
        await httpRequest(`/api/orders/${pendingConfirm.orderId}/returns/`, {
          method: "POST",
          body: {
            order_item_id: pendingConfirm.itemId,
            quantity: pendingConfirm.quantity,
          },
        });
      }
      setPendingConfirm(null);
      await loadOrders();
    } catch (err) {
      setActionError(extractErrorMessage(err, "Could not complete that action."));
      setPendingConfirm(null);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="page">
      <Navbar user={user} cartCount={cartCount} />

      <main className="home-content">
        <header className="page-header-row">
          <div>
            <h1 className="page-title">Orders</h1>
            <p className="page-subtitle">
              Track shipments, cancel processing orders, or request returns within 30 days
            </p>
          </div>
          <div className="page-header-actions">
            <span className="spec-tag">{orders.length} order{orders.length === 1 ? "" : "s"}</span>
            <Link to="/home" className="sv-btn-secondary">
              Browse catalog
            </Link>
          </div>
        </header>

        {actionError ? <p className="catalog-error" role="alert">{actionError}</p> : null}

        {loading ? (
          <p className="catalog-loading">Loading orders</p>
        ) : error ? (
          <p className="catalog-error" role="alert">{error}</p>
        ) : orders.length === 0 ? (
          <section className="cart-empty">
            <h2 className="section-title">No orders placed yet</h2>
            <p className="section-note">
              Completed purchases and their invoice numbers will appear here.
            </p>
            <Link to="/home" className="sv-btn-primary">
              Browse catalog
            </Link>
          </section>
        ) : (
          <section className="orders-list">
            {orders.map((order) => {
              const isCancellable = ["pending", "processing"].includes(order.status);
              const returnStatusByItem = buildReturnStatusByItem(order);
              const statusLabel = STATUS_LABEL[order.status] || order.status;

              return (
                <article key={order.id} className="order-card">
                  <header className="order-card-header">
                    <div>
                      <p className="order-id-line">
                        <span className="mono-value">Order #{order.id}</span>
                        {order.invoice_number ? (
                          <span className="spec-tag">{order.invoice_number}</span>
                        ) : null}
                      </p>
                      <p className="order-total-line">
                        <strong className="mono-value">{formatCurrency(order.total_price)}</strong>
                        <span className="order-date-sep">·</span>
                        <span>{formatDateTime(order.created_at)}</span>
                      </p>
                    </div>
                    <span className={`order-status-badge status-${order.status}`}>
                      <span className="status-dot" aria-hidden="true" />
                      {statusLabel}
                    </span>
                  </header>

                  <div className="order-items-stack">
                    {(order.items || []).map((item) => {
                      const name =
                        item.sneaker_detail?.name ||
                        item.sneaker_detail?.brand_name ||
                        `Sneaker #${item.sneaker}`;
                      const brand = item.sneaker_detail?.brand_name;
                      const image = item.sneaker_detail?.primary_image;
                      const returnableQuantity = Number(item.returnable_quantity || 0);
                      const canReturnItem = order.status === "delivered" && returnableQuantity > 0;
                      const returnStatus = returnStatusByItem[item.id];
                      const returnMeta = RETURN_STATUS_META[returnStatus?.status];
                      const requestedQty = Math.min(
                        Math.max(Number(returnQuantities[item.id] || 1), 1),
                        Math.max(1, returnableQuantity)
                      );

                      return (
                        <div key={item.id} className="order-item-row">
                          <div className="order-item-thumb">
                            {image ? (
                              <img src={image} alt={name} loading="lazy" />
                            ) : (
                              <span>{(brand || name).slice(0, 2).toUpperCase()}</span>
                            )}
                          </div>

                          <div className="order-item-info">
                            {brand ? <span className="order-item-brand">{brand}</span> : null}
                            <Link to={`/sneakers/${item.sneaker}`} className="order-item-name">
                              {name}
                            </Link>
                            <p className="order-item-meta">
                              <span>Qty {item.quantity}</span>
                              {item.size_system && item.size_value ? (
                                <span className="mono-value">
                                  · {item.size_system} {item.size_value}
                                </span>
                              ) : null}
                              <span className="mono-value">
                                · {formatCurrency(item.unit_price)} each
                              </span>
                            </p>
                            {returnMeta ? (
                              <span className={`order-return-tag tone-${returnMeta.tone}`}>
                                {returnMeta.label}
                                {returnStatus?.quantity ? ` (${returnStatus.quantity})` : ""}
                              </span>
                            ) : null}
                          </div>

                          <div className="order-item-right">
                            <span className="order-item-subtotal mono-value">
                              {formatCurrency(item.subtotal ?? item.unit_price * item.quantity)}
                            </span>

                            {canReturnItem ? (
                              <div className="order-return-controls">
                                <label className="visually-hidden" htmlFor={`return-qty-${item.id}`}>
                                  Return quantity for {name}
                                </label>
                                <input
                                  id={`return-qty-${item.id}`}
                                  type="number"
                                  min="1"
                                  max={returnableQuantity}
                                  value={returnQuantities[item.id] ?? 1}
                                  onChange={(event) =>
                                    setReturnQuantities((prev) => ({
                                      ...prev,
                                      [item.id]: event.target.value,
                                    }))
                                  }
                                  className="order-return-qty-input"
                                />
                                <button
                                  type="button"
                                  className="sv-btn-secondary"
                                  onClick={() =>
                                    setPendingConfirm({
                                      type: "return",
                                      orderId: order.id,
                                      itemId: item.id,
                                      quantity: requestedQty,
                                      title: "Request return",
                                      message: `Submit a return request for ${requestedQty} × ${name}?`,
                                      confirmLabel: "Submit return",
                                    })
                                  }
                                >
                                  <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />
                                  <span>Return</span>
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <footer className="order-card-footer">
                    <div className="order-meta-details">
                      <p>
                        <span className="meta-label">Delivery:</span>{" "}
                        {order.delivery_address || "—"}
                      </p>
                      {order.credit_card_last4 ? (
                        <p>
                          <span className="meta-label">Payment:</span> Card ending{" "}
                          <span className="mono-value">{order.credit_card_last4}</span>
                        </p>
                      ) : null}
                    </div>

                    {isCancellable ? (
                      <button
                        type="button"
                        className="sv-btn-danger-ghost"
                        onClick={() =>
                          setPendingConfirm({
                            type: "cancel",
                            orderId: order.id,
                            title: `Cancel order #${order.id}`,
                            message:
                              "Cancelling restores reserved size inventory immediately and cannot be undone.",
                            confirmLabel: "Cancel order",
                            destructive: true,
                          })
                        }
                      >
                        <XCircle size={15} strokeWidth={1.5} aria-hidden="true" />
                        <span>Cancel order</span>
                      </button>
                    ) : null}
                  </footer>
                </article>
              );
            })}
          </section>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ""}
        message={pendingConfirm?.message || ""}
        confirmLabel={pendingConfirm?.confirmLabel || "Confirm"}
        destructive={Boolean(pendingConfirm?.destructive)}
        busy={actionBusy}
        onConfirm={executeConfirmedAction}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}

export default OrdersPage;
