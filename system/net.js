// نظام AIX — الاتصال بالسيرفر: proxy، إعادة محاولة، شريط «النت فصل»، وسجل أخطاء الاتصال.
// Loaded before app.js. One place that builds the supabase client (makeSb) — app.js and crm.js call it.
"use strict";

const SB_DIRECT = "https://xenrnhgxwhujyvtpwmsk.supabase.co";
const SB_KEY = "sb_publishable_PWiz7ybQJDngH5Ox3vkx6g_GuCQnQ1R"; // public (publishable) key, same as app.js
// On our own domains talk to supabase through /api/sb (functions/api/sb/[[path]].js): the office Wi-Fi blocks or drops supabase.co.
// Anywhere else (a local file, another host) go direct.
const SB_URL = /^(aixegypt\.com|www\.aixegypt\.com|.+\.pages\.dev)$/.test(location.hostname) ? location.origin + "/api/sb" : SB_DIRECT;
// if /api/sb is missing on this host, fall back to the direct URL (rewrite in netFetch, no reload needed)
let proxyOn = SB_URL !== SB_DIRECT;
const isProxied = u => String(u && u.url || u).startsWith(location.origin + "/api/sb/");
const viaProxy = u => (!proxyOn && typeof u === "string" && isProxied(u)) ? SB_DIRECT + u.slice((location.origin + "/api/sb").length) : u;
// supabase-js names its session key after the URL host; keep the old name so changing the URL does not log anyone out
const SB_STORAGE_KEY = "sb-xenrnhgxwhujyvtpwmsk-auth-token";

// ---------------------------------------------------------------- banner «النت فصل»
const net = { offline: typeof navigator !== "undefined" && navigator.onLine === false, retrying: 0, waitOk: false, userSignOut: false };
function paintBanner() {
  const el = document.getElementById("netBar"); if (!el) return;
  el.classList.toggle("hidden", !(net.offline || net.retrying > 0 || net.waitOk));
}
window.addEventListener("offline", () => { net.offline = true; paintBanner(); });
window.addEventListener("online", () => { net.offline = false; net.waitOk = true; paintBanner(); netPing(); setTimeout(flushErrors, 1500); });
document.addEventListener("DOMContentLoaded", paintBanner);
// after «online», the strip stays until one request really succeeds
function netPing() {
  netFetch(SB_URL + "/auth/v1/health", { headers: { apikey: SB_KEY } }).catch(() => {});
}

// ---------------------------------------------------------------- error buffer (localStorage, 50 max) → sys_log_client_error
const ERR_KEY = "aix_sys_client_errors", ERR_MAX = 50;
let errRpcMissing = false, flushing = false;
const readErrs = () => { try { const a = JSON.parse(localStorage.getItem(ERR_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } };
const writeErrs = a => { try { localStorage.setItem(ERR_KEY, JSON.stringify(a.slice(-ERR_MAX))); } catch { /* storage blocked: skip */ } };
// kind: network | refresh | signed_out | realtime
function logClientError(kind, message) {
  try {
    const a = readErrs(), last = a[a.length - 1], now = Date.now();
    message = String(message || "").slice(0, 300);
    if (last && last.kind === kind && last.message === message && now - last.t < 30000) return; // same thing again within 30s: one entry is enough
    a.push({ t: now, kind, message, path: location.pathname + location.hash, user_agent: navigator.userAgent, online: navigator.onLine });
    writeErrs(a);
  } catch { /* logging must never break the app */ }
}
async function flushErrors() {
  if (flushing || errRpcMissing || !navigator.onLine || !window.sysSb) return;
  let a = readErrs(); if (!a.length) return;
  flushing = true;
  try {
    while (a.length) {
      const { t, ...p } = a[0];
      const { error } = await window.sysSb.rpc("sys_log_client_error", { p: { ...p, at: new Date(t).toISOString() } });
      if (error) {
        // migration 131 not run yet: stay quiet, keep the buffer, do not ask again until the page is reloaded
        if (error.code === "PGRST202" || error.status === 404 || /Could not find the function|42883/.test((error.message || "") + (error.code || ""))) errRpcMissing = true;
        break;
      }
      a = readErrs().slice(1); writeErrs(a);
    }
  } catch { /* try again later */ }
  flushing = false;
}
setInterval(flushErrors, 5 * 60 * 1000);

// ---------------------------------------------------------------- fetch with retry
// Network TypeError, or 502/503/504: try again after 0.6s, 1.5s, 4s (3 retries), then fail exactly as before.
// RISK: a retried POST/PATCH can apply twice if the server got it but the reply was lost on the way back
// (rare: the sys_* functions are mostly idempotent or checked server side, but an "add" could duplicate).
const RETRY_WAIT = [600, 1500, 4000];
const netSleep = ms => new Promise(r => setTimeout(r, ms));
async function netFetch(input, init) {
  const isLog = String(input && input.url || input).includes("sys_log_client_error");
  const canRetry = !(init && init.body && typeof init.body.getReader === "function") && !(input instanceof Request); // a stream body can be sent only once
  let last, res;
  for (let i = 0; i <= (canRetry ? RETRY_WAIT.length : 0); i++) {
    if (i > 0) { net.retrying++; paintBanner(); await netSleep(RETRY_WAIT[i - 1]); net.retrying--; }
    if (init && init.signal && init.signal.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      res = await fetch(viaProxy(input), init); last = null;
      // the host has no /api/sb function (e.g. still served from Netlify): go direct from now on, same request again
      if (res.status === 404 && proxyOn && isProxied(input) && !/json/.test(res.headers.get("content-type") || "")) {
        proxyOn = false; logClientError("proxy", "/api/sb 404, switched to direct");
        res = await fetch(viaProxy(input), init);
      }
      if (![502, 503, 504].includes(res.status)) break;
      last = new Error("HTTP " + res.status);
    } catch (e) {
      if (e && e.name === "AbortError") throw e;
      if (!(e instanceof TypeError)) throw e;
      last = e; res = null;
    }
  }
  if (last) {
    paintBanner();
    if (!isLog) logClientError("network", (last.message || "fetch failed") + " " + String(input && input.url || input).replace(/^https?:\/\/[^/]+/, "").split("?")[0]);
    if (res) return res; // still 502/503/504: hand it back, the caller shows its usual error
    throw last;
  }
  if (net.waitOk || net.retrying === 0) { net.waitOk = false; paintBanner(); }
  return res;
}

// ---------------------------------------------------------------- the one place that builds the client
function makeSb() {
  if (!window.supabase) return null;
  const c = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: { storageKey: SB_STORAGE_KEY, autoRefreshToken: true, persistSession: true },
    global: { fetch: netFetch }
  });
  window.sysSb = c;
  watchSession(c);
  return c;
}

// ---------------------------------------------------------------- refresh the token before it dies (a tab asleep for a while, flaky net)
let watched = false;
function watchSession(c) {
  if (watched) return; watched = true;
  const check = async () => {
    if (net.offline || net.userSignOut) return;
    try {
      const { data } = await c.auth.getSession();
      const s = data && data.session; if (!s) return;
      if (s.expires_at && s.expires_at - Date.now() / 1000 < 300) {
        const { error } = await c.auth.refreshSession();
        // a network error keeps the session (we try again next time); an invalid refresh token makes supabase-js emit SIGNED_OUT
        if (error) logClientError("refresh", (error.name || "") + " " + (error.message || ""));
      }
    } catch (e) { logClientError("refresh", e && e.message); }
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { check(); flushErrors(); } });
  setInterval(check, 4 * 60 * 1000);
  check();
}
