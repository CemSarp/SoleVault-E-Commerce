import axios from "axios";
import { API_BASE_URL } from "./utils/apiBase";
import { refreshAccessToken } from "./lib/http";

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("access_token");
  if (token && !config.headers?.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const url = String(original?.url || "");
    if (
      status === 401 &&
      original &&
      !original._retried &&
      !url.includes("/api/auth/token/refresh/") &&
      !url.includes("/api/auth/login/") &&
      localStorage.getItem("refresh_token")
    ) {
      original._retried = true;
      const nextAccess = await refreshAccessToken();
      if (nextAccess) {
        original.headers = original.headers || {};
        original.headers.Authorization = `Bearer ${nextAccess}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  }
);

export default api;
