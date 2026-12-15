const CURRENCY_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCurrency(value, fallback = "—") {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return CURRENCY_FORMATTER.format(numeric);
}

export function formatDate(value, options = { dateStyle: "medium" }) {
  if (!value) {
    return "—";
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  return new Intl.DateTimeFormat("en-US", options).format(parsed);
}

export function formatDateTime(value) {
  return formatDate(value, { dateStyle: "medium", timeStyle: "short" });
}

export function localIsoDateDaysAgo(days = 0) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function normalizeList(payload) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (Array.isArray(payload?.results)) {
    return payload.results;
  }
  return [];
}

export function normalizePage(payload, fallbackPageSize = 20) {
  if (Array.isArray(payload)) {
    return {
      results: payload,
      count: payload.length,
      next: null,
      previous: null,
      totalPages: 1,
    };
  }
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const count = Number(payload?.count ?? results.length);
  const pageSize = Math.max(1, fallbackPageSize);
  return {
    results,
    count,
    next: payload?.next ?? null,
    previous: payload?.previous ?? null,
    totalPages: Math.max(1, Math.ceil(count / pageSize)),
  };
}

export function extractErrorMessage(error, fallback = "Something went wrong. Please try again.") {
  if (!error) {
    return fallback;
  }
  const data = error.payload ?? error.response?.data;
  if (typeof data === "string" && data.trim()) {
    return data.trim();
  }
  if (data && typeof data === "object") {
    if (typeof data.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
    if (typeof data.reason === "string" && data.reason.trim()) {
      return data.reason.trim();
    }
    const entries = Object.entries(data);
    for (const [key, val] of entries) {
      if (Array.isArray(val) && val.length) {
        const msg = String(val[0]);
        return key === "non_field_errors" ? msg : `${key.replace(/_/g, " ")}: ${msg}`;
      }
      if (typeof val === "string" && val.trim()) {
        return key === "non_field_errors" ? val : `${key.replace(/_/g, " ")}: ${val}`;
      }
    }
  }
  if (typeof error.message === "string" && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}
