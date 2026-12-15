import { useEffect, useMemo, useState } from "react";

import Dialog from "./ui/Dialog";
import { extractErrorMessage } from "../lib/format";
import { httpRequest } from "../lib/http";

function formatSizeLabel(size) {
  return `${size.size_system} ${size.size}`;
}

function SizePickerDialog({ sneaker, open, onClose, onConfirm }) {
  const sneakerId = sneaker?.product_id ?? sneaker?.id ?? null;
  const [sizes, setSizes] = useState([]);
  const [selectedSizeId, setSelectedSizeId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || !sneakerId) {
      setSizes([]);
      setSelectedSizeId(null);
      setLoading(false);
      setSubmitting(false);
      setError("");
      return undefined;
    }

    const controller = new AbortController();
    setLoading(true);
    setError("");

    httpRequest(`/api/products/sneakers/${sneakerId}/`, {
      skipAuth: true,
      signal: controller.signal,
    })
      .then((data) => {
        const availableSizes = (data?.sizes || []).filter(
          (size) => Number(size.stock) > 0
        );
        if (!availableSizes.length) {
          setSizes([]);
          setSelectedSizeId(null);
          setError("No sizes are currently in stock for this sneaker.");
          return;
        }
        setSizes(availableSizes);
        setSelectedSizeId(availableSizes[0].id);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setError(extractErrorMessage(err, "Could not load available sizes."));
        setSizes([]);
        setSelectedSizeId(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [open, sneakerId]);

  const selectedSize = useMemo(
    () => sizes.find((size) => size.id === selectedSizeId) || null,
    [sizes, selectedSizeId]
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!selectedSize) {
      setError("Select a size before adding to cart.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await onConfirm?.(selectedSize);
    } catch (err) {
      setError(extractErrorMessage(err, "Could not add this item to the cart."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={Boolean(open && sneaker)}
      onClose={submitting ? undefined : onClose}
      title="Select size"
      subtitle={sneaker ? `${sneaker.brand || ""} ${sneaker.name}`.trim() : ""}
      maxWidth="460px"
    >
      {loading ? <p className="size-picker-loading">Loading sizes</p> : null}

      {!loading && sizes.length ? (
        <form onSubmit={handleSubmit}>
          <div className="size-picker-options">
            {sizes.map((size) => {
              const checked = selectedSizeId === size.id;
              return (
                <label
                  key={size.id}
                  className={`size-picker-option${checked ? " is-selected" : ""}`}
                >
                  <input
                    type="radio"
                    name="size"
                    value={size.id}
                    checked={checked}
                    onChange={() => setSelectedSizeId(size.id)}
                  />
                  <span className="size-picker-label">{formatSizeLabel(size)}</span>
                  <span className="size-picker-stock">{size.stock} left</span>
                </label>
              );
            })}
          </div>

          {error ? <p className="size-picker-error" role="alert">{error}</p> : null}

          <div className="sv-dialog-actions">
            <button
              type="button"
              className="sv-btn-secondary"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="sv-btn-primary"
              disabled={submitting || !selectedSize}
            >
              {submitting ? "Adding..." : "Add to cart"}
            </button>
          </div>
        </form>
      ) : null}

      {!loading && !sizes.length ? (
        <div className="size-picker-empty">
          {error ? <p className="size-picker-error" role="alert">{error}</p> : null}
          <div className="sv-dialog-actions">
            <button type="button" className="sv-btn-secondary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

export default SizePickerDialog;
