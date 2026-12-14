// Supabase proxy for the AIX company system (Cloudflare Pages Function, no dependencies).
//   /api/sb/<path>  ->  SUPABASE_URL/<path>      (same method, query string and streamed body)
// Why: on some office Wi-Fi networks the browser cannot reach supabase.co reliably, but aixegypt.com always loads.
// system/net.js points supabase-js at this proxy on our own domains. Realtime (WebSocket) is passed through too.
// Nothing secret here: the browser still sends its own apikey (the public one) and its own user token.
// Optional Cloudflare Pages variable: SUPABASE_URL (override the constant).
const SUPABASE_URL = "https://xenrnhgxwhujyvtpwmsk.supabase.co";
const PREFIXES = ["rest/v1/", "auth/v1/", "storage/v1/", "realtime/v1/", "functions/v1/"];
const FORWARD = ["apikey", "authorization", "content-type", "accept", "prefer", "range", "x-client-info",
                 "accept-profile", "content-profile", "x-upsert", "cache-control"];
// only for WebSocket upgrades (realtime)
const FORWARD_WS = ["upgrade", "connection", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"];
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const siteOrigin = o => /^https:\/\/(aixegypt\.com|www\.aixegypt\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.pages\.dev)$/.test(o || "");

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin") || "";
  const cors = { "access-control-allow-origin": siteOrigin(origin) ? origin : "https://aixegypt.com", vary: "origin" };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...cors,
      "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
      "access-control-allow-headers": request.headers.get("access-control-request-headers") || FORWARD.join(", "),
      "access-control-max-age": "86400" } });
  }

  const path = url.pathname.replace(/^\/api\/sb\//, "");
  let decoded = path; try { decoded = decodeURIComponent(path); } catch { return json({ error: "not found" }, 404); }
  if (!PREFIXES.some(p => path.startsWith(p)) || decoded.split("/").some(s => s === ".." || s === ".") || /[\\\0]/.test(decoded))
    return json({ error: "not found" }, 404);

  const target = (env.SUPABASE_URL || SUPABASE_URL).replace(/\/+$/, "") + "/" + path + url.search;
  const ws = (request.headers.get("upgrade") || "").toLowerCase() === "websocket";
  const headers = new Headers();
  for (const k of ws ? FORWARD.concat(FORWARD_WS) : FORWARD) { const v = request.headers.get(k); if (v != null) headers.set(k, v); }
  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  try {
    const r = await fetch(target, { method: request.method, headers, body: hasBody ? request.body : undefined, redirect: "manual" });
    if (ws) return r; // 101 + webSocket, returned as is
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers });
  } catch { return json({ error: "supabase unreachable" }, 502); }
}
