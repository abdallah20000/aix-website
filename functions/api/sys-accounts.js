// Accounts inbox for the AIX company system (Cloudflare Pages Function, no dependencies).
//   POST /api/sys-accounts   header x-aix-secret: <secret>
//   body {group, sender, text, kind, amount, balance_after, id_message, at}
// n8n sends one call per message of the accounts WhatsApp groups. This function only passes it on to Supabase:
// sys_accounts_in() (migration 130) checks the secret against sys_config.accounts_in_secret, updates the money card
// and notifies finance_viewers. Nothing secret is here or in Cloudflare: the key below is the public (publishable) one of system/app.js.
// Optional Cloudflare Pages variables: SUPABASE_URL, SUPABASE_KEY (override the two constants).
const SUPABASE_URL = "https://xenrnhgxwhujyvtpwmsk.supabase.co";
const SUPABASE_KEY = "sb_publishable_PWiz7ybQJDngH5Ox3vkx6g_GuCQnQ1R";
const FIELDS = ["group", "sender", "text", "kind", "amount", "balance_after", "id_message", "at"];
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function onRequest({ request, env }) {
  if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
  const secret = request.headers.get("x-aix-secret") || "";
  if (!secret) return json({ ok: false, error: "unauthorized" }, 401);
  let input; try { input = await request.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return json({ ok: false, error: "bad json" }, 400);
  const p = Object.fromEntries(FIELDS.filter(k => input[k] != null).map(k => [k, String(input[k]).slice(0, 2000)]));

  const key = env.SUPABASE_KEY || SUPABASE_KEY;
  let r, out;
  try {
    r = await fetch((env.SUPABASE_URL || SUPABASE_URL) + "/rest/v1/rpc/sys_accounts_in", { method: "POST",
      headers: { "content-type": "application/json", apikey: key, authorization: "Bearer " + key, "x-aix-secret": secret }, body: JSON.stringify({ p }) });
    out = await r.json();
  } catch { return json({ ok: false, error: "supabase unreachable" }, 502); }
  if (r.ok) return json(out);
  const msg = String((out && out.message) || "error");
  return json({ ok: false, error: msg }, msg === "unauthorized" ? 401 : msg.startsWith("bad ") ? 400 : msg === "not configured" ? 503 : 500);
}
