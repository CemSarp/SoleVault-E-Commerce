import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { getRoleLandingRoute, useAuth } from "../lib/auth";
import { extractErrorMessage } from "../lib/format";
import { httpRequest } from "../lib/http";

function LoginPage() {
  const { saveSession } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const authMessage = location.state?.message || "";
  const redirectTo = location.state?.redirectTo || "/home";

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const data = await httpRequest("/api/auth/login/", {
        method: "POST",
        skipAuth: true,
        body: { email: email.trim(), password },
      });

      saveSession({
        access: data.access,
        refresh: data.refresh,
        user: data.user,
      });

      const role = data.user?.role;
      const roleLanding = getRoleLandingRoute(role);
      const isManager = role === "sales_manager" || role === "product_manager";
      const nextPath =
        isManager || redirectTo === "/home" ? roleLanding : redirectTo;

      navigate(nextPath, { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err, "Invalid email or password."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Link to="/home" className="auth-logo">
          <span className="nav-brand-mark" aria-hidden="true" />
          <span>SoleVault</span>
        </Link>

        <h1 className="auth-title">Sign in</h1>
        <p className="auth-subtitle">Enter your account credentials to continue</p>

        {authMessage ? <div className="auth-notice">{authMessage}</div> : null}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              placeholder="name@domain.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck="false"
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              placeholder="Enter password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              autoComplete="current-password"
            />
          </div>

          {error ? <div className="auth-error" role="alert">{error}</div> : null}

          <button type="submit" className="sv-btn-primary auth-submit-btn" disabled={loading}>
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <p className="auth-switch">
          Need an account?{" "}
          <Link to="/signup" state={location.state}>Create one</Link>
        </p>
      </div>
    </div>
  );
}

export default LoginPage;
