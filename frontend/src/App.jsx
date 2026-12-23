import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Moon, Sun, Upload } from "lucide-react";
import { fetchDashboardData } from "./api";
import ChatPanel from "./components/ChatPanel";
import ChartPanel from "./components/ChartPanel";
import OverviewPanel from "./components/OverviewPanel";
import Sidebar from "./components/Sidebar";
import UploadModal from "./components/UploadModal";

const pageTitles = {
  overview: "Overview",
  workspace: "Analyst Workspace",
  policies: "Policy Hub",
};

function Workspace({
  result,
  onResult,
  queuedQuestion,
  onQueueHandled,
  onQuestion,
  onInvestigate,
  lastQuestion,
  conversation,
  onConversationChange,
  chatBusy,
  onChatBusyChange,
  chatStatus,
  onChatStatusChange,
}) {
  return (
    <div className="workspace-grid">
      <ChatPanel
        onResult={onResult}
        queuedQuestion={queuedQuestion}
        onQueueHandled={onQueueHandled}
        onQuestion={onQuestion}
        conversation={conversation}
        onConversationChange={onConversationChange}
        busy={chatBusy}
        onBusyChange={onChatBusyChange}
        status={chatStatus}
        onStatusChange={onChatStatusChange}
      />
      <div className="workspace-results">
        <ChartPanel
          chartSpec={result.chart_spec}
          sqlResult={result.sql_result}
          citations={result.citations}
          title="Query results"
          error={result.sql_error}
          loading={chatBusy}
          onRetry={lastQuestion ? () => onInvestigate(lastQuestion) : undefined}
          onEmptyAction={() => onInvestigate("Compare quarterly budgets by department.")}
        />
      </div>
    </div>
  );
}

export default function App() {
  const [light, setLight] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [page, setPage] = useState("overview");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [quarterFilter, setQuarterFilter] = useState("all");
  const [queuedQuestion, setQueuedQuestion] = useState("");
  const [lastQuestion, setLastQuestion] = useState("");
  const [chatConversation, setChatConversation] = useState([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatStatus, setChatStatus] = useState("");
  const [result, setResult] = useState({
    chart_spec: null,
    sql_result: [],
    citations: [],
    sql_error: "",
  });
  const [dashboard, setDashboard] = useState({ status: "loading" });

  const loadDashboard = useCallback(async () => {
    setDashboard((current) => ({ ...current, status: "loading" }));
    const response = await fetchDashboardData({
      department: departmentFilter === "all" ? undefined : departmentFilter,
      quarter: quarterFilter === "all" ? undefined : quarterFilter,
    });
    if (response.available) {
      setDashboard({ status: "ready", data: response });
    } else {
      setDashboard({ status: response.failed ? "error" : "unavailable" });
    }
  }, [departmentFilter, quarterFilter]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const activePage = dashboard.status === "loading"
    ? page
    : dashboard.status === "ready"
      ? page
      : "workspace";
  const handleResult = useCallback((response) => {
    setResult({
      chart_spec: response?.chart_spec ?? null,
      sql_result: Array.isArray(response?.sql_result) ? response.sql_result : [],
      citations: Array.isArray(response?.citations) ? response.citations : [],
      sql_error: response?.sql_error || "",
    });
  }, []);
  const handleQuestion = useCallback((question) => {
    setLastQuestion(question);
  }, []);
  const handleInvestigate = useCallback((question) => {
    setPage("workspace");
    setQueuedQuestion(question);
  }, []);
  const handleQueueHandled = useCallback(() => {
    setQueuedQuestion("");
  }, []);
  const toggleTheme = useCallback(() => setLight((current) => !current), []);
  const departmentOptions = Array.isArray(dashboard.data?.overview?.departments)
    && dashboard.data.overview.departments.length > 0
    ? dashboard.data.overview.departments
    : ["Engineering", "Marketing", "Operations", "HR"];
  const quarterOptions = Array.isArray(dashboard.data?.overview?.quarters)
    && dashboard.data.overview.quarters.length > 0
    ? dashboard.data.overview.quarters
    : ["Q1", "Q2", "Q3", "Q4"];

  return (
    <main className={`app-shell ${light ? "theme-light" : "theme-dark"} ${collapsed ? "shell-collapsed" : ""}`}>
      <Sidebar
        activePage={activePage}
        collapsed={collapsed}
        light={light}
        onNavigate={setPage}
        onToggleCollapsed={() => setCollapsed((current) => !current)}
        onToggleTheme={toggleTheme}
      />

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-title">
            <p className="eyebrow">FINPULSE / FINANCE</p>
            <h1>{pageTitles[activePage]}</h1>
          </div>
          <div className="topbar-controls">
            <label className="filter-control">
              <span>Department</span>
              <select value={departmentFilter} onChange={(event) => setDepartmentFilter(event.target.value)}>
                <option value="all">All departments</option>
                {departmentOptions.map((item) => <option value={item} key={item}>{item}</option>)}
              </select>
              <ChevronDown size={13} />
            </label>
            <label className="filter-control">
              <span>Period</span>
              <select value={quarterFilter} onChange={(event) => setQuarterFilter(event.target.value)}>
                <option value="all">All quarters</option>
                {quarterOptions.map((item) => <option value={item} key={item}>{item}</option>)}
              </select>
              <ChevronDown size={13} />
            </label>
            <div className="topbar-actions">
              <button className="button button-secondary topbar-upload btn-aurora-glow" onClick={() => setUploadOpen(true)}>
                <Upload size={15} /> <span>Upload PDF</span>
              </button>
              <button className="icon-button theme-toggle" onClick={toggleTheme} title="Toggle theme" aria-label="Toggle theme">
                {light ? <Moon size={16} /> : <Sun size={16} />}
              </button>
            </div>
          </div>
        </header>

        <div className="main-scroll">
          {dashboard.status === "error" && (
            <div className="integration-notice integration-error" role="status">
              <span>Overview feeds could not be reached. Analyst Workspace is available.</span>
              <button className="button button-secondary" onClick={() => void loadDashboard()}>Retry feeds</button>
            </div>
          )}
          {dashboard.status === "unavailable" && (
            <div className="integration-notice">
              Live overview feeds are not enabled yet. Continue in Analyst Workspace.
            </div>
          )}

          {(activePage === "overview" || activePage === "policies") && (
            <OverviewPanel
              overview={dashboard.data?.overview}
              anomalies={dashboard.data?.anomalies}
              policies={dashboard.data?.policies}
              loading={dashboard.status === "loading"}
              view={activePage}
              chatResult={result}
              departmentFilter={departmentFilter}
              quarterFilter={quarterFilter}
              queuedQuestion={queuedQuestion}
              onQueueHandled={handleQueueHandled}
              onResult={handleResult}
              onQuestion={handleQuestion}
              onInvestigate={handleInvestigate}
              lastQuestion={lastQuestion}
              onUpload={() => setUploadOpen(true)}
              conversation={chatConversation}
              onConversationChange={setChatConversation}
              chatBusy={chatBusy}
              onChatBusyChange={setChatBusy}
              chatStatus={chatStatus}
              onChatStatusChange={setChatStatus}
            />
          )}

          {activePage === "workspace" && (
            <Workspace
              result={result}
              onResult={handleResult}
              queuedQuestion={queuedQuestion}
              onQueueHandled={handleQueueHandled}
              onQuestion={handleQuestion}
              onInvestigate={handleInvestigate}
              lastQuestion={lastQuestion}
              conversation={chatConversation}
              onConversationChange={setChatConversation}
              chatBusy={chatBusy}
              onChatBusyChange={setChatBusy}
              chatStatus={chatStatus}
              onChatStatusChange={setChatStatus}
            />
          )}
        </div>
      </div>

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => {
          setUploadOpen(false);
          void loadDashboard();
        }}
      />
    </main>
  );
}
