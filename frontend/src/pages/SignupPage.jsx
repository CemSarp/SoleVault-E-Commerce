import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../lib/auth";
import { extractErrorMessage } from "../lib/format";
import { httpRequest } from "../lib/http";

function SignupPage() {
  const { saveSession } = useAuth();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const authMessage = location.state?.message || "";
  const redirectTo = location.state?.redirectTo || "/home";

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");

    if (password !== password2) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const data = await httpRequest("/api/auth/register/", {
        method: "POST",
        skipAuth: true,
        body: {
          email: email.trim(),
          username: username.trim(),
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          password,
        },
      });

      saveSession({
        access: data.access,
        refresh: data.refresh,
        user: data.user,
      });

      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err, "Registration failed. Please check your details."));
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

        <h1 className="auth-title">Create account</h1>
        <p className="auth-subtitle">Save wishlists, track deliveries, and manage orders</p>

        {authMessage ? <div className="auth-notice">{authMessage}</div> : null}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="form-row">
            <div className="form-group">
              <label htmlFor="firstName">First name</label>
              <input
                id="firstName"
                name="first_name"
                type="text"
                placeholder="Alex"
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                required
                autoComplete="given-name"
              />
            </div>
            <div className="form-group">
              <label htmlFor="lastName">Last name</label>
              <input
                id="lastName"
                name="last_name"
                type="text"
                placeholder="Rivera"
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                required
                autoComplete="family-name"
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              name="username"
              type="text"
              placeholder="alexrivera"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
              autoComplete="username"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck="false"
            />
          </div>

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
              placeholder="At least 8 characters"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>

          <div className="form-group">
            <label htmlFor="password2">Confirm password</label>
            <input
              id="password2"
              name="password2"
              type="password"
              placeholder="Re-enter password"
              value={password2}
              onChange={(event) => setPassword2(event.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>

          {error ? <div className="auth-error" role="alert">{error}</div> : null}

          <button type="submit" className="sv-btn-primary auth-submit-btn" disabled={loading}>
            {loading ? "Creating account..." : "Create account"}
          </button>
        </form>

        <p className="auth-switch">
          Already have an account?{" "}
          <Link to="/login" state={location.state}>Sign in</Link>
        </p>
      </div>
    </div>
  );
}

export default SignupPage;
