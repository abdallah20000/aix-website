// Web Push sender for «نظام الشركة» (AIX). No npm dependencies (Node crypto only).
//   GET  /.netlify/functions/sys-push  -> { publicKey }  (VAPID public key for the page to subscribe; null if not set)
//   POST /.netlify/functions/sys-push  <- called by Supabase (pg_net, migration 115) with header x-sys-push-secret
//        body { notification: {id,title,body,ref,...}, subscriptions: [{endpoint,p256dh,auth}] }
// Netlify env vars (set by Abdallah — never in the repo):
//   VAPID_PUBLIC_KEY   base64url, 65-byte uncompressed P-256 point
//   VAPID_PRIVATE_KEY  base64url, 32-byte P-256 private scalar
//   SYS_PUSH_SECRET    same value as sys_config.push_secret in Supabase
//   VAPID_SUBJECT      optional, default https://aixegypt.com
import crypto from "node:crypto";

const b64u = buf => Buffer.from(buf).toString("base64url");
const unb64u = s => Buffer.from(String(s), "base64url");

function vapidKey(pub, priv) {
  const P = unb64u(pub);
  return crypto.createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: b64u(unb64u(priv)),
    x: b64u(P.subarray(1, 33)), y: b64u(P.subarray(33, 65)) } });
}

function vapidAuth(endpoint, pub, key, subject) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${pub}`;
}

// RFC 8291 (aes128gcm) payload encryption
export function encrypt(payload, p256dh, auth) {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export default async (req) => {
  const pub = process.env.VAPID_PUBLIC_KEY || null;
  if (req.method === "GET") return json({ publicKey: pub });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const secret = process.env.SYS_PUSH_SECRET || "";
  const given = req.headers.get("x-sys-push-secret") || "";
  if (!secret || given.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret)))
    return json({ error: "unauthorized" }, 401);
  if (!pub || !process.env.VAPID_PRIVATE_KEY) return json({ error: "vapid keys not set" }, 503);

  let input; try { input = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const n = input.notification || {}, subs = Array.isArray(input.subscriptions) ? input.subscriptions.slice(0, 50) : [];
  const payload = JSON.stringify({ id: n.id, title: n.title, body: n.body, ref: n.ref, kind: n.kind }).slice(0, 3000);
  const key = vapidKey(pub, process.env.VAPID_PRIVATE_KEY);
  const subject = process.env.VAPID_SUBJECT || "https://aixegypt.com";

  const results = await Promise.all(subs.map(async s => {
    try {
      if (!/^https:\/\//.test(s.endpoint || "")) return { status: "bad endpoint" };
      const r = await fetch(s.endpoint, { method: "POST", headers: {
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high",
        Authorization: vapidAuth(s.endpoint, pub, key, subject) }, body: encrypt(payload, s.p256dh, s.auth) });
      return { status: r.status };   // 404/410 = subscription expired (the user re-enables from the app)
    } catch (e) { return { status: "error" }; }
  }));
  return json({ sent: results.filter(r => r.status === 201 || r.status === 200).length, results });
};
