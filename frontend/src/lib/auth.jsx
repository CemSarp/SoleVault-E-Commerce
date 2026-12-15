import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import {
  clearStoredSession,
  getStoredUser,
  httpRequest,
  saveStoredSession,
} from "./http";

const AuthContext = createContext(null);

export function getRoleLandingRoute(role) {
  if (role === "product_manager") return "/manager/dashboard";
  if (role === "sales_manager") return "/sales/dashboard";
  return "/home";
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("access_token"));
  const [user, setUser] = useState(() => getStoredUser());
  const [hydrating, setHydrating] = useState(() => Boolean(localStorage.getItem("access_token")));

  const syncFromStorage = useCallback(() => {
    setToken(localStorage.getItem("access_token"));
    setUser(getStoredUser());
  }, []);

  useEffect(() => {
    window.addEventListener("auth-changed", syncFromStorage);
    window.addEventListener("storage", syncFromStorage);
    return () => {
      window.removeEventListener("auth-changed", syncFromStorage);
      window.removeEventListener("storage", syncFromStorage);
    };
  }, [syncFromStorage]);

  useEffect(() => {
    if (!token) {
      setUser(null);
      setHydrating(false);
      return;
    }

    const controller = new AbortController();
    setHydrating(true);

    httpRequest("/api/auth/me/", { signal: controller.signal })
      .then((profile) => {
        setUser(profile);
        localStorage.setItem("user", JSON.stringify(profile));
        if (profile?.role) {
          localStorage.setItem("user_role", profile.role);
        }
      })
      .catch((error) => {
        if (error?.name === "AbortError") {
          return;
        }
        // Only evict session on confirmed 401; preserve tokens on transient 5xx/network errors
        if (error?.status === 401) {
          clearStoredSession();
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setHydrating(false);
        }
      });

    return () => controller.abort();
  }, [token]);

  const logout = useCallback(async () => {
    const refresh = localStorage.getItem("refresh_token");
    try {
      if (refresh) {
        await httpRequest("/api/auth/logout/", {
          method: "POST",
          body: { refresh },
        });
      }
    } catch {
      // Proceed with local session cleanup even if network fails
    } finally {
      clearStoredSession();
    }
  }, []);

  const role = user?.role || localStorage.getItem("user_role") || "";

  const value = useMemo(
    () => ({
      token,
      user,
      role,
      hydrating,
      isAuthenticated: Boolean(token),
      isCustomer: role === "customer",
      isProductManager: role === "product_manager",
      isSalesManager: role === "sales_manager",
      saveSession: saveStoredSession,
      clearSession: clearStoredSession,
      logout,
    }),
    [token, user, role, hydrating, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>.");
  }
  return ctx;
}

export function RequireRole({ allowedRoles, allowGuest = false, children }) {
  const location = useLocation();
  const { isAuthenticated, role, hydrating } = useAuth();

  if (!isAuthenticated) {
    if (allowGuest) {
      return children;
    }
    return <Navigate to="/login" replace state={{ redirectTo: location.pathname }} />;
  }

  if (hydrating && !role) {
    return (
      <div className="page-loading-shell">
        <p className="page-loading-text">Verifying session</p>
      </div>
    );
  }

  if (allowedRoles?.length && role && !allowedRoles.includes(role)) {
    return <Navigate to={getRoleLandingRoute(role)} replace />;
  }

  return children;
}
