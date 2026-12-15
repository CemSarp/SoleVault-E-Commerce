import { useState } from "react";
import { Link } from "react-router-dom";
import { Heart, ShoppingBag, Star } from "lucide-react";

import { formatCurrency } from "../lib/format";

function SneakerCard({
  sneaker,
  onAddToCart,
  onViewDetails,
  isWishlisted = false,
  onToggleWishlist,
  disabled = false,
  actionLabel,
  showAddToCart = true,
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const {
    id,
    name,
    brand = "",
    price,
    description,
    accent,
    image,
    averageRating,
    ratingCount,
    listPrice,
    discountPercentage,
  } = sneaker;

  const detailPath = `/sneakers/${sneaker.product_id ?? id}`;
  const hasStockInfo = typeof sneaker.is_in_stock === "boolean";
  const isOutOfStock = hasStockInfo && sneaker.is_in_stock === false;
  const numericStock = Number(sneaker.total_stock ?? 0);
  const safeRatingCount = Number(ratingCount || 0);
  const ratingValue = Number(averageRating || 0);
  const isButtonDisabled = disabled || (showAddToCart && isOutOfStock && !actionLabel);

  const discount = Number(discountPercentage || 0);
  const basePrice = Number(listPrice ?? price ?? 0);
  const salePrice = Number(price ?? 0);
  const hasDiscount = discount > 0 && basePrice > salePrice;

  const stockLabel = isOutOfStock
    ? "Sold out"
    : numericStock > 0 && numericStock <= 5
      ? `${numericStock} left`
      : "In stock";
  const stockTone = isOutOfStock ? "out" : numericStock > 0 && numericStock <= 5 ? "low" : "in";

  const initials = (brand || name || "SV").slice(0, 2).toUpperCase();
  const hasValidImage = Boolean(image) && !imageFailed;

  const handleLinkClick = (event) => {
    if (typeof onViewDetails === "function") {
      event.preventDefault();
      onViewDetails(sneaker);
    }
  };

  return (
    <article className="sneaker-card">
      <div className="sneaker-media">
        <Link
          to={detailPath}
          onClick={handleLinkClick}
          className="sneaker-media-link"
          aria-label={`View ${brand} ${name}`}
        >
          {hasValidImage ? (
            <img
              className="sneaker-image"
              src={image}
              alt={`${brand} ${name}`}
              loading="lazy"
              onError={() => setImageFailed(true)}
            />
          ) : (
            <div className="sneaker-fallback" aria-hidden="true">
              <span>{initials}</span>
            </div>
          )}
        </Link>

        {hasStockInfo ? (
          <span className={`sneaker-stock-tag ${stockTone}`}>
            <span className="status-dot" aria-hidden="true" />
            {stockLabel}
          </span>
        ) : null}

        {typeof onToggleWishlist === "function" ? (
          <button
            type="button"
            className={`wishlist-heart-btn card-heart-btn${isWishlisted ? " is-active" : ""}`}
            onClick={() => onToggleWishlist(sneaker)}
            aria-label={isWishlisted ? "Remove from wishlist" : "Add to wishlist"}
            aria-pressed={isWishlisted}
          >
            <Heart
              size={16}
              strokeWidth={1.5}
              fill={isWishlisted ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </button>
        ) : null}
      </div>

      <div className="sneaker-info">
        <div className="sneaker-meta-row">
          <span className="sneaker-brand">{brand || "SoleVault"}</span>
          {accent ? <span className="sneaker-category-tag">{accent}</span> : null}
        </div>

        <h3 className="sneaker-name">
          <Link to={detailPath} onClick={handleLinkClick} className="sneaker-name-link">
            {name}
          </Link>
        </h3>

        <div className="sneaker-rating-row">
          <Star
            size={14}
            strokeWidth={1.5}
            fill={safeRatingCount > 0 ? "currentColor" : "none"}
            className={safeRatingCount > 0 ? "star-filled" : "star-muted"}
            aria-hidden="true"
          />
          <span className="sneaker-rating-value">
            {safeRatingCount > 0 ? ratingValue.toFixed(1) : "No ratings"}
          </span>
          {safeRatingCount > 0 ? (
            <span className="sneaker-rating-count">({safeRatingCount})</span>
          ) : null}
        </div>

        <p className="sneaker-description">{description}</p>

        <div className="sneaker-footer">
          <div className="sneaker-price-stack">
            <span className="sneaker-price">
              {price !== null && price !== undefined ? formatCurrency(price) : "Unpriced"}
            </span>
            {hasDiscount ? (
              <span className="sneaker-discount-line">
                <s>{formatCurrency(basePrice)}</s>
                <span className="sneaker-discount-badge">-{discount.toFixed(0)}%</span>
              </span>
            ) : null}
          </div>

          {showAddToCart && typeof onAddToCart === "function" ? (
            <button
              className="sneaker-btn"
              disabled={isButtonDisabled}
              onClick={() => onAddToCart(sneaker)}
              type="button"
            >
              {!isOutOfStock && !actionLabel ? (
                <ShoppingBag size={15} strokeWidth={1.5} aria-hidden="true" />
              ) : null}
              <span>{actionLabel ?? (isOutOfStock ? "Sold out" : "Add to cart")}</span>
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export default SneakerCard;
