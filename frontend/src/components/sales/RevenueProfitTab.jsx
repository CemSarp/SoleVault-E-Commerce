import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  extractErrorMessage,
  formatCurrency,
  localIsoDateDaysAgo,
} from "../../lib/format";
import { httpRequest } from "../../lib/http";

function fmtInteger(value) {
  return new Intl.NumberFormat("en-US").format(Number(value || 0));
}

function mapChartRow(row) {
  const profitValue = Number(row.net_profit ?? Number(row.profit || 0) - Number(row.loss || 0));
  return {
    ...row,
    revenueValue: Number(row.revenue || 0),
    refundValue: Number(row.refunds || 0),
    profitValue,
  };
}

function RevenueProfitTab({ accessToken }) {
  const [fromDate, setFromDate] = useState(() => localIsoDateDaysAgo(30));
  const [toDate, setToDate] = useState(() => localIsoDateDaysAgo(0));
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const chartData = useMemo(
    () => (summary?.series || []).map(mapChartRow),
    [summary]
  );
  const totals = summary?.totals || {};

  const loadSummary = useCallback(
    async (signal) => {
      if (fromDate && toDate && fromDate > toDate) {
        setError("Start date must be on or before end date.");
        return;
      }
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        if (fromDate) params.set("from", fromDate);
        if (toDate) params.set("to", toDate);
        const payload = await httpRequest(
          `/api/orders/reports/sales-summary/?${params.toString()}`,
          { token: accessToken, signal }
        );
        setSummary(payload);
      } catch (err) {
        if (err?.name !== "AbortError") {
          setError(extractErrorMessage(err, "Could not load revenue report."));
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [accessToken, fromDate, toDate]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadSummary(controller.signal);
    return () => controller.abort();
  }, [loadSummary]);

  const netProfitNum = Number(totals.net_profit || 0);

  return (
    <section className="console-section">
      <div className="manager-panel-heading">
        <div>
          <h2>Revenue &amp; profit</h2>
          <p className="manager-panel-note">
            Net revenue, approved refunds, wholesale cost, and profit for the selected period
          </p>
        </div>
        <button
          type="button"
          className="manager-secondary-btn"
          onClick={() => loadSummary()}
        >
          <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <form
        className="manager-inline-form sales-date-filters"
        onSubmit={(event) => {
          event.preventDefault();
          loadSummary();
        }}
      >
        <label>
          From
          <input
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
        </label>
        <button type="submit" className="manager-primary-btn">
          Apply range
        </button>
      </form>

      {error ? <p className="manager-error" role="alert">{error}</p> : null}

      {loading ? (
        <p className="manager-status">Loading revenue report</p>
      ) : (
        <>
          <div className="sales-kpi-grid">
            <article className="sales-kpi-card">
              <span>Revenue</span>
              <strong className="mono-value">{formatCurrency(totals.revenue, "$0.00")}</strong>
            </article>
            <article className="sales-kpi-card">
              <span>Refunds</span>
              <strong className="mono-value">{formatCurrency(totals.refunds, "$0.00")}</strong>
            </article>
            <article className="sales-kpi-card">
              <span>Wholesale cost</span>
              <strong className="mono-value">{formatCurrency(totals.cost, "$0.00")}</strong>
            </article>
            <article className="sales-kpi-card sales-kpi-highlight">
              <span>Net profit</span>
              <strong className={`mono-value${netProfitNum < 0 ? " sales-loss-text" : ""}`}>
                {formatCurrency(totals.net_profit, "$0.00")}
              </strong>
            </article>
            <article className="sales-kpi-card">
              <span>Orders</span>
              <strong className="mono-value">{fmtInteger(totals.orders_count)}</strong>
            </article>
            <article className="sales-kpi-card">
              <span>Units sold</span>
              <strong className="mono-value">{fmtInteger(totals.units_sold)}</strong>
            </article>
          </div>

          <div className="sales-chart-panel">
            {chartData.length === 0 ? (
              <p className="manager-empty">No revenue or refund activity in this date range.</p>
            ) : (
              <ResponsiveContainer width="100%" height={340}>
                <LineChart data={chartData} margin={{ top: 16, right: 20, bottom: 4, left: 8 }}>
                  <CartesianGrid stroke="rgba(239, 233, 222, 0.08)" vertical={false} />
                  <XAxis
                    dataKey="date"
                    stroke="#8a847a"
                    tick={{ fontSize: 12, fontFamily: "IBM Plex Mono, monospace", fill: "#8a847a" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    stroke="#8a847a"
                    tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                    tick={{ fontSize: 12, fontFamily: "IBM Plex Mono, monospace", fill: "#8a847a" }}
                    axisLine={false}
                    tickLine={false}
                    width={72}
                  />
                  <Tooltip
                    formatter={(value, name) => [formatCurrency(value), name]}
                    contentStyle={{
                      background: "#1c1a18",
                      border: "1px solid rgba(239, 233, 222, 0.12)",
                      borderRadius: 10,
                      color: "#efe9de",
                      fontSize: 13,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 13, color: "#aaa398" }} />
                  <Line
                    type="monotone"
                    dataKey="profitValue"
                    name="Net profit"
                    stroke="#e05a2b"
                    strokeWidth={2.5}
                    dot={false}
                    activeDot={{ r: 5, fill: "#e05a2b" }}
                  />
                  <Line
                    type="monotone"
                    dataKey="revenueValue"
                    name="Revenue"
                    stroke="#efe9de"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, fill: "#efe9de" }}
                  />
                  <Line
                    type="monotone"
                    dataKey="refundValue"
                    name="Refunds"
                    stroke="#8a847a"
                    strokeWidth={1.75}
                    strokeDasharray="4 4"
                    dot={false}
                    activeDot={{ r: 4, fill: "#8a847a" }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export default RevenueProfitTab;
