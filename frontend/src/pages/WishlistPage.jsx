import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import Navbar from "../components/Navbar";
import SneakerCard from "../components/SneakerCard";
import { useAuth } from "../lib/auth";
import { extractErrorMessage } from "../lib/format";
import { fetchAllPages } from "../lib/http";
import { mapSneakerFromApi } from "../utils/sneakers";
import { removeFromWishlist } from "../utils/wishlist";

function WishlistPage({ cartCount }) {
  const navigate = useNavigate();
  const { user, token } = useAuth();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removingId, setRemovingId] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");

    fetchAllPages("/api/products/wishlist/", { signal: controller.signal })
      .then((list) => setItems(list))
      .catch((err) => {
        if (err?.name !== "AbortError") {
          setError(extractErrorMessage(err, "Could not load your wishlist."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [token]);

  const handleRemove = async (sneaker) => {
    const sneakerId = sneaker.product_id ?? sneaker.id;
    setRemovingId(sneakerId);
    setError("");
    try {
      await removeFromWishlist(sneakerId, token);
      setItems((prev) => prev.filter((item) => item.sneaker.id !== sneakerId));
    } catch (err) {
      setError(extractErrorMessage(err, "Could not remove this item."));
    } finally {
      setRemovingId(null);
    }
  };

  const handleViewDetails = (sneaker) => {
    const productId = sneaker.product_id ?? sneaker.id;
    navigate(`/sneakers/${productId}`);
  };

  return (
    <div className="page">
      <Navbar user={user} cartCount={cartCount} />

      <main className="home-content">
        <header className="page-header-row">
          <div>
            <h1 className="page-title">Saved sneakers</h1>
            <p className="page-subtitle">
              Track pairs you want and receive email alerts when discounts apply
            </p>
          </div>
          <div className="page-header-actions">
            <span className="spec-tag">{items.length} saved</span>
            <Link to="/home" className="sv-btn-secondary">
              Browse catalog
            </Link>
          </div>
        </header>

        {error ? <p className="catalog-error" role="alert">{error}</p> : null}

        {loading ? (
          <p className="catalog-loading">Loading wishlist</p>
        ) : items.length === 0 ? (
          <section className="cart-empty">
            <h2 className="section-title">No saved sneakers</h2>
            <p className="section-note">
              Tap the heart icon on any sneaker in the catalog to save it here.
            </p>
            <Link to="/home" className="sv-btn-primary">
              Browse catalog
            </Link>
          </section>
        ) : (
          <section className="sneaker-grid">
            {items.map((item) => {
              const sneaker = mapSneakerFromApi(item.sneaker);
              return (
                <SneakerCard
                  key={item.id}
                  sneaker={sneaker}
                  actionLabel="Select size"
                  onAddToCart={() => handleViewDetails(sneaker)}
                  onViewDetails={handleViewDetails}
                  isWishlisted
                  onToggleWishlist={() => handleRemove(sneaker)}
                  disabled={removingId === item.sneaker.id}
                />
              );
            })}
          </section>
        )}
      </main>
    </div>
  );
}

export default WishlistPage;
