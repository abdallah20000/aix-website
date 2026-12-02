// Web Push sender for the AIX company system at /system (Cloudflare Pages Function, Web Crypto only, no dependencies).
//   GET  /api/sys-push  -> { publicKey }   (only if VAPID_PUBLIC_KEY is set here; the app normally asks Supabase instead)
//   POST /api/sys-push  <- called by Supabase (pg_net, function sys_push_dispatch) with
//        body { notification: {id,title,body,ref,kind}, subscriptions: [{endpoint,p256dh,auth}], vapid: {publicKey,privateKey} }
// Keys: the VAPID pair lives in Supabase (sys_config: vapid_public / vapid_private) and arrives in the POST body.
// Nothing secret is in the repo. Optional Cloudflare Pages environment variables (Settings → Variables and Secrets):
//   SYS_PUSH_SECRET    if set, the request must carry the same value in header x-sys-push-secret (= sys_config.push_secret)
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY   override the keys of the body
//   VAPID_SUBJECT      default https://aixegypt.com
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function vapidKey(pub, priv) {
  const P = unb64u(pub);
  if (P.length !== 65 || P[0] !== 4) throw new Error("bad public key");
  return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: b64u(unb64u(priv)), x: b64u(P.subarray(1, 33)), y: b64u(P.subarray(33, 65)), ext: true },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}
async function vapidAuth(endpoint, pub, key, subject) {
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${body}`));   // r||s, as JWT wants
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${pub}`;
}
async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
// RFC 8291 (aes128gcm) payload encryption
export async function encrypt(payload, p256dh, auth) {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const ua = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, cat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(enc.encode(payload), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPublic.length]), asPublic, ct);   // record size 4096
}

// Known Web Push services only (the function never fetches any other host).
const PUSH_HOST = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\//;
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export async function onRequest({ request, env }) {
  if (request.method === "GET") return json({ publicKey: env.VAPID_PUBLIC_KEY || null });
  if (request.method !== "POST") return json({ error: "method" }, 405);

  const secret = env.SYS_PUSH_SECRET || "";
  if (secret && !same(request.headers.get("x-sys-push-secret") || "", secret)) return json({ error: "unauthorized" }, 401);
  let input; try { input = await request.json(); } catch { return json({ error: "bad json" }, 400); }
  const v = (input && input.vapid) || {};
  const pub = env.VAPID_PUBLIC_KEY || v.publicKey || null, priv = env.VAPID_PRIVATE_KEY || v.privateKey || null;
  if (!pub || !priv) return json({ error: "vapid keys not set" }, 503);

  const n = input.notification || {}, subs = Array.isArray(input.subscriptions) ? input.subscriptions.slice(0, 50) : [];
  const payload = JSON.stringify({ id: n.id, title: n.title, body: n.body, ref: n.ref, kind: n.kind }).slice(0, 3000);
  let key; try { key = await vapidKey(pub, priv); } catch { return json({ error: "bad vapid keys" }, 400); }
  const subject = env.VAPID_SUBJECT || v.subject || "https://aixegypt.com";

  const results = await Promise.all(subs.map(async s => {
    try {
      if (!PUSH_HOST.test(s.endpoint || "")) return { status: "bad endpoint" };
      const r = await fetch(s.endpoint, { method: "POST", headers: {
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high",
        Authorization: await vapidAuth(s.endpoint, pub, key, subject) }, body: await encrypt(payload, s.p256dh, s.auth) });
      return { status: r.status };   // 404/410 = subscription expired (the user re-enables from the app)
    } catch { return { status: "error" }; }
  }));
  return json({ sent: results.filter(r => r.status === 201 || r.status === 200).length, results });
}
