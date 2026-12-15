import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDown, Search, SlidersHorizontal, X } from "lucide-react";

import Navbar from "../components/Navbar";
import ShoeSlider from "../components/ShoeSlider";
import SizePickerDialog from "../components/SizePickerDialog";
import SneakerCard from "../components/SneakerCard";
import { useAuth } from "../lib/auth";
import { extractErrorMessage, normalizeList, normalizePage } from "../lib/format";
import { httpRequest } from "../lib/http";
import { mapSneakerFromApi } from "../utils/sneakers";
import { addToWishlist, fetchWishlistIds, removeFromWishlist } from "../utils/wishlist";

const DEFAULT_ORDERING = "-popularity_score";
const DEFAULT_PAGE_SIZE = 20;

function parsePage(value) {
  const parsed = Number.parseInt(value ?? "1", 10);
  return Number.isNaN(parsed) || parsed < 1 ? 1 : parsed;
}

function getFiltersFromParams(params) {
  return {
    search: params.get("search") ?? "",
    ordering: params.get("ordering") ?? DEFAULT_ORDERING,
    minPrice: params.get("min_price") ?? "",
    maxPrice: params.get("max_price") ?? "",
    brands: params.getAll("brand"),
    categories: params.getAll("category"),
    sizes: params.getAll("size"),
  };
}

function serializeFilters(filters) {
  return JSON.stringify({
    search: filters.search.trim(),
    ordering: filters.ordering || DEFAULT_ORDERING,
    minPrice: filters.minPrice.trim(),
    maxPrice: filters.maxPrice.trim(),
    brands: [...new Set(filters.brands)].sort(),
    categories: [...new Set(filters.categories)].sort(),
    sizes: [...new Set(filters.sizes)].sort(),
  });
}

function buildParamsFromFilters(filters) {
  const params = new URLSearchParams();
  const search = filters.search.trim();
  const minPrice = filters.minPrice.trim();
  const maxPrice = filters.maxPrice.trim();

  if (search) params.set("search", search);
  if (filters.ordering && filters.ordering !== DEFAULT_ORDERING) {
    params.set("ordering", filters.ordering);
  }
  if (minPrice) params.set("min_price", minPrice);
  if (maxPrice) params.set("max_price", maxPrice);

  [...new Set(filters.brands)].forEach((brand) => params.append("brand", brand));
  [...new Set(filters.categories)].forEach((category) => params.append("category", category));
  [...new Set(filters.sizes)].forEach((size) => params.append("size", size));

  return params;
}

function HomePage({ onAddToCart, cartCount }) {
  const { user, token, isAuthenticated, isCustomer } = useAuth();
  const canShop = !isAuthenticated || isCustomer;

  const [brands, setBrands] = useState([]);
  const [categories, setCategories] = useState([]);
  const [sizeOptions, setSizeOptions] = useState([]);
  const [featuredSneakers, setFeaturedSneakers] = useState([]);
  const [products, setProducts] = useState([]);
  const [productCount, setProductCount] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [hasPrevPage, setHasPrevPage] = useState(false);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [productsError, setProductsError] = useState("");
  const [cartError, setCartError] = useState("");
  const [addingSneakerId, setAddingSneakerId] = useState(null);
  const [sizePickerSneaker, setSizePickerSneaker] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [wishlistedIds, setWishlistedIds] = useState(() => new Set());

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const appliedFilters = useMemo(
    () => getFiltersFromParams(searchParams),
    [searchParams]
  );

  const [draftFilters, setDraftFilters] = useState(() => appliedFilters);
  const currentPage = parsePage(searchParams.get("page"));
  const totalPages = Math.max(1, Math.ceil(productCount / DEFAULT_PAGE_SIZE));

  const hasPendingFilterChanges = useMemo(
    () => serializeFilters(draftFilters) !== serializeFilters(appliedFilters),
    [draftFilters, appliedFilters]
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (appliedFilters.minPrice) count += 1;
    if (appliedFilters.maxPrice) count += 1;
    if (appliedFilters.ordering !== DEFAULT_ORDERING) count += 1;
    count += appliedFilters.brands.length;
    count += appliedFilters.categories.length;
    count += appliedFilters.sizes.length;
    return count;
  }, [appliedFilters]);

  useEffect(() => {
    setDraftFilters(appliedFilters);
  }, [appliedFilters]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      httpRequest("/api/products/brands/", { skipAuth: true, signal: controller.signal }),
      httpRequest("/api/products/categories/", { skipAuth: true, signal: controller.signal }),
      httpRequest("/api/products/sizes/options/", { skipAuth: true, signal: controller.signal }),
    ])
      .then(([brandsData, categoriesData, sizesData]) => {
        setBrands(normalizeList(brandsData));
        setCategories(normalizeList(categoriesData));
        setSizeOptions(normalizeList(sizesData));
      })
      .catch((error) => {
        if (error?.name !== "AbortError") {
          setProductsError("Could not load catalog filters.");
        }
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const loadFeatured = async () => {
      try {
        const featuredData = await httpRequest(
          "/api/products/sneakers/?featured=true&ordering=-popularity_score",
          { skipAuth: true, signal: controller.signal }
        );
        let featuredItems = normalizeList(featuredData);
        if (!featuredItems.length) {
          const fallback = await httpRequest(
            "/api/products/sneakers/?ordering=-popularity_score",
            { skipAuth: true, signal: controller.signal }
          );
          featuredItems = normalizeList(fallback);
        }
        setFeaturedSneakers(featuredItems.slice(0, 6).map(mapSneakerFromApi));
      } catch (error) {
        if (error?.name !== "AbortError") {
          setFeaturedSneakers([]);
        }
      }
    };
    loadFeatured();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingProducts(true);
    setProductsError("");

    const query = searchParams.toString();
    const endpoint = query ? `/api/products/sneakers/?${query}` : "/api/products/sneakers/";

    httpRequest(endpoint, { skipAuth: true, signal: controller.signal })
      .then((payload) => {
        const page = normalizePage(payload, DEFAULT_PAGE_SIZE);
        setProducts(page.results);
        setProductCount(page.count);
        setHasNextPage(Boolean(page.next));
        setHasPrevPage(Boolean(page.previous));
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        setProducts([]);
        setProductCount(0);
        setHasNextPage(false);
        setHasPrevPage(false);
        setProductsError(
          extractErrorMessage(error, "Could not load sneakers for the selected filters.")
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingProducts(false);
        }
      });

    return () => controller.abort();
  }, [searchParams]);

  useEffect(() => {
    if (!token || !isCustomer) {
      setWishlistedIds(new Set());
      return undefined;
    }
    let cancelled = false;
    fetchWishlistIds(token)
      .then((ids) => {
        if (!cancelled) setWishlistedIds(ids);
      })
      .catch(() => {
        if (!cancelled) setWishlistedIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [token, isCustomer]);

  const toggleDraftMultiValue = (key, value) => {
    setDraftFilters((prev) => {
      const list = prev[key];
      const exists = list.includes(value);
      return {
        ...prev,
        [key]: exists ? list.filter((entry) => entry !== value) : [...list, value],
      };
    });
  };

  const handleApplyFilters = () => {
    setSearchParams(buildParamsFromFilters(draftFilters));
  };

  const handleResetFilters = () => {
    const reset = {
      search: "",
      ordering: DEFAULT_ORDERING,
      minPrice: "",
      maxPrice: "",
      brands: [],
      categories: [],
      sizes: [],
    };
    setDraftFilters(reset);
    setSearchParams(new URLSearchParams());
  };

  const handlePageChange = (nextPage) => {
    setSearchParams((currentParams) => {
      const nextParams = new URLSearchParams(currentParams);
      if (nextPage <= 1) {
        nextParams.delete("page");
      } else {
        nextParams.set("page", String(nextPage));
      }
      return nextParams;
    });
  };

  const sneakersForCards = useMemo(() => products.map(mapSneakerFromApi), [products]);

  const handleAddToCart = (sneaker) => {
    if (!canShop || sneaker.is_in_stock === false || addingSneakerId === sneaker.id) {
      return;
    }
    setCartError("");
    setSizePickerSneaker(sneaker);
  };

  const handleConfirmSize = async (sizeOption) => {
    if (!sizePickerSneaker) return;
    setAddingSneakerId(sizePickerSneaker.id);
    setCartError("");
    try {
      await onAddToCart?.(sizePickerSneaker, sizeOption, 1);
      setSizePickerSneaker(null);
    } catch (error) {
      setCartError(extractErrorMessage(error, "Could not add this sneaker to your cart."));
      throw error;
    } finally {
      setAddingSneakerId(null);
    }
  };

  const handleViewDetails = (sneaker) => {
    navigate(`/sneakers/${sneaker.id}`);
  };

  const handleToggleWishlist = async (sneaker) => {
    if (!token) {
      navigate("/login", {
        state: {
          redirectTo: "/home",
          message: "Sign in as a customer to save sneakers to your wishlist.",
        },
      });
      return;
    }
    if (!isCustomer) return;
    const sneakerId = sneaker.product_id ?? sneaker.id;
    try {
      if (wishlistedIds.has(sneakerId)) {
        await removeFromWishlist(sneakerId, token);
        setWishlistedIds((prev) => {
          const next = new Set(prev);
          next.delete(sneakerId);
          return next;
        });
      } else {
        await addToWishlist(sneakerId, token);
        setWishlistedIds((prev) => new Set(prev).add(sneakerId));
      }
    } catch (error) {
      setCartError(extractErrorMessage(error, "Could not update wishlist."));
    }
  };

  return (
    <div className="page">
      <Navbar user={user} cartCount={cartCount} />

      <main className="home-content">
        <section className="hero-split">
          <div className="hero-copy">
            <p className="hero-eyebrow">Footwear archive &amp; storefront</p>
            <h1 className="hero-title">Curated sneakers, verified stock</h1>
            <p className="hero-subhead">
              Browse verified silhouettes by brand, category, and EU size with live
              per-size inventory and instant PDF invoicing.
            </p>

            <div className="hero-actions">
              <a href="#catalog" className="sv-btn-primary">
                <span>Browse catalog</span>
                <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
              </a>
              {!isAuthenticated ? (
                <Link to="/login" className="sv-btn-secondary">
                  Sign in
                </Link>
              ) : isCustomer ? (
                <Link to="/orders" className="sv-btn-secondary">
                  Track orders
                </Link>
              ) : null}
            </div>

            <dl className="hero-metrics">
              <div>
                <dt>Silhouettes</dt>
                <dd>{productCount || "—"}</dd>
              </div>
              <div>
                <dt>Brands</dt>
                <dd>{brands.length || "—"}</dd>
              </div>
              <div>
                <dt>Return window</dt>
                <dd>30 days</dd>
              </div>
            </dl>
          </div>

          <ShoeSlider sneakers={featuredSneakers} title="Featured archive" />
        </section>

        <section id="catalog" className="sneaker-section">
          <div className="section-heading">
            <div>
              <h2 className="section-title">Catalog</h2>
              <p className="section-note">
                {productCount} silhouette{productCount === 1 ? "" : "s"}
              </p>
            </div>
            {activeFilterCount > 0 ? (
              <button
                type="button"
                className="sv-btn-ghost"
                onClick={handleResetFilters}
              >
                <X size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Clear filters ({activeFilterCount})</span>
              </button>
            ) : null}
          </div>

          <search>
            <form
              className="catalog-toolbar"
              onSubmit={(event) => {
                event.preventDefault();
                handleApplyFilters();
              }}
            >
              <div className="catalog-search-field">
                <Search size={16} strokeWidth={1.5} className="catalog-search-icon" aria-hidden="true" />
                <label htmlFor="catalog-search" className="visually-hidden">
                  Search sneakers
                </label>
                <input
                  id="catalog-search"
                  type="search"
                  placeholder="Search sneakers, brands, or SKU"
                  value={draftFilters.search}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck="false"
                  onChange={(event) =>
                    setDraftFilters((prev) => ({ ...prev, search: event.target.value }))
                  }
                />
              </div>

              <button
                type="submit"
                className="sv-btn-primary"
                disabled={!hasPendingFilterChanges}
              >
                Apply
              </button>

              <button
                type="button"
                className={`sv-btn-secondary catalog-filter-toggle${filtersOpen ? " is-open" : ""}`}
                onClick={() => setFiltersOpen((prev) => !prev)}
                aria-expanded={filtersOpen}
              >
                <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                </span>
              </button>
            </form>
          </search>

          {filtersOpen ? (
            <div className="catalog-filters-panel">
              <div className="catalog-filters-grid">
                <div className="catalog-control">
                  <label htmlFor="catalog-sort">Sort by</label>
                  <select
                    id="catalog-sort"
                    value={draftFilters.ordering}
                    onChange={(event) =>
                      setDraftFilters((prev) => ({ ...prev, ordering: event.target.value }))
                    }
                  >
                    <option value="-popularity_score">Most popular</option>
                    <option value="effective_price">Price: low to high</option>
                    <option value="-effective_price">Price: high to low</option>
                  </select>
                </div>

                <div className="catalog-control">
                  <label htmlFor="catalog-min-price">Min price (USD)</label>
                  <input
                    id="catalog-min-price"
                    type="number"
                    min="0"
                    value={draftFilters.minPrice}
                    onChange={(event) =>
                      setDraftFilters((prev) => ({ ...prev, minPrice: event.target.value }))
                    }
                    placeholder="0"
                  />
                </div>

                <div className="catalog-control">
                  <label htmlFor="catalog-max-price">Max price (USD)</label>
                  <input
                    id="catalog-max-price"
                    type="number"
                    min="0"
                    value={draftFilters.maxPrice}
                    onChange={(event) =>
                      setDraftFilters((prev) => ({ ...prev, maxPrice: event.target.value }))
                    }
                    placeholder="500"
                  />
                </div>

                <fieldset className="catalog-control catalog-fieldset">
                  <legend>Brand</legend>
                  <div className="catalog-checklist">
                    {brands.length ? (
                      brands.map((brand) => {
                        const value = String(brand.id);
                        return (
                          <label key={value} className="catalog-check-item">
                            <input
                              type="checkbox"
                              checked={draftFilters.brands.includes(value)}
                              onChange={() => toggleDraftMultiValue("brands", value)}
                            />
                            <span>{brand.name}</span>
                          </label>
                        );
                      })
                    ) : (
                      <p className="catalog-check-empty">No brands available</p>
                    )}
                  </div>
                </fieldset>

                <fieldset className="catalog-control catalog-fieldset">
                  <legend>Category</legend>
                  <div className="catalog-checklist">
                    {categories.length ? (
                      categories.map((category) => {
                        const value = String(category.id);
                        return (
                          <label key={value} className="catalog-check-item">
                            <input
                              type="checkbox"
                              checked={draftFilters.categories.includes(value)}
                              onChange={() => toggleDraftMultiValue("categories", value)}
                            />
                            <span>{category.name}</span>
                          </label>
                        );
                      })
                    ) : (
                      <p className="catalog-check-empty">No categories available</p>
                    )}
                  </div>
                </fieldset>

                <fieldset className="catalog-control catalog-fieldset">
                  <legend>Size</legend>
                  <div className="catalog-checklist">
                    {sizeOptions.length ? (
                      sizeOptions.map((sizeOption) => {
                        const value = `${sizeOption.size_system}:${sizeOption.size}`;
                        return (
                          <label key={value} className="catalog-check-item">
                            <input
                              type="checkbox"
                              checked={draftFilters.sizes.includes(value)}
                              onChange={() => toggleDraftMultiValue("sizes", value)}
                            />
                            <span className="mono-value">
                              {sizeOption.size_system} {sizeOption.size}
                            </span>
                          </label>
                        );
                      })
                    ) : (
                      <p className="catalog-check-empty">No sizes available</p>
                    )}
                  </div>
                </fieldset>
              </div>

              <div className="catalog-filter-actions">
                <span className="catalog-filter-state">
                  {hasPendingFilterChanges ? "Unapplied changes" : "Filters up to date"}
                </span>
                <button
                  type="button"
                  className="sv-btn-ghost"
                  onClick={handleResetFilters}
                >
                  Reset
                </button>
                <button
                  type="button"
                  className="sv-btn-primary"
                  onClick={handleApplyFilters}
                  disabled={!hasPendingFilterChanges}
                >
                  Apply filters
                </button>
              </div>
            </div>
          ) : null}

          {cartError ? <p className="catalog-error" role="alert">{cartError}</p> : null}

          {loadingProducts ? (
            <p className="catalog-loading">Loading catalog</p>
          ) : productsError ? (
            <p className="catalog-error" role="alert">{productsError}</p>
          ) : sneakersForCards.length ? (
            <>
              <div className="sneaker-grid">
                {sneakersForCards.map((sneaker) => (
                  <SneakerCard
                    key={sneaker.id}
                    sneaker={sneaker}
                    onAddToCart={canShop ? handleAddToCart : undefined}
                    showAddToCart={canShop}
                    onViewDetails={handleViewDetails}
                    disabled={addingSneakerId === sneaker.id}
                    isWishlisted={wishlistedIds.has(sneaker.product_id ?? sneaker.id)}
                    onToggleWishlist={canShop ? handleToggleWishlist : undefined}
                  />
                ))}
              </div>

              <div className="catalog-pagination">
                <button
                  type="button"
                  className="sv-btn-secondary"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={!hasPrevPage}
                >
                  Previous
                </button>
                <span className="catalog-page-label">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  className="sv-btn-secondary"
                  onClick={() => handlePageChange(currentPage + 1)}
                  disabled={!hasNextPage}
                >
                  Next
                </button>
              </div>
            </>
          ) : (
            <div className="catalog-empty">
              <h3>No sneakers match these filters</h3>
              <p>Try broadening your search query, price range, or selected sizes.</p>
              <button type="button" className="sv-btn-secondary" onClick={handleResetFilters}>
                Reset filters
              </button>
            </div>
          )}
        </section>
      </main>

      <SizePickerDialog
        sneaker={sizePickerSneaker}
        open={Boolean(sizePickerSneaker)}
        onClose={() => setSizePickerSneaker(null)}
        onConfirm={handleConfirmSize}
      />
    </div>
  );
}

export default HomePage;
