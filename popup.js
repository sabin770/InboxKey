const scanButton = document.getElementById("scan");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");

function setStatus(message) {
  statusEl.textContent = message;
}

function getToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      const err = chrome.runtime.lastError;
      if (err || !token) {
        reject(new Error(err?.message || "Google authorization was not completed."));
      } else {
        resolve(token);
      }
    });
  });
}

async function gmailGet(path, token) {
  const response = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/${path}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Gmail API error (${response.status}): ${body.slice(0, 240)}`);
  }
  return response.json();
}

function decodeBody(data) {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

function collectText(part, chunks) {
  if (!part) return;
  if (part.mimeType === "text/plain" && part.body?.data) {
    chunks.push(decodeBody(part.body.data));
  }
  if (part.parts) part.parts.forEach((p) => collectText(p, chunks));
}

function header(headers, name) {
  return (
    headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || ""
  );
}

function extractCode(text) {
  const clean = text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ");
  const patterns = [
    /(?:verification|verify|security|one[- ]time|otp|login|confirmation|passcode|authentication)[^\d]{0,55}(\d{4,8})/i,
    /(\d{4,8})[^\d]{0,45}(?:is your|as your|your)\s+(?:verification|security|one[- ]time|login)?\s*(?:code|otp|passcode)/i,
    /\b(\d{6})\b/,
  ];
  for (const pattern of patterns) {
    const match = clean.match(pattern);
    if (match) return match[1];
  }
  return null;
}

function formatDate(internalDate) {
  if (!internalDate) return "";
  const date = new Date(Number(internalDate));
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}

function render(items, totalCount, foundCount) {
  resultsEl.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No likely verification codes found in recent emails.";
    resultsEl.append(empty);
    setStatus(`Checked ${totalCount} recent email${totalCount === 1 ? "" : "s"} · 0 codes found.`);
    return;
  }
  setStatus(`Checked ${totalCount} recent email${totalCount === 1 ? "" : "s"} · ${foundCount} possible code${foundCount === 1 ? "" : "s"} found.`);
  for (const item of items) {
    const card = document.createElement("article");
    card.className = "item";
    const top = document.createElement("div");
    top.className = "top";
    const sender = document.createElement("div");
    sender.className = "sender";
    sender.textContent = item.from || "Unknown sender";
    const when = document.createElement("div");
    when.className = "when";
    when.textContent = item.date;
    top.append(sender, when);
    const subject = document.createElement("div");
    subject.className = "subject";
    subject.textContent = item.subject || "(No subject)";
    const row = document.createElement("div");
    row.className = "code-row";
    const code = document.createElement("div");
    code.className = "code";
    code.textContent = item.code;
    const copy = document.createElement("button");
    copy.className = "copy";
    copy.textContent = "Copy";
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(item.code);
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy"), 1100);
    });
    row.append(code, copy);
    card.append(top, subject, row);
    resultsEl.append(card);
  }
}

async function scan() {
  scanButton.disabled = true;
  resultsEl.replaceChildren();
  setStatus("Connecting securely to Gmail…");
  try {
    const token = await getToken(true);
    const { items, count } = await scanGmail();
    render(items, count, items.length);
  } catch (error) {
    setStatus(error.message || "Something went wrong while checking Gmail.");
  } finally {
    scanButton.disabled = false;
  }
}

async function scanGmail() {
  const token = await getToken(true);
  const list = await gmailGet("messages?maxResults=30&q=newer_than%3A7d", token);
  const messages = list.messages || [];
  const found = [];
  for (const message of messages) {
    const data = await gmailGet(
      `messages/${encodeURIComponent(message.id)}?format=full`,
      token
    );
    const headers = data.payload?.headers || [];
    const chunks = [];
    collectText(data.payload, chunks);
    let body = chunks.join("\n");
    if (!body && data.snippet) body = data.snippet;
    const code = extractCode(
      `${header(headers, "subject")}\n${body}\n${data.snippet || ""}`
    );
    if (code) {
      found.push({
        code,
        from: header(headers, "from"),
        subject: header(headers, "subject"),
        date: formatDate(data.internalDate),
      });
    }
  }
  return { items: found, count: messages.length };
}

scanButton.addEventListener("click", scan);