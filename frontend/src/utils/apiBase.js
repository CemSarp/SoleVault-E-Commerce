const configuredBase = (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");

function inferDefaultApiBase() {
  if (configuredBase) {
    return configuredBase;
  }
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return "http://localhost:8000";
    }
    // Same-origin deployment (e.g. Vercel Services routing /api/* to Django)
    return "";
  }
  return "http://localhost:8000";
}

export const API_BASE_URL = inferDefaultApiBase();

export function buildApiUrl(path) {
  if (!path) {
    return API_BASE_URL;
  }
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}
