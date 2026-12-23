import { useId, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  Download,
  Search,
  ShieldAlert,
} from "lucide-react";
import ChartPanel from "./ChartPanel";
import ChatPanel from "./ChatPanel";

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const severityOrder = { critical: 0, high: 0, warning: 1, medium: 1, low: 2 };

function firstValue(source, keys) {
  for (const key of keys) {
    if (source?.[key] !== undefined && source[key] !== null) return source[key];
  }
  return null;
}

function unwrapArray(value, keys = []) {
  const found = Array.isArray(value) ? value : keys.map((key) => value?.[key]).find(Array.isArray);
  return Array.isArray(found)
    ? found.filter((item) => item && typeof item === "object" && !Array.isArray(item))
    : [];
}

function currencyParts(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return { symbol: "", sign: "", whole: "—", cents: "" };
  const parts = money.formatToParts(numeric);
  return {
    symbol: parts.find((part) => part.type === "currency")?.value || "$",
    sign: parts.filter((part) => part.type === "minusSign").map((part) => part.value).join(""),
    whole: parts.filter((part) => part.type === "integer" || part.type === "group").map((part) => part.value).join(""),
    cents: parts.filter((part) => part.type === "fraction").map((part) => part.value).join(""),
  };
}

function MetricValue({ value, currency = true }) {
  if (value === null || value === undefined || value === "") {
    return <span className="metric-value tabular">—</span>;
  }
  if (!currency) return <span className="metric-value tabular">{value}</span>;
  const { symbol, sign, whole, cents } = currencyParts(value);
  return (
    <span className="metric-value tabular">
      {sign}<span className="currency-symbol">{symbol}</span>{whole}
      <span className="metric-cents">.{cents}</span>
    </span>
  );
}

function ExceptionMetric({ value }) {
  if (value === null || value === undefined || value === "") return "";
  const numeric = typeof value === "number" ? value : Number(String(value ?? "").replace(/[$,\s]/g, ""));
  if (Number.isFinite(numeric)) {
    const { symbol, sign, whole, cents } = currencyParts(numeric);
    return <>{sign}<span className="currency-symbol">{symbol}</span>{whole}<span className="metric-cents">.{cents}</span></>;
  }
  return value === null || value === undefined ? "" : String(value);
}

function sparklinePaths(values, width = 300, height = 48) {
  const numbers = values.map(Number).filter(Number.isFinite);
  if (numbers.length < 2) return null;
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const spread = max - min || 1;
  const points = numbers.map((value, index) => ({
    x: (index / (numbers.length - 1)) * width,
    y: height - 4 - ((value - min) / spread) * (height - 12),
  }));
  let line = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 2)];
    const control1X = start.x + (end.x - previous.x) / 6;
    const control1Y = start.y + (end.y - previous.y) / 6;
    const control2X = end.x - (next.x - start.x) / 6;
    const control2Y = end.y - (next.y - start.y) / 6;
    line += ` C ${control1X} ${control1Y}, ${control2X} ${control2Y}, ${end.x} ${end.y}`;
  }
  return {
    line,
    area: `${line} L ${width} ${height} L 0 ${height} Z`,
  };
}

function Sparkline({ values, tone }) {
  const gradientId = `spark-${useId().replace(/:/g, "")}`;
  const paths = sparklinePaths(values);
  if (!paths) return <div className={`kpi-sparkline kpi-sparkline-${tone}`} aria-hidden="true" />;
  return (
    <svg className={`kpi-sparkline kpi-sparkline-${tone}`} viewBox="0 0 300 48" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".30" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={paths.area} fill={`url(#${gradientId})`} />
      <path d={paths.line} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function KpiCard({
  label,
  value,
  badge,
  status = "positive",
  variant,
  sparkline,
  progress,
  helper,
  remaining,
  loading = false,
}) {
  return (
    <article className={`kpi-card panel kpi-card-${variant}`}>
      <div className="kpi-card-heading">
        <p className="kpi-label">{label}</p>
        <span className="kpi-indicator" aria-hidden="true" />
      </div>
      {loading ? (
        <>
          <div className="skeleton skeleton-kpi-value" />
          <div className="skeleton skeleton-kpi-badge" />
          {variant === "remaining" && <div className="skeleton skeleton-kpi-progress" />}
        </>
      ) : (
        <>
          <MetricValue value={value} />
          {variant === "remaining" ? (
            <div className="kpi-utilization">
              <div className="utilization-track"><span style={{ width: `${Math.min(100, Math.max(0, Number(progress) || 0))}%` }} /></div>
              <p>{helper || "Spend utilization"}</p>
              <span className={`remaining-pill ${status === "danger" ? "remaining-over" : ""}`}>
                {remaining === null || remaining === undefined
                  ? "Balance unavailable"
                  : `${status === "danger" ? "Over by " : ""}${money.format(Math.abs(Number(remaining)))}`}
                {remaining !== null && remaining !== undefined && status !== "danger" ? " remaining" : ""}
              </span>
            </div>
          ) : (
            <>
              <span className={`kpi-pill kpi-pill-${status}`}>
                {status === "positive" ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                {badge || "Current period"}
              </span>
              <Sparkline values={sparkline || []} tone={variant === "expenses" ? "red" : "green"} />
            </>
          )}
        </>
      )}
    </article>
  );
}

function normalizeKpis(overview, anomalies) {
  const totalBudget = firstValue(overview, ["total_budget", "totalBudget", "budget_total"]);
  const totalSpend = firstValue(overview, ["total_spend", "totalSpend", "spend_total"]);
  const hasBudget = totalBudget !== null && Number.isFinite(Number(totalBudget));
  const hasSpend = totalSpend !== null && Number.isFinite(Number(totalSpend));
  const budget = hasBudget ? Number(totalBudget) : null;
  const spend = hasSpend ? Number(totalSpend) : null;
  const remaining = hasBudget && hasSpend ? budget - spend : null;
  const utilization = hasBudget && budget > 0 && hasSpend ? (spend / budget) * 100 : null;
  const trendRows = unwrapArray(overview, ["quarterly_trend", "chart_data", "chartData", "series"]);
  const budgetTrend = trendRows.map((row) => row.total_budget ?? row.allocated_amount).filter((value) => value !== null && value !== undefined);
  const spendTrend = trendRows.map((row) => row.total_spend ?? row.amount).filter((value) => value !== null && value !== undefined);
  const transactionCount = firstValue(overview, ["transaction_count", "transactionCount"]);
  const budgetStatus = remaining === null || remaining >= 0 ? "positive" : "danger";
  const alertCount = firstValue(overview, ["active_policy_alerts", "activePolicyAlerts"]) ?? anomalies.length;

  return [
    {
      variant: "budget",
      label: "Total Budget",
      value: budget,
      badge: remaining === null ? "Budget allocated" : remaining >= 0 ? "Within allocation" : "Over allocation",
      status: budgetStatus,
      sparkline: budgetTrend,
    },
    {
      variant: "remaining",
      label: "Remaining Budget",
      value: remaining,
      status: budgetStatus,
      progress: utilization,
      helper: utilization === null ? "Spend utilization unavailable" : `${utilization.toFixed(1)}% of total budget used`,
      remaining,
    },
    {
      variant: "expenses",
      label: "Total Expenses",
      value: spend,
      badge: transactionCount === null ? `${alertCount} active alerts` : `${transactionCount} transactions`,
      status: "danger",
      sparkline: spendTrend,
    },
  ];
}

function severityOf(alert) {
  const severity = String(alert.severity || alert.priority || "warning").toLowerCase();
  return severity === "critical" || severity === "high"
    ? "critical"
    : severity === "low" ? "low" : "warning";
}

function ExceptionQueue({ anomalies, onInvestigate, loading }) {
  const sorted = [...anomalies].sort(
    (left, right) => (severityOrder[String(left.severity || left.priority || "").toLowerCase()] ?? 1)
      - (severityOrder[String(right.severity || right.priority || "").toLowerCase()] ?? 1),
  );
  return (
    <section className="panel dashboard-card">
      <header className="panel-heading">
        <div><p className="eyebrow">EXCEPTION-FIRST</p><h2>Needs attention</h2></div>
        {!loading && <span className="subtle-count tabular">{anomalies.length} open</span>}
      </header>
      <div className="exception-list">
        {loading ? [0, 1, 2].map((item) => (
          <div className="exception-skeleton" key={item}>
            <span className="skeleton skeleton-badge" />
            <span className="skeleton skeleton-row" />
            <span className="skeleton skeleton-action" />
          </div>
        )) : sorted.length === 0 ? (
          <div className="compact-empty">
            <ShieldAlert size={18} />
            <span>No active exceptions in this view.</span>
            <button className="button button-secondary btn-aurora-glow" onClick={() => onInvestigate("Review quarterly budgets for policy exceptions.")}>
              Review budgets
            </button>
          </div>
        ) : sorted.map((alert, index) => {
          const severity = severityOf(alert);
          const title = alert.title || alert.name || alert.metric || "Financial exception";
          const reason = alert.summary || alert.reason || alert.rule || alert.description
            || "Review against the current financial policy.";
          const question = alert.suggested_prompt || alert.question || `Investigate ${title}: ${reason}`;
          return (
            <article className="exception-row" key={alert.id || `${title}-${index}`}>
              <span className={`severity-badge severity-${severity}`}>{severity}</span>
              <div className="exception-copy"><strong>{title}</strong><span>{reason}</span></div>
              <div className="exception-metric tabular">
                <ExceptionMetric value={alert.metric ?? alert.metric_value ?? alert.metricValue} />
              </div>
              <button className="button button-secondary btn-aurora-glow investigate-button" onClick={() => onInvestigate(question)}>
                Investigate
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function PolicyCheckSimulator({ departments }) {
  const [amount, setAmount] = useState("92000");
  const [department, setDepartment] = useState("");
  const [signedOff, setSignedOff] = useState(false);
  const normalizedAmount = amount.trim().replace(/[$,\s]/g, "");
  const amountValue = normalizedAmount ? Number(normalizedAmount) : Number.NaN;
  const validAmount = Number.isFinite(amountValue) && amountValue >= 0;
  const requiresApproval = validAmount && amountValue > 15_000;
  const status = !validAmount ? "neutral" : !requiresApproval || signedOff ? "positive" : "danger";
  const resultTitle = !validAmount
    ? "Enter a valid expense amount"
    : requiresApproval && !signedOff
      ? "CFO sign-off required"
      : requiresApproval
        ? "Sign-off marked complete"
        : "No sign-off required";
  const resultDescription = !validAmount
    ? "Use a non-negative amount to run the client-side check."
    : requiresApproval
      ? `${money.format(amountValue)} in ${department || departments[0] || "the selected department"} exceeds the $15,000 single-vendor threshold${signedOff ? "; sign-off is marked complete for this simulation." : "."}`
      : `${money.format(amountValue)} does not exceed the $15,000 single-vendor threshold.`;

  return (
    <section className="panel dashboard-card policy-simulator">
      <header className="panel-heading">
        <div className="simulator-heading">
          <span className="simulator-icon"><Calculator size={16} /></span>
          <div><p className="eyebrow">CLIENT-SIDE WHAT-IF</p><h2>Policy Check Simulator</h2></div>
        </div>
        <span className="simulator-rule">CFO sign-off &gt; $15,000</span>
      </header>
      <div className="simulator-content">
        <div className="simulator-fields">
          <label className="simulator-field">
            <span>Vendor expense amount</span>
            <div className="simulator-amount-input">
              <span aria-hidden="true">$</span>
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="92,000"
                aria-label="Vendor expense amount"
              />
            </div>
          </label>
          <label className="simulator-field">
            <span>Department</span>
            <select
              value={department || departments[0] || ""}
              onChange={(event) => setDepartment(event.target.value)}
              aria-label="Department for policy check"
            >
              {departments.map((item) => <option value={item} key={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <label className="simulator-signoff">
          <input type="checkbox" checked={signedOff} onChange={(event) => setSignedOff(event.target.checked)} />
          <span className="simulator-switch" aria-hidden="true" />
          <span>CFO sign-off obtained</span>
        </label>
        <div className={`simulator-result simulator-result-${status}`} role="status" aria-live="polite">
          <strong>{resultTitle}</strong>
          <p>{resultDescription}</p>
        </div>
        <p className="simulator-footnote">Preview only. This check is not saved and does not change financial records.</p>
      </div>
    </section>
  );
}

function formatCell(value, key) {
  if (value === null || value === undefined || value === "") return "—";
  if (/percent|percentage|pct/i.test(key) && Number.isFinite(Number(value))) {
    return `${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  }
  if (/amount|spend|budget|variance|cost|revenue|total/i.test(key) && Number.isFinite(Number(value))) {
    const { symbol, sign, whole, cents } = currencyParts(Number(value));
    return <>{sign}<span className="currency-symbol">{symbol}</span>{whole}<span className="metric-cents">.{cents}</span></>;
  }
  if (typeof value === "number") return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
  return String(value);
}

function FinancialTable({ rows, departmentFilter, quarterFilter, loading, onEmptyAction }) {
  const [search, setSearch] = useState("");
  const visibleRows = useMemo(() => rows.filter((row) => {
    const departmentMatch = departmentFilter === "all" || row.department === departmentFilter;
    const quarterMatch = quarterFilter === "all" || row.quarter === quarterFilter;
    const queryMatch = !search || Object.values(row).some((value) =>
      String(value ?? "").toLowerCase().includes(search.toLowerCase()));
    return departmentMatch && quarterMatch && queryMatch;
  }), [rows, departmentFilter, quarterFilter, search]);
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];

  const exportCsv = () => {
    if (!columns.length) return;
    const escapeCsv = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [
      columns.map(escapeCsv).join(","),
      ...visibleRows.map((row) => columns.map((column) => escapeCsv(row[column])).join(",")),
    ].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "finpulse-financial-data.csv";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <section className="panel dashboard-card table-card">
      <header className="panel-heading">
        <div><p className="eyebrow">FINANCIAL RECORDS</p><h2>Transactions & budgets</h2></div>
        <div className="table-actions">
          <label className="table-search">
            <Search size={14} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records" />
          </label>
          <button className="button button-secondary export-button" onClick={exportCsv} disabled={!columns.length}>
            <Download size={14} /> Export CSV
          </button>
        </div>
      </header>
      {loading ? (
        <div className="table-skeleton">
          <div className="skeleton skeleton-table-head" />
          {[0, 1, 2, 3].map((row) => <div className="skeleton skeleton-table-row" key={row} />)}
        </div>
      ) : rows.length === 0 ? (
        <div className="compact-empty">
          <span>Connect the overview feed to load financial records.</span>
          <button className="button button-secondary btn-aurora-glow" onClick={onEmptyAction}>Ask analyst</button>
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="compact-empty">No rows match these filters.</div>
      ) : (
        <div className="table-scroll">
          <table className="financial-table">
            <thead><tr>{columns.map((column) => (
              <th
                className={/status|compliance/i.test(column)
                  ? "align-center"
                  : /amount|spend|budget|variance|cost|revenue|total|percent|pct/i.test(column) ? "align-right" : ""}
                key={column}
              >{column.replaceAll("_", " ")}</th>
            ))}</tr></thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <tr key={row.id || index}>
                  {columns.map((column) => {
                    const value = row[column];
                    const status = /status|compliance/i.test(column);
                    const numeric = !status && (
                      typeof value === "number"
                      || /amount|spend|budget|variance|cost|revenue|total|percent|pct/i.test(column)
                    );
                    return (
                      <td className={`${numeric ? "align-right tabular" : ""} ${status ? "align-center" : ""}`} key={column}>
                        {status ? <span className="status-badge">{String(value)}</span> : formatCell(value, column)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && rows.length > 0 && <footer className="table-footer">{visibleRows.length} of {rows.length} records</footer>}
    </section>
  );
}

function PolicyList({ policies, loading, onUpload }) {
  const rows = unwrapArray(policies, ["policies", "items", "documents"]);
  if (loading) {
    return <div className="policy-list">{[0, 1, 2].map((item) => <div className="skeleton policy-skeleton" key={item} />)}</div>;
  }
  if (!rows.length) {
    return (
      <div className="compact-empty">
        <span>No policy documents are available yet.</span>
        <button className="button button-secondary btn-aurora-glow" onClick={onUpload}>Upload PDF</button>
      </div>
    );
  }
  return (
    <div className="policy-list">
      {rows.map((policy, index) => (
        <article className="policy-row" key={policy.id || policy.doc_name || index}>
          <div className="policy-icon"><ShieldAlert size={16} /></div>
          <div>
            <strong>{policy.title || policy.doc_name || policy.name || "Policy document"}</strong>
            <p>{policy.preview || policy.summary || policy.description || policy.content || "Indexed policy source available for analyst review."}</p>
            {(policy.page_count !== undefined || policy.chunk_count !== undefined) && (
              <p className="policy-meta">
                {policy.page_count ?? 0} pages · {policy.chunk_count ?? 0} chunks
              </p>
            )}
          </div>
          {policy.page_number && <span className="citation-chip">p. {policy.page_number}</span>}
        </article>
      ))}
    </div>
  );
}

export default function OverviewPanel({
  overview,
  anomalies,
  policies,
  loading,
  view = "overview",
  chatResult,
  departmentFilter,
  quarterFilter,
  queuedQuestion,
  onQueueHandled,
  onResult,
  onQuestion,
  lastQuestion,
  onInvestigate,
  onUpload,
  conversation,
  onConversationChange,
  chatBusy,
  onChatBusyChange,
  chatStatus,
  onChatStatusChange,
}) {
  const anomalyRows = unwrapArray(anomalies, ["anomalies", "alerts", "items"]);
  const policyRows = unwrapArray(policies, ["policies", "items", "documents"]);
  const kpis = normalizeKpis(overview || {}, anomalyRows);
  const simulatorDepartments = Array.isArray(overview?.departments)
    ? overview.departments.filter((department) => typeof department === "string")
    : ["Engineering", "Marketing", "Operations", "HR"];
  const simulatorOptions = simulatorDepartments.length
    ? simulatorDepartments
    : ["Engineering", "Marketing", "Operations", "HR"];
  const overviewRows = unwrapArray(overview, ["rows", "transactions", "expenses", "budgets", "records"]);
  const chartRows = unwrapArray(overview, ["chart_data", "chartData", "series"]);
  const resultRows = Array.isArray(chatResult?.sql_result) ? chatResult.sql_result : [];
  const activeRows = resultRows.length ? resultRows : chartRows;
  const activeChart = resultRows.length ? chatResult?.chart_spec : overview?.chart_spec;
  const chartDisplaySpec = resultRows.length || !activeChart
    ? activeChart
    : { ...activeChart, type: "line" };

  if (view === "policies") {
    return (
      <div className="policy-workspace">
        <section className="panel dashboard-card policy-hub-card">
          <header className="panel-heading">
            <div><p className="eyebrow">GOVERNANCE</p><h2>Policy Hub</h2></div>
            <span className="subtle-count">{policyRows.length} sources</span>
          </header>
          <PolicyList policies={policies} loading={loading} onUpload={onUpload} />
        </section>
        <ChatPanel
          onResult={onResult}
          onQuestion={onQuestion}
          queuedQuestion={queuedQuestion}
          onQueueHandled={onQueueHandled}
          conversation={conversation}
          onConversationChange={onConversationChange}
          busy={chatBusy}
          onBusyChange={onChatBusyChange}
          status={chatStatus}
          onStatusChange={onChatStatusChange}
        />
      </div>
    );
  }

  return (
    <div className="overview-grid">
      <div className="overview-main">
        <div className="overview-chat">
          <ChatPanel
            onResult={onResult}
            onQuestion={onQuestion}
            queuedQuestion={queuedQuestion}
            onQueueHandled={onQueueHandled}
            conversation={conversation}
            onConversationChange={onConversationChange}
            busy={chatBusy}
            onBusyChange={onChatBusyChange}
            status={chatStatus}
            onStatusChange={onChatStatusChange}
          />
        </div>
        <div className="overview-primary">
          <section className="kpi-strip">
            {kpis.map((item) => (
              <KpiCard
                key={item.label}
                label={item.label}
                value={item.value}
                badge={item.badge}
                status={item.status}
                variant={item.variant}
                sparkline={item.sparkline}
                progress={item.progress}
                helper={item.helper}
                remaining={item.remaining}
                loading={loading}
              />
            ))}
          </section>
          <ChartPanel
            chartSpec={chartDisplaySpec}
            sqlResult={activeRows}
            citations={chatResult?.citations}
            exceptionPeriods={anomalyRows}
            title={resultRows.length ? "Latest analyst query" : "Quarterly spend"}
            loading={loading || chatBusy}
            error={chatResult?.sql_error || ""}
            onRetry={lastQuestion ? () => onInvestigate(lastQuestion) : undefined}
            onEmptyAction={() => onInvestigate("List all departments, quarters, and total spend from the database.")}
          />
          <ExceptionQueue anomalies={anomalyRows} onInvestigate={onInvestigate} loading={loading} />
          <PolicyCheckSimulator departments={simulatorOptions} />
          <FinancialTable
            rows={overviewRows}
            departmentFilter={departmentFilter}
            quarterFilter={quarterFilter}
            loading={loading}
            onEmptyAction={() => onInvestigate("List all departments, quarters, and total spend from the database.")}
          />
          <section className="panel dashboard-card">
            <header className="panel-heading">
              <div><p className="eyebrow">GOVERNANCE</p><h2>Policy Hub</h2></div>
              <span className="subtle-count">{policyRows.length} sources</span>
            </header>
            <PolicyList policies={policies} loading={loading} onUpload={onUpload} />
          </section>
        </div>
      </div>
    </div>
  );
}
