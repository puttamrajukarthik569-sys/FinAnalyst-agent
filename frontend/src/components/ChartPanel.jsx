import { useId, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  Pie,
  PieChart,
  ReferenceArea,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, BarChart3, CircleDot, FileText, Search } from "lucide-react";

const chartModes = [
  { id: "bar", label: "Bar", icon: BarChart3 },
  { id: "line", label: "Line", icon: Activity },
  { id: "donut", label: "Donut", icon: CircleDot },
];

const seriesColors = ["#3b82f6", "#22c55e", "#ef4444", "#94a3b8", "#60a5fa"];

function isCurrencyKey(key = "") {
  return /amount|spend|budget|variance|cost|revenue|total/i.test(key);
}

function finiteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string"
    && value.trim() !== ""
    && Number.isFinite(Number(value.trim()));
}

function formatValue(value, key = "") {
  if (typeof value !== "number" || !Number.isFinite(value)) return String(value ?? "—");
  if (/percent|percentage|pct/i.test(key)) {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value)}%`;
  }
  if (isCurrencyKey(key)) {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

function FormattedValue({ value, dataKey = "" }) {
  const numeric = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(numeric)) return formatValue(value, dataKey);
  if (/percent|percentage|pct/i.test(dataKey)) {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(numeric)}%`;
  }
  if (!isCurrencyKey(dataKey)) return formatValue(numeric, dataKey);
  const parts = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).formatToParts(numeric);
  const symbol = parts.find((part) => part.type === "currency")?.value || "$";
  const sign = parts.filter((part) => part.type === "minusSign").map((part) => part.value).join("");
  const whole = parts.filter((part) => part.type === "integer" || part.type === "group").map((part) => part.value).join("");
  const cents = parts.filter((part) => part.type === "fraction").map((part) => part.value).join("");
  return <>{sign}<span className="currency-symbol">{symbol}</span>{whole}<span className="metric-cents">.{cents}</span></>;
}

function axisTickLabel(value, dataKey, step) {
  if (/percent|percentage|pct/i.test(dataKey)) {
    return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value)}%`;
  }
  if (!isCurrencyKey(dataKey)) {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
  }
  const magnitude = Math.abs(value);
  let suffix = "";
  let divisor = 1;
  if (magnitude >= 1_000_000_000) {
    suffix = "B";
    divisor = 1_000_000_000;
  } else if (magnitude >= 1_000_000) {
    suffix = "M";
    divisor = 1_000_000;
  } else if (magnitude >= 1_000) {
    suffix = "K";
    divisor = 1_000;
  }
  const scaledStep = step / divisor;
  const decimals = magnitude >= 1_000
    ? (scaledStep < 10 ? 1 : 0)
    : step < 1 ? Math.min(4, Math.max(1, Math.ceil(-Math.log10(step)) + 1)) : 0;
  const formatted = new Intl.NumberFormat("en-US", { maximumFractionDigits: decimals }).format(magnitude / divisor);
  return `${value < 0 ? "−" : ""}$${formatted}${suffix}`;
}

function CurrencyAxisTick({ x = 0, y = 0, payload, dataKey, step }) {
  const value = payload?.value;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return (
      <text x={x} y={y} textAnchor="end" fill="var(--text-muted)" fontSize={11}>
        {String(value ?? "—")}
      </text>
    );
  }
  return (
    <text x={x} y={y} textAnchor="end" fill="var(--text-secondary)" fontSize={11}>
      {axisTickLabel(value, dataKey, step)}
    </text>
  );
}

function makeAxisScale(values) {
  const finiteValues = values.filter(finiteNumber).map(Number);
  let minimum = Math.min(0, ...finiteValues);
  let maximum = Math.max(0, ...finiteValues);
  if (minimum === 0 && maximum === 0) maximum = 1;

  const roughStep = (maximum - minimum) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
  const step = factor * magnitude;
  const domainMin = minimum < 0 ? Math.floor(minimum / step) * step : 0;
  const domainMax = Math.ceil(maximum / step) * step;
  const ticks = [];
  for (let index = 0; index <= 6; index += 1) {
    const tick = Number((domainMin + step * index).toPrecision(12));
    if (tick <= domainMax + step * 1e-9) ticks.push(tick);
  }
  return { domain: [domainMin, domainMax], step, ticks: [...new Set(ticks)].sort((left, right) => left - right) };
}

function FinancialTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <p className="tooltip-label">{label}</p>
      {payload.map((item, index) => (
        <p className="tooltip-value tabular" key={index}>
          <span className="tooltip-dot" style={{ backgroundColor: item.color }} />
          {item.name}: <FormattedValue value={item.value} dataKey={item.dataKey} />
        </p>
      ))}
    </div>
  );
}

function ChartSkeleton() {
  return (
    <div className="chart-skeleton" aria-label="Loading chart">
      <div className="skeleton skeleton-chart-title" />
      <div className="skeleton-chart-bars">
        {[42, 64, 51, 82, 58, 72].map((height, index) => (
          <span className="skeleton" style={{ height: `${height}%` }} key={index} />
        ))}
      </div>
    </div>
  );
}

export default function ChartPanel({
  chartSpec,
  sqlResult,
  citations = [],
  exceptionPeriods = [],
  title = "Query results",
  loading = false,
  error = "",
  onRetry,
  onEmptyAction,
}) {
  const [mode, setMode] = useState("");
  const [search, setSearch] = useState("");
  const queryOutputRef = useRef(null);
  const gradientId = `chart-area-${useId().replace(/:/g, "")}`;
  const validRows = (items) => items.filter((row) => row && typeof row === "object" && !Array.isArray(row));
  const sqlRows = Array.isArray(sqlResult) ? validRows(sqlResult) : [];
  const chartSpecRows = Array.isArray(chartSpec?.data) ? validRows(chartSpec.data) : [];
  const containsNumericValues = (items) => items.some((row) => Object.values(row).some(finiteNumber));
  const rows = chartSpecRows.length > 0 && containsNumericValues(chartSpecRows)
    ? chartSpecRows
    : sqlRows.length > 0
      ? sqlRows
      : chartSpecRows;
  const tableRows = sqlRows.length > 0 ? sqlRows : rows;
  const sourceCitations = Array.isArray(citations)
    ? citations.filter((citation) => citation && typeof citation === "object" && !Array.isArray(citation))
    : [];
  const safeExceptionPeriods = Array.isArray(exceptionPeriods)
    ? exceptionPeriods.filter((item) => item && typeof item === "object" && !Array.isArray(item))
    : [];
  const columns = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const numericColumns = columns.filter((key) => rows.some((row) => finiteNumber(row[key])));
  const tableColumns = Array.from(new Set(tableRows.flatMap((row) => Object.keys(row))));
  const queryHasNumericValues = sqlRows.length > 0
    ? containsNumericValues(sqlRows)
    : containsNumericValues(rows);
  const dimensions = useMemo(() => {
    const category = columns.find((key) => key === chartSpec?.xKey)
      || columns.find((key) => !numericColumns.includes(key))
      || columns[0]
      || "";
    const value = numericColumns.includes(chartSpec?.yKey)
      ? chartSpec.yKey
      : numericColumns[0] || "";
    return {
      category,
      value,
    };
  }, [chartSpec?.xKey, chartSpec?.yKey, columns, numericColumns]);
  const activeMode = mode || (chartSpec?.type === "line" || chartSpec?.type === "donut" ? chartSpec.type : "bar");
  const benchmarkKey = columns.find((key) =>
    key !== dimensions.value
    && /budget|allocated|projected|forecast/i.test(key)
    && rows.some((row) => finiteNumber(row[key])));
  const numericPoints = rows
    .map((row, index) => ({ row, index, value: Number(row[dimensions.value]) }))
    .filter((point) => finiteNumber(point.row[dimensions.value]) && Number.isFinite(point.value));
  const highestPoint = numericPoints.reduce(
    (best, point) => !best || point.value > best.value ? point : best,
    null,
  );
  const lowestPoint = numericPoints.reduce(
    (best, point) => !best || point.value < best.value ? point : best,
    null,
  );
  const overBudgetPoints = benchmarkKey
    ? numericPoints.filter((point) => finiteNumber(point.row[benchmarkKey])
      && point.value > Number(point.row[benchmarkKey]))
    : [];
  const axisValues = rows.flatMap((row) => [
    row[dimensions.value],
    benchmarkKey ? row[benchmarkKey] : null,
  ]);
  const axisScale = makeAxisScale(axisValues);
  const hasNumericSeries = queryHasNumericValues && numericColumns.length > 0 && Boolean(dimensions.value);
  const exceptionCategories = new Set(safeExceptionPeriods.map((item) => {
    const explicitQuarter = item.quarter || item.period;
    if (explicitQuarter) return String(explicitQuarter);
    const description = `${item.title || ""} ${item.summary || ""}`;
    return description.match(/\bQ[1-4]\b/i)?.[0]?.toUpperCase() || "";
  }).filter(Boolean));
  const markedPoints = numericPoints.filter((point) =>
    overBudgetPoints.includes(point)
    || exceptionCategories.has(String(point.row[dimensions.category])));
  const visibleRows = useMemo(() => tableRows.filter((row) =>
    !search || Object.values(row).some((value) =>
      String(value ?? "").toLowerCase().includes(search.toLowerCase()))), [tableRows, search]);
  const scrollToQueryOutput = () => {
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    queryOutputRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
  };

  const exportCsv = () => {
    if (!tableColumns.length) return;
    const escapeCsv = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [
      tableColumns.map(escapeCsv).join(","),
      ...visibleRows.map((row) => tableColumns.map((column) => escapeCsv(row[column])).join(",")),
    ].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "finpulse-query-results.csv";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <section className="panel data-panel">
      <header className="panel-heading">
        <div>
          <p className="eyebrow">LIVE DATA</p>
          <h2>{chartSpec?.title || title}</h2>
        </div>
        <div className="chart-controls" role="group" aria-label="Chart type">
          {chartModes.map(({ id, label, icon: Icon }) => (
            <button
              className={`segmented-button ${activeMode === id ? "segmented-active" : ""}`}
              key={id}
              onClick={() => setMode(id)}
              aria-pressed={activeMode === id}
            >
              <Icon size={14} /><span>{label}</span>
            </button>
          ))}
        </div>
      </header>

      {!loading && !error && highestPoint && lowestPoint && (
        <div className="chart-summary" aria-label="Chart summary">
          <div className="chart-summary-item">
            <span className="chart-summary-label"><i className="summary-dot summary-dot-blue" />Highest {dimensions.value.replaceAll("_", " ")}</span>
            <strong className="tabular"><FormattedValue value={highestPoint.value} dataKey={dimensions.value} /></strong>
            <span className="chart-summary-period">{highestPoint.row[dimensions.category]}</span>
          </div>
          <div className="chart-summary-item">
            <span className="chart-summary-label"><i className="summary-dot summary-dot-red" />Lowest {dimensions.value.replaceAll("_", " ")}</span>
            <strong className="tabular"><FormattedValue value={lowestPoint.value} dataKey={dimensions.value} /></strong>
            <span className="chart-summary-period">{lowestPoint.row[dimensions.category]}</span>
          </div>
        </div>
      )}

      <div className="data-panel-content">
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <div className="state-banner state-error">
            <div><strong>Data unavailable</strong><p>We couldn’t load this panel.</p></div>
            {onRetry && <button className="button button-secondary" onClick={onRetry}>Retry</button>}
          </div>
        ) : rows.length === 0 ? (
          <div className="panel-empty">
            <p>No query results yet. Ask the analyst to load relevant financial data.</p>
            {onEmptyAction && <button className="button button-secondary btn-aurora-glow" onClick={onEmptyAction}>Try a sample question</button>}
          </div>
        ) : !hasNumericSeries ? (
          <div className="chart-empty-numeric">
            <div className="chart-empty-icon"><FileText size={17} /></div>
            <div>
              <strong>No numeric series to chart — inspect rows in Query Output below</strong>
              <p>Run a numeric comparison to generate a chart.</p>
            </div>
            <div className="chart-empty-actions">
              <button className="button button-secondary" onClick={scrollToQueryOutput}>
                View Query Output
              </button>
              {onEmptyAction && (
                <button className="button button-secondary btn-aurora-glow" onClick={onEmptyAction}>
                  Run numeric comparison
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="chart-stage">
            <div className="chart-meta">
              <span>{rows.length} records</span>
              <span className="tabular">{dimensions.value.replaceAll("_", " ")}</span>
            </div>
            <div className="chart-area">
              <ResponsiveContainer width="100%" height="100%">
                {activeMode === "line" ? (
                  <AreaChart data={rows} margin={{ top: 18, right: 20, left: 8, bottom: 22 }}>
                    <defs>
                      <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stopColor="#3b82f6" stopOpacity=".34" />
                        <stop offset="100%" stopColor="#3b82f6" stopOpacity=".015" />
                      </linearGradient>
                      <filter id={`${gradientId}-glow`} x="-40%" y="-40%" width="180%" height="180%">
                        <feGaussianBlur stdDeviation="3" result="blur" />
                        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
                      </filter>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border-hairline)" />
                    <XAxis dataKey={dimensions.category} tickMargin={8} tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                    <YAxis
                      type="number"
                      domain={axisScale.domain}
                      ticks={axisScale.ticks}
                      allowDataOverflow={false}
                      width={76}
                      tickMargin={8}
                      tickLine={false}
                      axisLine={false}
                      tick={<CurrencyAxisTick dataKey={dimensions.value} step={axisScale.step} />}
                    />
                    <Tooltip content={<FinancialTooltip />} />
                    {markedPoints.map(({ row, index }) => {
                      const nextCategory = rows[index + 1]?.[dimensions.category];
                      const previousCategory = rows[index - 1]?.[dimensions.category];
                      const x1 = nextCategory === undefined ? previousCategory : row[dimensions.category];
                      const x2 = nextCategory === undefined ? row[dimensions.category] : nextCategory;
                      const overBudget = benchmarkKey
                        && Number(row[dimensions.value]) > Number(row[benchmarkKey]);
                      return x1 === undefined ? null : (
                        <ReferenceArea
                          key={`exception-band-${index}`}
                          x1={x1}
                          x2={x2}
                          y1={overBudget ? Number(row[benchmarkKey]) : undefined}
                          y2={overBudget ? Number(row[dimensions.value]) : undefined}
                          fill="#ef4444"
                          fillOpacity={overBudget ? 0.14 : 0.08}
                          strokeOpacity={0}
                        />
                      );
                    })}
                    <Area
                      type="monotone"
                      dataKey={dimensions.value}
                      name="Actual"
                      stroke="#3b82f6"
                      strokeWidth={2.5}
                      fill={`url(#${gradientId})`}
                      dot={false}
                      activeDot={{ r: 5, fill: "#3b82f6", stroke: "#dbeafe", strokeWidth: 2 }}
                      style={{ filter: `url(#${gradientId}-glow)` }}
                    />
                    {benchmarkKey && (
                      <Line
                        type="monotone"
                        dataKey={benchmarkKey}
                        name={/projected|forecast/i.test(benchmarkKey) ? "Projected" : "Budget plan"}
                        stroke="#93c5fd"
                        strokeWidth={1.6}
                        strokeDasharray="6 6"
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    )}
                    {markedPoints.map(({ row, index }) => (
                      <ReferenceDot
                        key={`exception-dot-${index}`}
                        x={row[dimensions.category]}
                        y={Number(row[dimensions.value])}
                        r={4}
                        fill="#ef4444"
                        stroke="#fee2e2"
                        strokeWidth={1.5}
                      />
                    ))}
                  </AreaChart>
                ) : activeMode === "donut" ? (
                  <PieChart>
                    <Tooltip content={<FinancialTooltip />} />
                    <Pie
                      data={rows}
                      dataKey={dimensions.value}
                      nameKey={dimensions.category}
                      innerRadius="58%"
                      outerRadius="82%"
                      paddingAngle={2}
                      stroke="var(--bg-canvas)"
                    >
                      {rows.map((row, index) => (
                        <Cell key={row[dimensions.category] ?? index} fill={seriesColors[index % seriesColors.length]} />
                      ))}
                    </Pie>
                  </PieChart>
                ) : (
                  <BarChart data={rows} margin={{ top: 18, right: 20, left: 8, bottom: 22 }}>
                    <CartesianGrid vertical={false} stroke="var(--border-hairline)" />
                    <XAxis dataKey={dimensions.category} tickMargin={8} tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
                    <YAxis
                      type="number"
                      domain={axisScale.domain}
                      ticks={axisScale.ticks}
                      allowDataOverflow={false}
                      width={76}
                      tickMargin={8}
                      tickLine={false}
                      axisLine={false}
                      tick={<CurrencyAxisTick dataKey={dimensions.value} step={axisScale.step} />}
                    />
                    <Tooltip content={<FinancialTooltip />} />
                    <Bar dataKey={dimensions.value} fill="var(--accent-primary)" radius={[4, 4, 0, 0]} maxBarSize={38} />
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {!loading && !error && tableRows.length > 0 && (
        <div className="result-table-wrap" ref={queryOutputRef}>
          <div className="result-table-heading">
            <div>
              <p className="eyebrow">QUERY OUTPUT</p>
              <strong>{visibleRows.length} rows</strong>
            </div>
            <div className="table-actions">
              <label className="table-search">
                <Search size={14} />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter rows" />
              </label>
              <button className="button button-secondary export-button" onClick={exportCsv}>
                Export CSV
              </button>
            </div>
          </div>
          <div className="table-scroll result-table-scroll">
            <table className="financial-table">
              <thead>
                <tr>{tableColumns.map((column) => (
                  <th className={isCurrencyKey(column) ? "align-right" : ""} key={column}>
                    {column.replaceAll("_", " ")}
                  </th>
                ))}</tr>
              </thead>
              <tbody>
                {visibleRows.map((row, index) => (
                  <tr key={row.id || index}>
                    {tableColumns.map((column) => {
                      const value = row[column];
                      return (
                        <td className={`${typeof value === "number" || isCurrencyKey(column) ? "align-right tabular" : ""}`} key={column}>
                          <FormattedValue value={value} dataKey={column} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {sourceCitations.length > 0 && (
        <footer className="citation-footer">
          {sourceCitations.slice(0, 3).map((citation, index) => (
            <span className="citation-chip" key={`${citation.doc_name}-${citation.page_number}-${index}`}>
              <FileText size={12} /> {citation.doc_name} · p.{citation.page_number}
            </span>
          ))}
        </footer>
      )}
    </section>
  );
}
