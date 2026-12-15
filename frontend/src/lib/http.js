import { buildApiUrl } from "../utils/apiBase";
import { extractErrorMessage } from "./format";

export const AUTH_STORAGE_KEYS = ["access_token", "refresh_token", "user", "user_role"];

let refreshInFlight = null;

export function clearStoredSession() {
  for (const key of AUTH_STORAGE_KEYS) {
    localStorage.removeItem(key);
  }
  window.dispatchEvent(new Event("auth-changed"));
}

export function saveStoredSession({ access, refresh, user }) {
  if (access) {
    localStorage.setItem("access_token", access);
  }
  if (refresh) {
    localStorage.setItem("refresh_token", refresh);
  }
  if (user) {
    localStorage.setItem("user", JSON.stringify(user));
    if (user.role) {
      localStorage.setItem("user_role", user.role);
    }
  }
  window.dispatchEvent(new Event("auth-changed"));
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function refreshAccessToken() {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  const refresh = localStorage.getItem("refresh_token");
  if (!refresh) {
    return null;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch(buildApiUrl("/api/auth/token/refresh/"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh }),
      });
      if (!response.ok) {
        clearStoredSession();
        return null;
      }
      const data = await response.json();
      if (data?.access) {
        localStorage.setItem("access_token", data.access);
        if (data.refresh) {
          localStorage.setItem("refresh_token", data.refresh);
        }
        window.dispatchEvent(new Event("auth-changed"));
        return data.access;
      }
      clearStoredSession();
      return null;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export class HttpError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.payload = payload;
    this.response = { status, data: payload };
  }
}

async function parseResponseBody(response, responseType) {
  if (response.status === 204) {
    return null;
  }
  if (responseType === "blob") {
    return response.blob();
  }
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Unified HTTP request seam for JSON, FormData, and Blob requests.
 * Automatically attaches Bearer token when available and performs a single-flight
 * JWT refresh + retry once on 401 responses.
 */
export async function httpRequest(
  path,
  {
    method = "GET",
    body,
    headers = {},
    token,
    skipAuth = false,
    responseType = "json",
    signal,
    _retried = false,
  } = {}
) {
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const resolvedHeaders = { ...headers };

  if (!isFormData && body !== undefined && !resolvedHeaders["Content-Type"]) {
    resolvedHeaders["Content-Type"] = "application/json";
  }

  const activeToken = skipAuth ? null : (token ?? localStorage.getItem("access_token"));
  if (activeToken && !resolvedHeaders.Authorization) {
    resolvedHeaders.Authorization = `Bearer ${activeToken}`;
  }

  const fetchOptions = {
    method,
    headers: resolvedHeaders,
    signal,
  };
  if (body !== undefined) {
    fetchOptions.body = isFormData || typeof body === "string" ? body : JSON.stringify(body);
  }

  const response = await fetch(buildApiUrl(path), fetchOptions);

  if (
    response.status === 401 &&
    !skipAuth &&
    !_retried &&
    !String(path).includes("/api/auth/token/refresh/") &&
    !String(path).includes("/api/auth/login/") &&
    localStorage.getItem("refresh_token")
  ) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      return httpRequest(path, {
        method,
        body,
        headers: { ...headers, Authorization: `Bearer ${newAccess}` },
        token: newAccess,
        skipAuth: false,
        responseType,
        signal,
        _retried: true,
      });
    }
  }

  const payload = await parseResponseBody(
    response,
    response.ok ? responseType : "json"
  );

  if (!response.ok) {
    const message = extractErrorMessage({ payload }, `Request failed (${response.status}).`);
    throw new HttpError(message, response.status, payload);
  }

  return payload;
}

export async function fetchAllPages(path, options = {}) {
  const results = [];
  let nextPath = path;
  let guard = 0;

  while (nextPath && guard < 25) {
    guard += 1;
    const payload = await httpRequest(nextPath, options);
    if (Array.isArray(payload)) {
      return payload;
    }
    if (Array.isArray(payload?.results)) {
      results.push(...payload.results);
    }
    nextPath = payload?.next || null;
  }
  return results;
}
