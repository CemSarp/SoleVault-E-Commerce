import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";

import { formatCurrency } from "../lib/format";

function ShoeSlider({ sneakers, title = "Featured archive" }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [failedImages, setFailedImages] = useState(() => new Set());

  const safeIndex = sneakers.length ? activeIndex % sneakers.length : 0;

  useEffect(() => {
    if (!sneakers.length || paused) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % sneakers.length);
    }, 5000);

    return () => window.clearInterval(intervalId);
  }, [sneakers.length, paused]);

  if (!sneakers.length) {
    return null;
  }

  const activeShoe = sneakers[safeIndex];
  const brandName = activeShoe.brand || "SoleVault";
  const imageFailed = failedImages.has(activeShoe.id);
  const hasImage = Boolean(activeShoe.image) && !imageFailed;

  const goToPrevious = () => {
    setActiveIndex((current) => (current - 1 + sneakers.length) % sneakers.length);
  };

  const goToNext = () => {
    setActiveIndex((current) => (current + 1) % sneakers.length);
  };

  return (
    <section
      className="shoe-slider"
      aria-label={title}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="shoe-slider-top">
        <div className="shoe-slider-heading">
          <span className="shoe-slider-kicker">{title}</span>
          <span className="shoe-slider-counter">
            {String(safeIndex + 1).padStart(2, "0")} / {String(sneakers.length).padStart(2, "0")}
          </span>
        </div>

        <div className="shoe-slider-controls">
          <button
            type="button"
            className="shoe-slider-arrow"
            onClick={goToPrevious}
            aria-label="Previous sneaker"
          >
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="shoe-slider-arrow"
            onClick={goToNext}
            aria-label="Next sneaker"
          >
            <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      <Link
        to={`/sneakers/${activeShoe.product_id ?? activeShoe.id}`}
        className="shoe-slider-stage"
        aria-label={`Inspect ${brandName} ${activeShoe.name}`}
      >
        {hasImage ? (
          <img
            className="shoe-slider-image"
            src={activeShoe.image}
            alt={`${brandName} ${activeShoe.name}`}
            fetchPriority="high"
            onError={() =>
              setFailedImages((prev) => new Set(prev).add(activeShoe.id))
            }
          />
        ) : (
          <div className="shoe-slider-fallback" aria-hidden="true">
            <span>{brandName.slice(0, 2).toUpperCase()}</span>
          </div>
        )}

        {activeShoe.accent ? (
          <span className="shoe-slider-badge">{activeShoe.accent}</span>
        ) : null}
      </Link>

      <div className="shoe-slider-meta">
        <div className="shoe-slider-meta-text">
          <p className="shoe-slider-brand">{brandName}</p>
          <Link
            to={`/sneakers/${activeShoe.product_id ?? activeShoe.id}`}
            className="shoe-slider-title"
          >
            {activeShoe.name}
          </Link>
        </div>
        <p className="shoe-slider-price">{formatCurrency(activeShoe.price)}</p>
      </div>

      <div className="shoe-slider-dots" role="tablist" aria-label="Featured sneakers">
        {sneakers.map((sneaker, index) => (
          <button
            key={sneaker.id}
            type="button"
            role="tab"
            aria-selected={index === safeIndex}
            className={`shoe-slider-dot${index === safeIndex ? " is-active" : ""}`}
            onClick={() => setActiveIndex(index)}
            aria-label={`Show ${sneaker.name}`}
          />
        ))}
      </div>
    </section>
  );
}

export default ShoeSlider;
