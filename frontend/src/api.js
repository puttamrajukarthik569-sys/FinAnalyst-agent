const API_BASE = (import.meta.env.VITE_API_URL || "https://finpulse-backend-pghf.onrender.com")
  .trim()
  .replace(/\/+$/, "");

function hasPayload(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (!value || typeof value !== "object") return value !== null && value !== undefined;
  return Object.values(value).some((item) => hasPayload(item));
}

async function fetchOptional(path, params = {}) {
  try {
    const url = new URL(`${API_BASE}${path}`);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, value);
      }
    });
    const response = await fetch(url);
    if (response.status === 404 || response.status === 204) {
      return { data: null, available: false, failed: false };
    }
    if (!response.ok) {
      return { data: null, available: false, failed: true };
    }
    const data = await response.json();
    return {
      data,
      available: hasPayload(data),
      failed: false,
    };
  } catch {
    return { data: null, available: false, failed: true };
  }
}

export async function fetchDashboardData({ department, quarter } = {}) {
  const [overview, anomalies, policies] = await Promise.all([
    fetchOptional("/api/overview", { department, quarter }),
    fetchOptional("/api/anomalies"),
    fetchOptional("/api/policies"),
  ]);
  return {
    available: overview.available && anomalies.available && policies.available,
    failed: overview.failed || anomalies.failed || policies.failed,
    overview: overview.data,
    anomalies: anomalies.data,
    policies: policies.data,
  };
}

export async function streamChat(question, onEvent) {
  const response = await fetch(`${API_BASE}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Chat request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() || "";

    for (const block of blocks) {
      const eventLine = block.split("\n").find((line) => line.startsWith("event: "));
      const dataLine = block.split("\n").find((line) => line.startsWith("data: "));
      if (!eventLine || !dataLine) continue;
      try {
        onEvent({
          type: eventLine.slice(7),
          data: JSON.parse(dataLine.slice(6)),
        });
      } catch {
        onEvent({ type: eventLine.slice(7), data: {} });
      }
    }
    if (done) break;
  }
}

export async function uploadPdf(file, onProgress) {
  const form = new FormData();
  form.append("file", file);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", `${API_BASE}/upload`);

  return new Promise((resolve, reject) => {
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress?.(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error("Upload response could not be read."));
        }
      } else {
        let message = "Upload failed. Try again.";
        try {
          const payload = JSON.parse(xhr.responseText);
          if (typeof payload.detail === "string") message = payload.detail;
        } catch {
          message = "Upload failed. Try again.";
        }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.send(form);
  });
}
