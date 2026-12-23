import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  LoaderCircle,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { streamChat } from "../api";

const starterPrompts = [
  "Why did Q3 Marketing exceed budget and did it violate policy?",
  "Compare quarterly budgets by department.",
  "What caused the Q4 Engineering cloud spike?",
];

function assistantText(content) {
  if (typeof content === "string") return content;
  return content?.final_answer || content?.error || "No response was returned.";
}

function citationFilename(citation) {
  const source = citation.source_file || citation.doc_name || citation.filename || "";
  const filename = String(source)
    .normalize("NFKC")
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop();
  return filename ? filename.replace(/\s+/g, " ") : "";
}

function citationSource(citation) {
  return citationFilename(citation).toLocaleLowerCase();
}

function citationPage(citation) {
  const page = String(citation.page_number ?? citation.page ?? "").trim().replace(/^p(?:age)?[.\s]*/i, "");
  const numericPage = Number(page);
  return page && Number.isInteger(numericPage) ? String(numericPage) : page.toLocaleLowerCase();
}

function uniqueCitations(citations) {
  const seen = new Set();
  return citations.filter((citation) => {
    const source = citationSource(citation);
    const page = citationPage(citation);
    if (!source || !page) return true;
    const key = `${source}\u0000${page}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export default function ChatPanel({
  onResult,
  onQuestion,
  queuedQuestion,
  onQueueHandled,
  conversation,
  onConversationChange,
  busy: sharedBusy,
  onBusyChange,
  status: sharedStatus,
  onStatusChange,
}) {
  const [question, setQuestion] = useState("");
  const [localMessages, setLocalMessages] = useState([]);
  const [localBusy, setLocalBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState("");
  const [expanded, setExpanded] = useState({});
  const [copyFeedback, setCopyFeedback] = useState({});
  const [selectedCitation, setSelectedCitation] = useState(null);
  const messages = Array.isArray(conversation) ? conversation : localMessages;
  const setMessages = onConversationChange ?? setLocalMessages;
  const busy = sharedBusy ?? localBusy;
  const setBusy = onBusyChange ?? setLocalBusy;
  const status = sharedStatus ?? localStatus;
  const setStatus = onStatusChange ?? setLocalStatus;

  const copySql = async (sql, messageIndex) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(sql);
      setCopyFeedback((current) => ({ ...current, [messageIndex]: "copied" }));
    } catch {
      setCopyFeedback((current) => ({ ...current, [messageIndex]: "unavailable" }));
    }
  };

  const submit = useCallback(async (prompt = question) => {
    const text = (prompt || "").trim();
    if (!text || busy) return;
    setQuestion("");
    setBusy(true);
    onQuestion?.(text);
    setStatus("Reviewing financial data…");
    setMessages((current) => [...current, { role: "user", content: text }]);

    try {
      let receivedAnswer = false;
      await streamChat(text, (event) => {
        if (event.type === "status") {
          setStatus(event.data?.message || "Analyzing…");
        }
        if (event.type === "error") {
          throw new Error("The analyst request failed.");
        }
        if (event.type === "answer") {
          receivedAnswer = true;
          const payload = event.data || {};
          setMessages((current) => [...current, { role: "assistant", content: payload }]);
          onResult?.(payload);
          setStatus("");
        }
      });
      if (!receivedAnswer) throw new Error("The analyst returned no answer.");
    } catch {
      onResult?.({ sql_error: "The analyst request failed or returned no answer." });
      setMessages((current) => [
        ...current,
        {
          role: "error",
          content: "FinPulse could not complete that request. Check the connection and retry.",
          question: text,
        },
      ]);
      setStatus("");
    } finally {
      setBusy(false);
    }
  }, [busy, onQuestion, onResult, question, setBusy, setMessages, setStatus]);

  useEffect(() => {
    if (!queuedQuestion || busy) return;
    void submit(queuedQuestion);
    onQueueHandled?.();
  }, [busy, onQueueHandled, queuedQuestion, submit]);

  const toggle = (key) => setExpanded((current) => ({ ...current, [key]: !current[key] }));

  return (
    <section className="chat-panel panel">
      <header className="chat-header">
        <div className="chat-title-group">
          <div className="chat-avatar"><Sparkles size={16} /></div>
          <div>
            <p className="eyebrow">AI ANALYST</p>
            <h2>Financial workspace</h2>
          </div>
        </div>
        <span className="connection-label"><span className="status-dot" /> Connected</span>
      </header>

      <div className="chat-scroll">
        {messages.length === 0 && (
          <div className="chat-empty">
            <div className="empty-icon"><Sparkles size={18} /></div>
            <h3>What would you like to understand?</h3>
            <p>Ask a question about spending, budgets, or policy.</p>
            <div className="prompt-list">
              {starterPrompts.map((prompt) => (
                <button key={prompt} className="prompt-chip" onClick={() => void submit(prompt)}>
                  <span>{prompt}</span>
                  <span aria-hidden="true">↗</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="message-list">
          {messages.map((message, index) => {
            if (!message || typeof message !== "object") return null;
            if (message.role === "user") {
              return (
                <div className="message-row message-row-user" key={index}>
                  <div className="user-message">{message.content}</div>
                </div>
              );
            }
            if (message.role === "error") {
              return (
                <div className="message-error" key={index}>
                  <span>{message.content}</span>
                  <button className="button button-secondary" onClick={() => void submit(message.question)}>Retry</button>
                </div>
              );
            }

            const content = message.content || {};
            const rawTrace = Array.isArray(content.trace)
              ? content.trace
              : Array.isArray(content.steps)
                ? content.steps
                : [];
            const trace = rawTrace.filter((step) => step !== null && step !== undefined);
            const citations = Array.isArray(content.citations)
              ? uniqueCitations(content.citations.filter((citation) => citation && typeof citation === "object"))
              : [];
            const executionTime = content.sql_execution_ms
              ?? content.execution_time_ms
              ?? content.latency_ms;
            const sqlError = typeof content.sql_error === "string" ? content.sql_error : "";
            const guardrailBlocked = /guardrail|unsafe|read[- ]only|only select|single[- ]statement|multi[- ]statement|multiple statements|blocked|not allowed|validation/i.test(sqlError);
            const guardrailStatus = !sqlError
              ? "Guardrail Verified · Single-Statement Read-Only"
              : guardrailBlocked
                ? "Guardrail Blocked · Read-Only"
                : "SQL Execution Failed";
            const guardrailStatusClass = !sqlError
              ? ""
              : guardrailBlocked
                ? "inspector-guardrail-blocked"
                : "inspector-guardrail-error";
            return (
              <article className="assistant-message" key={index}>
                {trace.length > 0 && (
                  <div className="trace-block">
                    <button className="trace-toggle" onClick={() => toggle(`trace-${index}`)}>
                      <ChevronDown size={14} className={expanded[`trace-${index}`] ? "rotated" : ""} />
                      Analysis steps
                      <span className="trace-count">{trace.length}</span>
                    </button>
                    {expanded[`trace-${index}`] && (
                      <div className="trace-chips">
                        {trace.map((step, stepIndex) => (
                          <span className="trace-chip" key={stepIndex}>
                            {typeof step === "string" ? step : step.name || step.step || "Analysis"}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="markdown-answer">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {assistantText(content)}
                  </ReactMarkdown>
                </div>
                <div className="message-actions">
                  {content.sql_query && (
                    <button className="detail-chip" onClick={() => toggle(`sql-${index}`)}>
                      <ChevronDown size={13} className={expanded[`sql-${index}`] ? "rotated" : ""} />
                      {expanded[`sql-${index}`] ? "Hide SQL" : "Show SQL"}
                    </button>
                  )}
                  {citations.map((citation, citationIndex) => (
                    <button
                      className="citation-chip citation-button"
                      key={citationIndex}
                      onClick={() => setSelectedCitation(citation)}
                      aria-expanded={selectedCitation === citation}
                      aria-label={`View ${citationFilename(citation) || "policy source"}, page ${citation.page_number ?? citation.page ?? "unknown"}`}
                    >
                      <FileText size={12} /> {citationFilename(citation) || "Policy source"} · p.{citation.page_number ?? citation.page ?? "?"}
                    </button>
                  ))}
                </div>
                {expanded[`sql-${index}`] && content.sql_query && (
                  <aside className="sql-inspector" aria-label="SQL and guardrail inspector">
                    <header className="inspector-heading">
                      <div><p className="eyebrow">QUERY INSPECTOR</p><span>PostgreSQL · read-only</span></div>
                      <button
                        className="inspector-copy"
                        onClick={() => void copySql(String(content.sql_query), index)}
                        aria-label="Copy SQL query"
                      >
                        {copyFeedback[index] === "copied" ? <Check size={13} /> : <Copy size={13} />}
                        {copyFeedback[index] === "copied" ? "Copied" : "Copy SQL"}
                      </button>
                    </header>
                    <div className="inspector-metadata">
                      <span className="inspector-pill">
                        Execution Time
                        <strong title="Server-reported end-to-end /chat processing time">
                          {executionTime !== null
                            && executionTime !== undefined
                            && executionTime !== ""
                            && Number.isFinite(Number(executionTime))
                            ? `${Number(executionTime).toFixed(2)} ms`
                            : "Not reported"}
                        </strong>
                      </span>
                      <span className="inspector-pill">
                        Row Count
                        <strong>{Array.isArray(content.sql_result) ? content.sql_result.length : 0}</strong>
                      </span>
                      <span className={`inspector-pill inspector-guardrail ${guardrailStatusClass}`}>
                        <ShieldCheck size={13} />
                        {guardrailStatus}
                      </span>
                    </div>
                    <pre className="sql-code"><code>{String(content.sql_query)}</code></pre>
                    {copyFeedback[index] === "unavailable" && (
                      <p className="inspector-copy-error" role="status">Clipboard access failed. Select and copy the query manually.</p>
                    )}
                    {sqlError && <p className="inspector-copy-error" role="status">{sqlError}</p>}
                  </aside>
                )}
              </article>
            );
          })}
          {busy && (
            <div className="assistant-thinking" role="status" aria-live="polite">
              <LoaderCircle size={15} className="spin" />
              <span>{status || "Analyzing…"}</span>
            </div>
          )}
        </div>
      </div>

      <form
        className="chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about your financial data…"
          aria-label="Ask the financial analyst"
        />
        <button className="button button-primary btn-aurora-glow send-button" type="submit" disabled={busy || !question.trim()} aria-label="Send question">
          <Send size={15} />
        </button>
      </form>
      <p className="chat-footnote">AI-generated analysis. Verify material decisions against source records.</p>
      {selectedCitation && (
        <aside className="citation-evidence-drawer" role="dialog" aria-modal="false" aria-label="Policy citation evidence">
          <header className="citation-drawer-heading">
            <div>
              <p className="eyebrow">SOURCE EVIDENCE</p>
              <strong>Policy citation</strong>
            </div>
            <button className="icon-button" onClick={() => setSelectedCitation(null)} aria-label="Close policy evidence">
              <X size={15} />
            </button>
          </header>
          <dl className="citation-drawer-meta">
            <div><dt>Source</dt><dd>{citationFilename(selectedCitation) || "Unknown document"}</dd></div>
            <div><dt>Page</dt><dd>{selectedCitation.page_number ?? selectedCitation.page ?? "—"}</dd></div>
          </dl>
          <div className="citation-clause">
            {typeof (selectedCitation.content ?? selectedCitation.snippet ?? selectedCitation.text) === "string"
              && (selectedCitation.content ?? selectedCitation.snippet ?? selectedCitation.text).length
              ? (selectedCitation.content ?? selectedCitation.snippet ?? selectedCitation.text)
              : "The response included this citation without clause text."}
          </div>
        </aside>
      )}
    </section>
  );
}
