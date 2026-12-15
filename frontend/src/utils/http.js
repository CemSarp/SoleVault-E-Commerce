import { API_BASE_URL } from "./apiBase";
import {
  clearStoredSession,
  getStoredUser,
  httpRequest,
} from "../lib/http";
import { extractErrorMessage } from "../lib/format";

export { API_BASE_URL, clearStoredSession, getStoredUser };

export function getStoredRole() {
  return localStorage.getItem("user_role") || getStoredUser()?.role || "";
}

export function getAuthHeaders(token = localStorage.getItem("access_token")) {
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function parseErrorMessage(payload, fallback = "Something went wrong.") {
  return extractErrorMessage({ payload }, fallback);
}

export async function fetchJson(path, options = {}) {
  const {
    method = "GET",
    body,
    headers = {},
    token,
    signal,
  } = options;
  return httpRequest(path, {
    method,
    body,
    headers,
    token,
    signal,
  });
}

export function extractApiError(error, fallback = "Something went wrong.") {
  return extractErrorMessage(error, fallback);
}
