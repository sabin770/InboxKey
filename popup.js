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
let activeScanId = 0;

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

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripHtml(html) {
  return decodeEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/td|\/th|\/h[1-6])\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  );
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

const CODE_BLOCKLIST = new Set([
  "OAUTH2",
  "SHA256",
  "SHA512",
  "UTF8MB4",
  "TLS12",
  "TLS13",
  "HTTP2",
  "BASE64",
  "HTML5",
]);

function stripNoise(text) {
  return text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ")
    // Only strip IPv6 when explicitly labeled or preceded by IP/Address, never across lines
    .replace(
      /(?:\b(?:ip(?:\s*address)?|ipv6|gateway|dns)\b[^\n\r]{0,20})?\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi,
      " "
    )
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g, " ") // IPv4
    .replace(/\b(?:port|rfc\s*\d+|v\d+)\b/gi, " ");
}

// Collapses HTML digit/letter boxes like "7 B C E D 4" -> "7BCED4"
function collapseSpacedCodes(text) {
  return text.replace(
    /(?:^|[\s:=\-–—])([A-Za-z0-9](?:[\s\u00A0]+[\r\n]*[A-Za-z0-9]){3,7})(?=$|[\s.,!?:;)\]])/gm,
    (match, seq) => {
      const compact = seq.replace(/[\s\u00A0\r\n]+/g, "");
      if (/^(?:19|20)\d{2}$/.test(compact)) return match;
      if (!/\d/.test(compact)) return match;
      return match.replace(seq, compact);
    }
  );
}

function looksLikeCode(candidate) {
  const upper = (candidate || "").toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(upper)) return false;
  if (/^(?:19|20)\d{2}$/.test(upper)) return false;
  if (CODE_BLOCKLIST.has(upper)) return false;
  // Accept alphanumeric codes (like 7BCED4) or pure numeric codes (like 482910)
  return /\d/.test(upper);
}

function scoreCandidate(code, context) {
  const isMixed = /\d/.test(code) && /[A-Z]/.test(code);
  const isNumeric = /^\d{4,8}$/.test(code);
  if (!isMixed && !isNumeric) return -1;

  let score = 0;
  if (isMixed) score += 25;
  if (code.length === 6 || code.length === 8) score += 10;

  if (
    /(?:code\s+requested|verification\s+code|security\s+code|one[- ]time\s+(?:code|passcode)|otp|passcode|pin|confirmation\s+code|auth(?:entication)?\s+code|enter the following code|finish signing in)/i.test(
      context
    )
  ) {
    score += 70;
  } else if (
    /(?:verify|verification|security|one[- ]time|otp|sign[- ]?in|log[- ]?in|access|temporary|confirmation|passcode|authentication|code|pin)/i.test(
      context
    )
  ) {
    score += 45;
  }
  return score;
}

function extractCode(text) {
  const cleaned = collapseSpacedCodes(stripNoise(text));
  const hasAuthContext =
    /(?:verif|otp|code|pin|login|sign[- ]?in|2fa|mfa|security|account|indiegala|finish signing in)/i.test(
      cleaned
    );

  const candidates = new Map();

  function add(raw, bonus = 0, ctx = "") {
    if (!looksLikeCode(raw)) return;
    const code = raw.toUpperCase();
    const score = scoreCandidate(code, ctx) + bonus;
    if (score < 45) return;
    const prev = candidates.get(code) ?? -1;
    if (score > prev) candidates.set(code, score);
  }

  // 1) Keyword followed by code — ALLOW newlines ([\s\S]{0,160}?)
  const afterKeywordRe =
    /\b(?:code\s+requested|verification\s+code|security\s+code|one[- ]time\s+(?:code|passcode)|otp|passcode|pin|confirmation\s+code|auth(?:entication)?\s+code|enter the following code|finish signing in|verification|verify|security|one[- ]time|sign[- ]?in|log[- ]?in|temporary|confirmation)\b[\s\S]{0,160}?\b([A-Za-z0-9]{4,8})\b/gi;
  for (const m of cleaned.matchAll(afterKeywordRe)) {
    const ctx = cleaned.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40);
    add(m[1], 40, ctx);
  }

  // 2) Code before keyword (allow newlines)
  const beforeKeywordRe =
    /\b([A-Za-z0-9]{4,8})\b[\s\S]{0,100}?\b(?:is your|as your|your|for your)\s+(?:account\s+)?(?:verification|security|one[- ]time|sign[- ]?in|log[- ]?in|confirmation)?\s*(?:code|otp|passcode|pin)\b/gi;
  for (const m of cleaned.matchAll(beforeKeywordRe)) {
    add(m[1], 30, m[0]);
  }

  // 3) Standalone alphanumeric OTP line (e.g. "7BCED4" on its own line) when auth context exists
  if (hasAuthContext) {
    for (const m of cleaned.matchAll(/^\s*([A-Za-z0-9]{5,8})\s*$/gm)) {
      const token = m[1];
      if (/\d/.test(token) && /[A-Za-z]/.test(token)) {
        add(token, 55, "verification code standalone line");
      }
    }
  }

  // 4) Spaced numeric OTPs ("123 456") near auth context
  const spacedDigitsRe = /\b(\d{3})\s+(\d{3})\b/g;
  for (const m of cleaned.matchAll(spacedDigitsRe)) {
    const ctx = cleaned.slice(Math.max(0, m.index - 80), m.index + 80);
    add(`${m[1]}${m[2]}`, 15, ctx);
  }

  // 5) Fallback: 6-digit numeric code only if auth context exists
  if (candidates.size === 0 && hasAuthContext) {
    const bare = cleaned.match(/\b(\d{6})\b/);
    if (bare) return bare[1];
  }

  const best = [...candidates.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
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
    const key = `${code}|${senderName(from).toLowerCase()}`;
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
  const scanId = ++activeScanId;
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
    if (scanId !== activeScanId) return;
    state = { ...result, scannedAt: Date.now() };
    await session.set({ state });
    render();
  } catch (error) {
    if (scanId !== activeScanId) return;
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
    if (scanId === activeScanId) {
      scanButton.disabled = false;
      scanButton.classList.remove("loading");
    }
  }
}

async function signOut() {
  activeScanId++;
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
