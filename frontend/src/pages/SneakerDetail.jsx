import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  Heart,
  Minus,
  Plus,
  ShoppingBag,
  Star,
} from "lucide-react";

import Navbar from "../components/Navbar";
import ReviewSubmissionForm from "../components/ReviewSubmissionForm";
import SneakerCard from "../components/SneakerCard";
import { useAuth } from "../lib/auth";
import {
  extractErrorMessage,
  formatCurrency,
  formatDateTime,
  normalizeList,
} from "../lib/format";
import { fetchAllPages, httpRequest } from "../lib/http";
import { mapSneakerFromApi } from "../utils/sneakers";

function StarRow({ rating }) {
  const filled = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return (
    <span className="star-row" aria-label={`${filled} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={14}
          strokeWidth={1.5}
          fill={n <= filled ? "currentColor" : "none"}
          className={n <= filled ? "star-filled" : "star-muted"}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

function SneakerDetail({ onAddToCart, cartCount = 0 }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, token, isAuthenticated, isCustomer } = useAuth();

  const canWriteReview = isAuthenticated && isCustomer;
  const canShop = !isAuthenticated || isCustomer;

  const [sneaker, setSneaker] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reviewsError, setReviewsError] = useState("");
  const [reviewsOpen, setReviewsOpen] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  const [selectedSystem, setSelectedSystem] = useState("");
  const [selectedSizeId, setSelectedSizeId] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [addingToCart, setAddingToCart] = useState(false);
  const [cartMessage, setCartMessage] = useState("");
  const [cartError, setCartError] = useState("");

  const [isWishlisted, setIsWishlisted] = useState(false);
  const [wishlistLoading, setWishlistLoading] = useState(false);
  const [relatedSneakers, setRelatedSneakers] = useState([]);

  const refreshReviews = useCallback(async () => {
    try {
      const [sneakerPayload, reviewsList] = await Promise.all([
        httpRequest(`/api/products/sneakers/${id}/`),
        fetchAllPages(`/api/products/sneakers/${id}/reviews/`, { skipAuth: true }),
      ]);
      setSneaker(sneakerPayload);
      setReviews(reviewsList);
      setReviewsError("");
    } catch (err) {
      setReviewsError(extractErrorMessage(err, "Could not refresh reviews."));
    }
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();

    // Reset all per-sneaker state cleanly when navigating between detail routes
    setLoading(true);
    setError("");
    setReviewsError("");
    setCartMessage("");
    setCartError("");
    setQuantity(1);
    setSelectedSizeId(null);
    setSelectedSystem("");
    setDetailsOpen(false);
    setRelatedSneakers([]);
    setIsWishlisted(false);
    setImageFailed(false);

    const loadData = async () => {
      try {
        const [sneakerPayload, reviewsList] = await Promise.all([
          httpRequest(`/api/products/sneakers/${id}/`, { signal: controller.signal }),
          fetchAllPages(`/api/products/sneakers/${id}/reviews/`, {
            skipAuth: true,
            signal: controller.signal,
          }),
        ]);

        setSneaker(sneakerPayload);
        setReviews(reviewsList);

        const sizes = sneakerPayload.sizes || [];
        const firstAvailable = sizes.find((s) => Number(s.stock) > 0);
        if (firstAvailable) {
          setSelectedSizeId(firstAvailable.id);
          setSelectedSystem(firstAvailable.size_system);
        } else if (sizes.length) {
          setSelectedSystem(sizes[0].size_system);
        }

        if (sneakerPayload.brand?.id) {
          httpRequest(`/api/products/sneakers/?brand=${sneakerPayload.brand.id}`, {
            skipAuth: true,
            signal: controller.signal,
          })
            .then((relatedPayload) => {
              const list = normalizeList(relatedPayload)
                .filter((item) => item.id !== sneakerPayload.id)
                .slice(0, 4);
              setRelatedSneakers(list);
            })
            .catch(() => {});
        }

        if (isCustomer && token) {
          fetchAllPages("/api/products/wishlist/", { signal: controller.signal })
            .then((wishlist) => {
              setIsWishlisted(
                wishlist.some((item) => item.sneaker?.id === sneakerPayload.id)
              );
            })
            .catch(() => {});
        }
      } catch (err) {
        if (err?.name === "AbortError") return;
        setError(extractErrorMessage(err, "Could not load sneaker details."));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    loadData();
    return () => controller.abort();
  }, [id, isCustomer, token]);

  const sizes = sneaker?.sizes || [];
  const selectedSize = sizes.find((s) => s.id === selectedSizeId) || null;
  const maxStock = Number(selectedSize?.stock ?? 0);

  useEffect(() => {
    if (maxStock > 0 && quantity > maxStock) {
      setQuantity(maxStock);
    }
  }, [maxStock, quantity]);

  const handleToggleWishlist = async () => {
    if (!sneaker || wishlistLoading || !isCustomer) return;
    setWishlistLoading(true);
    setCartError("");
    try {
      if (isWishlisted) {
        await httpRequest(`/api/products/wishlist/${sneaker.id}/`, { method: "DELETE" });
        setIsWishlisted(false);
      } else {
        await httpRequest("/api/products/wishlist/", {
          method: "POST",
          body: { sneaker_id: sneaker.id },
        });
        setIsWishlisted(true);
      }
    } catch (err) {
      setCartError(extractErrorMessage(err, "Could not update wishlist."));
    } finally {
      setWishlistLoading(false);
    }
  };

  const handleAddToCart = async () => {
    if (!sneaker || !selectedSize || Number(selectedSize.stock) <= 0) {
      setCartError("Select an available size first.");
      return;
    }

    setAddingToCart(true);
    setCartError("");
    setCartMessage("");

    try {
      const sneakerForCart = {
        product_id: sneaker.id,
        id: sneaker.id,
        slug: `sneaker-${sneaker.id}`,
        name: sneaker.name,
        brand: sneaker.brand?.name || "SoleVault",
        description: sneaker.description || sneaker.colorway || "",
        accent: sneaker.category?.name || "",
        image:
          sneaker.images?.find((img) => img.is_primary)?.image_url ||
          sneaker.images?.[0]?.image_url ||
          "",
        price: Number(sneaker.discounted_price ?? sneaker.price ?? 0),
      };

      await onAddToCart?.(sneakerForCart, selectedSize, quantity);
      setCartMessage(
        `Added ${quantity} × ${sneaker.name} (${selectedSize.size_system} ${selectedSize.size}) to cart`
      );
    } catch (err) {
      setCartError(extractErrorMessage(err, "Could not add to cart."));
    } finally {
      setAddingToCart(false);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <Navbar user={user} cartCount={cartCount} />
        <main className="review-page-shell">
          <p className="catalog-loading">Loading sneaker details</p>
        </main>
      </div>
    );
  }

  if (error || !sneaker) {
    return (
      <div className="page">
        <Navbar user={user} cartCount={cartCount} />
        <main className="review-page-shell">
          <p className="review-error" role="alert">{error || "Sneaker not found."}</p>
          <Link to="/home" className="sv-btn-secondary">
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Back to catalog</span>
          </Link>
        </main>
      </div>
    );
  }

  const primaryImage =
    sneaker.images?.find((image) => image.is_primary)?.image_url ||
    sneaker.images?.[0]?.image_url ||
    "";
  const hasImage = Boolean(primaryImage) && !imageFailed;
  const basePrice = Number(sneaker.price ?? 0);
  const salePrice = Number(sneaker.discounted_price ?? sneaker.price ?? 0);
  const discount = Number(sneaker.discount_percentage || 0);
  const hasDiscount = discount > 0 && sneaker.price !== null && basePrice > salePrice;

  const ratingCount = Number(sneaker.rating_count ?? reviews.length ?? 0);
  const averageRating = Number(sneaker.average_rating ?? 0);

  const sizeSystems = [...new Set(sizes.map((s) => s.size_system))];
  const activeSystem = selectedSystem || sizeSystems[0] || "EU";
  const sizesForSystem = sizes.filter((s) => s.size_system === activeSystem);
  const canAddSelected = Boolean(selectedSize && Number(selectedSize.stock) > 0 && sneaker.price !== null);

  return (
    <div className="page">
      <Navbar user={user} cartCount={cartCount} />
      <main className="review-page-shell">
        <div className="detail-breadcrumb">
          <Link to="/home" className="sv-link-back">
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Back to catalog</span>
          </Link>
        </div>

        <section className="detail-product-panel">
          <div className="detail-image-wrapper">
            {hasImage ? (
              <img
                src={primaryImage}
                alt={`${sneaker.brand?.name || ""} ${sneaker.name}`.trim()}
                className="detail-product-image"
                onError={() => setImageFailed(true)}
              />
            ) : (
              <div className="detail-image-fallback" aria-hidden="true">
                <span>{(sneaker.brand?.name || "SV").slice(0, 2).toUpperCase()}</span>
              </div>
            )}
            {isCustomer ? (
              <button
                type="button"
                className={`wishlist-heart-btn detail-heart-btn${isWishlisted ? " is-active" : ""}`}
                onClick={handleToggleWishlist}
                disabled={wishlistLoading}
                aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
                aria-pressed={isWishlisted}
              >
                <Heart
                  size={18}
                  strokeWidth={1.5}
                  fill={isWishlisted ? "currentColor" : "none"}
                  aria-hidden="true"
                />
              </button>
            ) : null}
          </div>

          <div className="detail-info">
            <div className="detail-meta-bar">
              <span className="review-product-brand">
                {sneaker.brand?.name || "SoleVault"}
              </span>
              {sneaker.sku ? <span className="spec-tag">{sneaker.sku}</span> : null}
            </div>

            <h1 className="detail-title">{sneaker.name}</h1>

            {ratingCount > 0 ? (
              <div className="detail-rating">
                <StarRow rating={averageRating} />
                <span className="detail-rating-text">
                  {averageRating.toFixed(1)} · {ratingCount} rating{ratingCount === 1 ? "" : "s"}
                </span>
              </div>
            ) : null}

            <div className="detail-price-row">
              {sneaker.price === null ? (
                <span className="detail-price-current">Pricing pending</span>
              ) : hasDiscount ? (
                <>
                  <span className="detail-price-current">
                    {formatCurrency(sneaker.discounted_price)}
                  </span>
                  <span className="detail-price-original">
                    {formatCurrency(sneaker.price)}
                  </span>
                  <span className="sneaker-discount-badge">-{discount.toFixed(0)}%</span>
                </>
              ) : (
                <span className="detail-price-current">{formatCurrency(sneaker.price)}</span>
              )}
            </div>

            <p className="review-product-description">
              {sneaker.description || sneaker.colorway}
            </p>

            {canShop && sizes.length > 0 ? (
              <div className="detail-buy-section">
                {sizeSystems.length > 1 ? (
                  <div className="detail-system-tabs" role="tablist" aria-label="Size system">
                    {sizeSystems.map((sys) => (
                      <button
                        key={sys}
                        type="button"
                        role="tab"
                        aria-selected={activeSystem === sys}
                        className={`detail-system-tab${activeSystem === sys ? " is-active" : ""}`}
                        onClick={() => {
                          setSelectedSystem(sys);
                          const firstAvailable = sizes.find(
                            (s) => s.size_system === sys && Number(s.stock) > 0
                          );
                          setSelectedSizeId(firstAvailable ? firstAvailable.id : null);
                          setQuantity(1);
                        }}
                      >
                        {sys}
                      </button>
                    ))}
                  </div>
                ) : null}

                <p className="detail-section-label">Size ({activeSystem})</p>
                <div className="detail-size-grid">
                  {sizesForSystem.map((s) => {
                    const outOfStock = Number(s.stock) <= 0;
                    const active = selectedSizeId === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={`detail-size-btn${active ? " is-active" : ""}${outOfStock ? " is-out" : ""}`}
                        disabled={outOfStock}
                        onClick={() => {
                          setSelectedSizeId(s.id);
                          setQuantity(1);
                        }}
                      >
                        {s.size}
                      </button>
                    );
                  })}
                </div>

                <div className="detail-qty-row">
                  <div>
                    <p className="detail-section-label">Quantity</p>
                    <div className="detail-qty-controls">
                      <button
                        type="button"
                        className="cart-qty-btn"
                        onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                        disabled={quantity <= 1}
                        aria-label="Decrease quantity"
                      >
                        <Minus size={14} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                      <span className="cart-qty-value">{quantity}</span>
                      <button
                        type="button"
                        className="cart-qty-btn"
                        onClick={() =>
                          setQuantity((q) => (maxStock > 0 ? Math.min(maxStock, q + 1) : q))
                        }
                        disabled={!maxStock || quantity >= maxStock}
                        aria-label="Increase quantity"
                      >
                        <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {selectedSize ? (
                    <span className="detail-stock-left">
                      {maxStock > 0 ? `${maxStock} available` : "Out of stock"}
                    </span>
                  ) : (
                    <span className="detail-stock-left">Out of stock</span>
                  )}
                </div>

                <button
                  type="button"
                  className="sv-btn-primary detail-add-cart-btn"
                  onClick={handleAddToCart}
                  disabled={addingToCart || !canAddSelected}
                >
                  <ShoppingBag size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    {addingToCart
                      ? "Adding..."
                      : sneaker.price === null
                        ? "Not yet priced"
                        : !canAddSelected
                          ? "Sold out"
                          : "Add to cart"}
                  </span>
                </button>

                {cartMessage ? <p className="detail-success" role="status">{cartMessage}</p> : null}
                {cartError ? <p className="review-error" role="alert">{cartError}</p> : null}
              </div>
            ) : null}

            <div className="detail-disclosure">
              <button
                type="button"
                className="detail-disclosure-toggle"
                onClick={() => setDetailsOpen((prev) => !prev)}
                aria-expanded={detailsOpen}
                aria-controls="sneaker-product-details"
              >
                <span>Product specifications</span>
                <ChevronDown
                  size={16}
                  strokeWidth={1.5}
                  className={`review-chevron${detailsOpen ? " is-open" : ""}`}
                  aria-hidden="true"
                />
              </button>

              {detailsOpen ? (
                <dl className="detail-product-meta-grid" id="sneaker-product-details">
                  <div>
                    <dt>Model</dt>
                    <dd>{sneaker.model_number || "—"}</dd>
                  </div>
                  <div>
                    <dt>Category</dt>
                    <dd>{sneaker.category?.name || "—"}</dd>
                  </div>
                  <div>
                    <dt>SKU</dt>
                    <dd>{sneaker.sku || "—"}</dd>
                  </div>
                  <div>
                    <dt>Serial</dt>
                    <dd>{sneaker.serial_number || "—"}</dd>
                  </div>
                  <div>
                    <dt>Colorway</dt>
                    <dd>{sneaker.colorway || "—"}</dd>
                  </div>
                  <div>
                    <dt>Warranty</dt>
                    <dd>{sneaker.warranty_status || "—"}</dd>
                  </div>
                </dl>
              ) : null}
            </div>
          </div>
        </section>

        {relatedSneakers.length > 0 ? (
          <section className="detail-related-section">
            <h2 className="section-title">More from {sneaker.brand?.name}</h2>
            <div className="sneaker-grid">
              {relatedSneakers.map((item) => (
                <SneakerCard
                  key={item.id}
                  sneaker={mapSneakerFromApi(item)}
                  actionLabel="View sneaker"
                  onAddToCart={() => navigate(`/sneakers/${item.id}`)}
                  onViewDetails={() => navigate(`/sneakers/${item.id}`)}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="review-list-section">
          <button
            type="button"
            className="review-list-toggle"
            onClick={() => setReviewsOpen((prev) => !prev)}
            aria-expanded={reviewsOpen}
          >
            <span className="review-list-heading">
              Customer reviews
              <span className="review-count-meta">{reviews.length}</span>
            </span>
            <ChevronDown
              size={16}
              strokeWidth={1.5}
              className={`review-chevron${reviewsOpen ? " is-open" : ""}`}
              aria-hidden="true"
            />
          </button>

          {reviewsOpen ? (
            <>
              {reviewsError ? <p className="review-error" role="alert">{reviewsError}</p> : null}
              {reviews.length === 0 ? (
                <p className="manager-empty">No approved reviews yet.</p>
              ) : (
                <div className="review-list review-list-scroll">
                  {reviews.map((review) => {
                    const author =
                      (review.customer_name && review.customer_name.trim()) ||
                      `Customer #${review.customer}`;
                    return (
                      <article key={review.id} className="review-item">
                        <div className="review-item-header">
                          <span className="review-author">{author}</span>
                          <StarRow rating={review.rating} />
                        </div>
                        <p className="review-body">{review.comment}</p>
                        <p className="review-date">{formatDateTime(review.created_at)}</p>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          ) : null}
        </section>

        {canWriteReview ? (
          <section className="review-submit-section">
            <h2 className="section-title">Write a review</h2>
            <ReviewSubmissionForm
              sneakerId={id}
              accessToken={token}
              onSubmitted={refreshReviews}
            />
          </section>
        ) : null}
      </main>
    </div>
  );
}

export default SneakerDetail;
