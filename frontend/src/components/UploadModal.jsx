import { useEffect, useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { uploadPdf } from "../api";

export default function UploadModal({ open, onClose, onUploaded }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastFile, setLastFile] = useState(null);

  useEffect(() => {
    if (!open) return;
    setProgress(0);
    setStatus("");
    setError("");
    setLastFile(null);
  }, [open]);

  if (!open) return null;

  const upload = async (file) => {
    if (!file || !file.name.toLowerCase().endsWith(".pdf")) {
      setLastFile(null);
      setError("Choose a PDF document to continue.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setLastFile(null);
      setError("Choose a PDF smaller than 25 MB.");
      return;
    }
    setLastFile(file);
    setError("");
    setProgress(0);
    setStatus("Uploading and indexing document…");
    setBusy(true);
    try {
      const result = await uploadPdf(file, setProgress);
      setStatus(Number.isFinite(result?.chunks) ? `${result.chunks} sections indexed.` : "Document indexed.");
      onUploaded?.(result);
    } catch (uploadError) {
      setError(uploadError.message || "Upload failed. Try again.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onClose();
    }}>
      <section className="upload-modal panel" role="dialog" aria-modal="true" aria-labelledby="upload-title">
        <header className="modal-header">
          <div className="modal-title-mark"><FileText size={17} /></div>
          <div>
            <p className="eyebrow">KNOWLEDGE BASE</p>
            <h2 id="upload-title">Upload a policy or report</h2>
          </div>
          <button className="icon-button modal-close" onClick={onClose} disabled={busy} aria-label="Close upload dialog">
            <X size={17} />
          </button>
        </header>

        <button
          type="button"
          className={`upload-dropzone ${dragging ? "upload-dropzone-active" : ""}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void upload(event.dataTransfer.files[0]);
          }}
          disabled={busy}
        >
          <span className="upload-icon"><Upload size={19} /></span>
          <strong>Drop a PDF here, or browse files</strong>
          <span>PDF documents up to 25 MB</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="visually-hidden"
          onChange={(event) => {
            void upload(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        {progress > 0 && (
          <div className="upload-progress">
            <div style={{ width: `${progress}%` }} />
          </div>
        )}
        {status && <p className="upload-status">{status}</p>}
        {error && (
          <div className="state-banner state-warning">
            <span>{error}</span>
            {lastFile && <button className="button button-secondary" onClick={() => void upload(lastFile)}>Retry</button>}
          </div>
        )}
      </section>
    </div>
  );
}
