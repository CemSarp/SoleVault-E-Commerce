import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Heart,
  LayoutDashboard,
  LogOut,
  Package,
  ShoppingBag,
  TrendingUp,
} from "lucide-react";

import { useAuth } from "../lib/auth";

function Navbar({ user: userProp, cartCount = 0 }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user: authUser, isAuthenticated, role, isCustomer, logout } = useAuth();
  const activeUser = userProp ?? authUser;
  const userRole = role || activeUser?.role || "";

  const isCurrent = (path) =>
    location.pathname === path ? "page" : undefined;

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/home" className="nav-brand">
          <span className="nav-brand-mark" aria-hidden="true" />
          <span>SoleVault</span>
        </Link>

        <nav className="nav-right" aria-label="Primary">
          <Link
            to="/home"
            className="nav-link"
            aria-current={isCurrent("/home")}
          >
            Catalog
          </Link>

          {!isAuthenticated ? (
            <>
              <Link
                to="/cart"
                className="nav-link"
                aria-current={isCurrent("/cart")}
              >
                <ShoppingBag size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Cart</span>
                {cartCount > 0 ? (
                  <span className="nav-count">{cartCount}</span>
                ) : null}
              </Link>
              <Link to="/login" className="nav-link" aria-current={isCurrent("/login")}>
                Log in
              </Link>
              <Link to="/signup" className="nav-cta">
                Create account
              </Link>
            </>
          ) : null}

          {isAuthenticated && userRole === "product_manager" ? (
            <Link
              to="/manager/dashboard"
              className="nav-link"
              aria-current={isCurrent("/manager/dashboard")}
            >
              <LayoutDashboard size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Catalog console</span>
            </Link>
          ) : null}

          {isAuthenticated && userRole === "sales_manager" ? (
            <Link
              to="/sales/dashboard"
              className="nav-link"
              aria-current={isCurrent("/sales/dashboard")}
            >
              <TrendingUp size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Sales console</span>
            </Link>
          ) : null}

          {isAuthenticated && isCustomer ? (
            <>
              <Link
                to="/wishlist"
                className="nav-link"
                aria-current={isCurrent("/wishlist")}
              >
                <Heart size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Wishlist</span>
              </Link>
              <Link
                to="/orders"
                className="nav-link"
                aria-current={isCurrent("/orders")}
              >
                <Package size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Orders</span>
              </Link>
              <Link
                to="/cart"
                className="nav-link"
                aria-current={isCurrent("/cart")}
              >
                <ShoppingBag size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Cart</span>
                {cartCount > 0 ? (
                  <span className="nav-count">{cartCount}</span>
                ) : null}
              </Link>
            </>
          ) : null}

          {isAuthenticated ? (
            <div className="nav-account">
              <span className="nav-username">
                {activeUser?.username ?? "Account"}
              </span>
              <button
                type="button"
                className="nav-logout-btn"
                onClick={handleLogout}
              >
                <LogOut size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          ) : null}
        </nav>
      </div>
    </header>
  );
}

export default Navbar;
