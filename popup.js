const MAX_MESSAGES = 25;
const QUERY = "newer_than:1d";
const FRESH_MS = 10 * 60 * 1000;       // codes older than this are marked "older"
const AUTO_REFRESH_MS = 30 * 1000;     // refresh on open if the saved scan is older

// storage.session keeps results while the browser is open, and clears them
// when it closes. Falls back to local storage on very old browsers.
const session = chrome.storage.session || chrome.storage.local;

const scanButton = document.getElementById("scan");
const scanLabel = document.getElementById("scan-label");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const clearButton = document.getElementById("clear");
const themeToggle = document.getElementById("theme-toggle");

/* ---------- theme (light/dark) ---------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.setAttribute(
    "aria-label",
    theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
  );
}

async function initTheme() {
  const { theme } = await chrome.storage.local.get("theme");
  const systemDefault = window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
  applyTheme(theme || systemDefault);
}

themeToggle.addEventListener("click", async () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  await chrome.storage.local.set({ theme: next });
});

initTheme();

const COPY_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';
const CHECK_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="tick" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const OPEN_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6"/><path d="m20 4-9 9"/><path d="M18 13v6H5V6h6"/></svg>';

let state = null; // { items, checked, scannedAt }

/* ---------- helpers ---------- */

function setStatus(message) {
  statusEl.textContent = message;
}

function relTime(ms) {
  if (!ms) return "";
  const diff = Date.now() - ms;
  if (diff < 45 * 1000) return "Just now";
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
}

function senderName(from) {
  const name = (from || "").replace(/<[^>]*>/, "").replace(/"/g, "").trim();
  return name || (from || "").replace(/[<>]/g, "") || "Unknown sender";
}

/* ---------- auth (handled by background.js) ---------- */

async function getToken(interactive) {
  const { auth } = await session.get("auth");
  if (auth && auth.expiresAt > Date.now() + 60 * 1000) return auth.token;
  const res = await chrome.runtime.sendMessage({ type: "auth", interactive });
  if (!res?.ok) throw new Error(res?.error || "Google authorization was not completed.");
  return res.token;
}

/* ---------- Gmail ---------- */

async function gmailGet(path, token) {
  const response = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/${path}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!response.ok) {
    const body = await response.text();
    const err = new Error(`Gmail API error (${response.status}): ${body.slice(0, 240)}`);
    err.status = response.status;
    throw err;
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

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/gi, '"');
}

// Many verification emails are HTML-only (no text/plain part at all), so we read
// text/html too, stripped of tags, instead of relying on Gmail's short snippet.
function collectText(part, chunks) {
  if (!part) return;
  if (part.mimeType === "text/plain" && part.body?.data) {
    chunks.push(decodeBody(part.body.data));
  } else if (part.mimeType === "text/html" && part.body?.data) {
    chunks.push(stripHtml(decodeBody(part.body.data)));
  }
  if (part.parts) part.parts.forEach((p) => collectText(p, chunks));
}

function header(headers, name) {
  return (
    headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || ""
  );
}

// A candidate token already matches [A-Za-z0-9]{4,8}; only require it to contain
// a digit so we don't pick up ordinary words ("code", "your", "please", ...) that
// happen to be 4-8 letters long. This also naturally accepts purely numeric codes.
function looksLikeCode(candidate) {
  return /\d/.test(candidate) && !/^(?:19|20)\d{2}$/.test(candidate); // skip bare years
}

// Scans forward from a keyword match for the first alphanumeric token that
// looks like a code, skipping filler words ("is", "your", "code", "on your
// device", ...) in between. radius needs to be generous: real emails often put
// several filler words between the keyword and the actual code.
function codeNear(text, keywordRegex, radius = 100) {
  const m = keywordRegex.exec(text);
  if (!m) return null;
  const start = m.index + m[0].length;
  const window = text.slice(start, start + radius);
  const tokenRe = /\b[A-Za-z0-9]{4,8}\b/g;
  let tok;
  while ((tok = tokenRe.exec(window))) {
    if (looksLikeCode(tok[0])) return tok[0].toUpperCase();
  }
  return null;
}

function extractCode(text) {
  const clean = text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ");

  // 1) a code shortly after a context keyword ("verification code is 7BCED4")
  const afterKeyword = codeNear(
    clean,
    /(?:verification|verify|security|one[- ]time|otp|sign[- ]?in|log[- ]?in|access|temporary|confirmation|passcode|authentication)/i
  );
  if (afterKeyword) return afterKeyword;

  // 2) "code/otp/passcode/pin is/:/= XXXXXX"
  const afterCodeIs = codeNear(clean, /\b(?:code|otp|passcode|pin)\b\s*(?:is|:|=)?\s*/i);
  if (afterCodeIs) return afterCodeIs;

  // 3) code appears BEFORE the keyword ("7BCED4 is your security code")
  const beforeMatch = clean.match(
    /\b([A-Za-z0-9]{4,8})\b[^\n]{0,60}?(?:is your|as your|your)\s+(?:verification|security|one[- ]time|sign[- ]?in|log[- ]?in)?\s*(?:code|otp|passcode|pin)/i
  );
  if (beforeMatch && looksLikeCode(beforeMatch[1])) {
    return beforeMatch[1].toUpperCase();
  }

  // 4) fallback: a bare 6-digit number anywhere, for emails with no context words
  const bare = clean.match(/\b(\d{6})\b/);
  if (bare) return bare[1];

  return null;
}

async function scanGmail(token) {
  const list = await gmailGet(
    `messages?maxResults=${MAX_MESSAGES}&q=${encodeURIComponent(QUERY)}`,
    token
  );
  const messages = list.messages || [];

  // fetch all messages in parallel (much faster than one at a time)
  const full = await Promise.all(
    messages.map((m) =>
      gmailGet(`messages/${encodeURIComponent(m.id)}?format=full`, token)
    )
  );

  const items = [];
  const seen = new Set();
  for (const data of full) {
    const headers = data.payload?.headers || [];
    const chunks = [];
    collectText(data.payload, chunks);
    let body = chunks.join("\n");
    if (!body && data.snippet) body = data.snippet;
    const subject = header(headers, "subject");
    const code = extractCode(`${subject}\n${body}\n${data.snippet || ""}`);
    if (!code) continue;
    const from = header(headers, "from");
    const key = `${code}|${from}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      code,
      from,
      subject,
      threadId: data.threadId,
      internalDate: Number(data.internalDate) || 0,
    });
  }
  items.sort((a, b) => b.internalDate - a.internalDate);
  return { items, checked: messages.length };
}

/* ---------- copy (with animation) ---------- */

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

async function copyCode(code, button, digitEls) {
  await writeClipboard(code);
  button.classList.add("copied");
  digitEls.forEach((d) => {
    d.classList.remove("pop");
    void d.offsetWidth; // restart the animation
    d.classList.add("pop");
  });
  clearTimeout(button._timer);
  button._timer = setTimeout(() => button.classList.remove("copied"), 1700);
}

/* ---------- rendering ---------- */

function buildCard(item) {
  const card = document.createElement("article");
  card.className = "item";
  card.dataset.t = String(item.internalDate);

  const top = document.createElement("div");
  top.className = "top";
  const label = document.createElement("div");
  label.className = "label";
  const when = document.createElement("div");
  when.className = "when";
  top.append(label, when);

  const meta = document.createElement("div");
  meta.className = "meta";
  const sender = document.createElement("span");
  sender.className = "sender";
  sender.textContent = senderName(item.from);
  const subject = document.createElement("span");
  subject.className = "subject";
  subject.textContent = item.subject ? ` · ${item.subject}` : "";
  meta.append(sender, subject);

  const digits = document.createElement("div");
  digits.className = "digits";
  digits.setAttribute("aria-label", `Code ${item.code.split("").join(" ")}`);
  const digitEls = [...item.code].map((ch, i) => {
    const d = document.createElement("span");
    d.className = "digit";
    d.style.setProperty("--i", String(i));
    d.textContent = ch;
    digits.append(d);
    return d;
  });

  const button = document.createElement("button");
  button.className = "copy-btn";
  button.type = "button";
  button.innerHTML =
    `<span class="ico ico-copy">${COPY_ICON}</span>` +
    `<span class="ico ico-check">${CHECK_ICON}</span>` +
    `<span class="txt"><span class="t-copy">Copy code</span><span class="t-done">Copied!</span></span>`;
  button.addEventListener("click", () => copyCode(item.code, button, digitEls));
  digits.addEventListener("click", () => copyCode(item.code, button, digitEls));

  const actions = document.createElement("div");
  actions.className = "card-actions";
  actions.append(button);

  if (item.threadId) {
    const openButton = document.createElement("button");
    openButton.className = "open-email-btn";
    openButton.type = "button";
    openButton.setAttribute("aria-label", "Open email in Gmail");
    openButton.title = "Open email in Gmail";
    openButton.innerHTML = OPEN_ICON;
    openButton.addEventListener("click", async () => {
      try {
        await chrome.tabs.create({
          url: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(item.threadId)}`,
        });
      } catch (error) {
        setStatus(error.message || "Couldn't open this email in Gmail.");
      }
    });
    actions.append(openButton);
  }

  card.append(top, meta, digits, actions);
  return card;
}

function render() {
  resultsEl.replaceChildren();
  if (!state) return;
  if (!state.items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No likely verification codes in the last 24 hours.";
    resultsEl.append(empty);
  } else {
    state.items.forEach((item) => resultsEl.append(buildCard(item)));
  }
  scanLabel.textContent = "Refresh";
  refreshTimes();
}

function refreshTimes() {
  if (!state) return;
  resultsEl.querySelectorAll(".item").forEach((card) => {
    const t = Number(card.dataset.t);
    const stale = Date.now() - t > FRESH_MS;
    card.classList.toggle("stale", stale);
    card.querySelector(".label").textContent = stale ? "Older code" : "Code requested";
    card.querySelector(".when").textContent = relTime(t);
  });
  const n = state.items.length;
  setStatus(
    `Checked ${state.checked} email${state.checked === 1 ? "" : "s"} · ` +
      `${n} code${n === 1 ? "" : "s"} found · updated ${relTime(state.scannedAt).toLowerCase()}`
  );
}

/* ---------- scan flow ---------- */

async function scan(interactive) {
  scanButton.disabled = true;
  scanButton.classList.add("loading");
  setStatus(interactive ? "Connecting securely to Gmail…" : "Refreshing…");
  try {
    let token = await getToken(interactive);
    let result;
    try {
      result = await scanGmail(token);
    } catch (err) {
      if (err.status !== 401) throw err;
      await session.remove("auth"); // expired or revoked token: sign in again
      token = await getToken(interactive);
      result = await scanGmail(token);
    }
    state = { ...result, scannedAt: Date.now() };
    await session.set({ state });
    render();
  } catch (error) {
    if (interactive || !state) {
      setStatus(
        interactive
          ? error.message || "Something went wrong while checking Gmail."
          : "Tap the button to connect to Gmail."
      );
    } else {
      refreshTimes(); // silent refresh failed: keep showing saved codes
    }
  } finally {
    scanButton.disabled = false;
    scanButton.classList.remove("loading");
  }
}

async function signOut() {
  await session.remove(["auth", "state"]);
  await chrome.storage.local.remove("signedIn");
  state = null;
  resultsEl.replaceChildren();
  scanLabel.textContent = "Scan recent emails";
  setStatus("Signed out. Saved codes cleared.");
}

async function init() {
  const saved = await session.get("state");
  const { signedIn } = await chrome.storage.local.get("signedIn");
  if (saved.state) {
    state = saved.state;
    render();
  }
  // Auto-refresh quietly when reopened and the saved scan is getting old.
  const missingThreadIds = state?.items?.some((item) => !item.threadId);
  if (
    signedIn &&
    (!state || missingThreadIds || Date.now() - state.scannedAt > AUTO_REFRESH_MS)
  ) {
    scan(false);
  }
  setInterval(refreshTimes, 15 * 1000);
}

scanButton.addEventListener("click", () => scan(true));
clearButton.addEventListener("click", signOut);
init();
