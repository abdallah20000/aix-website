// نظام الشركة — AIX. Mobile PWA (Arabic, RTL).
// Real mode: Supabase project of AIX (same project/key as crm.html), data only through sys_* RPCs (migrations 114–116).
// Demo mode («تجريبي»): in-memory fake data, nothing is sent anywhere. Used when ?demo=1, the demo button,
// or when the sys_* functions are not in the database yet (SQL not run).
"use strict";

// the Supabase client is built in net.js (makeSb): proxy on our domains, retry, session key, banner
const PUSH_FN = "/api/sys-push"; // Cloudflare Pages Function (functions/api/sys-push.js)
const TZ = "Africa/Cairo";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const STATUS = { new:"جديدة", doing:"شغال", blocked:"واقفة", review:"مستنية موافقة", done:"خلصت", cancelled:"اتراجعت" };
const PRIORITY = { low:"مش مستعجلة", normal:"عادية", high:"مهمة", urgent:"عاجلة" };
const MODULES = [["users","المستخدمين"],["tasks","المهام"],["inventory","المخزون"],["sales","المبيعات"],["purchasing","المشتريات"],
                 ["accounts","الحسابات"],["projects","المشاريع"],["hr","الموظفين"],["reports","التقارير"],["installs","التركيبات"]];
const LEVELS = [["","—"],["view","يشوف"],["edit","يعدّل"],["approve","يوافق"]];

const ERRORS = {
  "not allowed": "مش مسموحلك تعمل ده", "not allowed to assign to others": "صلاحيتك تضيف مهام لنفسك بس",
  "assignee is not in this company": "الشخص ده مش متضاف في الشركة دي", "title required": "اكتب عنوان المهمة",
  "reason required": "اكتب السبب", "only the assigner can do this": "ده للي ادّى المهمة بس", "task is closed": "المهمة مقفولة",
  "waiting for approval: use approve": "المهمة مستنية موافقة", "cannot remove yourself": "مينفعش تشيل نفسك",
  "cannot remove the last admin": "مينفعش تشيل آخر أدمن", "bad email": "الإيميل مش مظبوط", "Invalid login credentials": "الإيميل أو الباسورد غلط"
};
const arErr = e => { const m = (e && (e.message || e.error_description || e)) + ""; for (const k in ERRORS) if (m.includes(k)) return ERRORS[k]; return "حصلت مشكلة: " + m; };

let sb = null, api = null, me = null, demo = false, company = "", unread = 0;

// ---------------------------------------------------------------- dates
const fmt = (d, o) => new Intl.DateTimeFormat("ar-EG", { timeZone: TZ, ...o }).format(new Date(d));
const dayKey = d => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(d));
function dueText(t) {
  if (!t.due_at) return "من غير ميعاد";
  const k = dayKey(t.due_at), today = dayKey(Date.now()), tom = dayKey(Date.now() + 864e5);
  const time = fmt(t.due_at, { hour: "numeric", minute: "2-digit" });
  if (k === today) return "النهارده " + time;
  if (k === tom) return "بكرة " + time;
  return fmt(t.due_at, { weekday: "long", day: "numeric", month: "short" }) + " " + time;
}
function lateText(t) {
  const h = Math.round((Date.now() - new Date(t.due_at)) / 36e5);
  return h < 1 ? "متأخرة دلوقتي" : h < 24 ? `متأخرة ${h} ساعة` : `متأخرة ${Math.round(h / 24)} يوم`;
}
function cairoAt(daysAhead, hour) { // a Date for <today+daysAhead> at <hour>:00 Cairo time
  const k = dayKey(Date.now() + daysAhead * 864e5);
  const guess = new Date(`${k}T${String(hour).padStart(2, "0")}:00:00Z`);
  const off = new Date(guess.toLocaleString("en-US", { timeZone: TZ })) - new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess - off);
}
function toLocalInput(d) { if (!d) return ""; const x = new Date(d); const p = n => String(n).padStart(2, "0");
  const c = new Date(x.toLocaleString("en-US", { timeZone: TZ })); return `${c.getFullYear()}-${p(c.getMonth()+1)}-${p(c.getDate())}T${p(c.getHours())}:${p(c.getMinutes())}`; }
function fromLocalInput(v) { // "YYYY-MM-DDTHH:MM" typed as Cairo time -> ISO
  if (!v) return null; const g = new Date(`${v.slice(0, 16)}:00Z`);
  const off = new Date(g.toLocaleString("en-US", { timeZone: TZ })) - new Date(g.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(g - off).toISOString(); }
const ago = d => { const m = Math.round((Date.now() - new Date(d)) / 6e4); return m < 1 ? "دلوقتي" : m < 60 ? `من ${m} دقيقة` : m < 1440 ? `من ${Math.round(m/60)} ساعة` : fmt(d, { day: "numeric", month: "short" }); };

// ---------------------------------------------------------------- real API (Supabase RPCs)
function realApi() {
  const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw error; return data; };
  return {
    me: () => rpc("sys_me"),
    myTasks: c => rpc("sys_my_tasks", { p_company: c || null }),
    board: c => rpc("sys_tasks_board", { p_company: c || null }),
    people: c => rpc("sys_task_people", { p_company: c }),
    taskGet: id => rpc("sys_task_get", { p_id: id }),
    taskSave: t => rpc("sys_task_save", { p_id: t.id || null, p_company: t.company, p_title: t.title, p_details: t.details || null,
      p_assignee: t.assignee, p_due_at: t.due_at, p_priority: t.priority, p_important: !!t.important }),
    setStatus: (id, s, r) => rpc("sys_task_set_status", { p_id: id, p_status: s, p_reason: r || null }),
    approve: (id, ok, note) => rpc("sys_task_approve", { p_id: id, p_ok: ok, p_note: note || null }),
    comment: (id, body) => rpc("sys_task_comment", { p_id: id, p_body: body }),
    setProof: (id, photo) => rpc("sys_task_set_proof", { p_id: id, p_photo: photo }),
    notifications: () => rpc("sys_notifications_list", { p_limit: 60 }),
    notificationsRead: ids => rpc("sys_notifications_read", { p_ids: ids || null }),
    adminPeople: () => rpc("sys_people"),
    setAdmin: (e, on) => rpc("sys_set_admin", { p_email: e, p_on: on }),
    setPermission: (c, e, m, l) => rpc("sys_set_permission", { p_company: c, p_email: e, p_module: m, p_level: l || null }),
    activity: () => rpc("sys_activity_list", { p_limit: 60 }),
    pushSubscribe: s => rpc("sys_push_subscribe", { p_endpoint: s.endpoint, p_p256dh: s.keys.p256dh, p_auth: s.keys.auth }),
  };
}

// ---------------------------------------------------------------- demo API (fake data, in memory only)
function demoApi(asEmail) {
  const H = 36e5, now = Date.now();
  const P = { "abdallahsad35@gmail.com": "عبدالله", "omar@demo.local": "عمر (تجريبي)", "hagar@demo.local": "هاجر (تجريبي)",
              "hoor@demo.local": "حور (تجريبي)", "mostafa@demo.local": "مصطفى (تجريبي)" };
  const admins = new Set(["abdallahsad35@gmail.com"]);
  const perms = { "omar@demo.local": { aix: { tasks: "approve", inventory: "edit" } },
                  "hagar@demo.local": { aix: { tasks: "view", sales: "edit" } },
                  "hoor@demo.local": { aix: { tasks: "view", sales: "edit" } },
                  "mostafa@demo.local": { aix: { tasks: "view", inventory: "view" } } };
  const CO = { aix: "AIX", "tuya-suez": "Tuya Suez" };
  let seq = 1; const id = () => "demo-" + (seq++);
  const T = [];
  const add = (o) => { const t = { id: id(), company: "aix", details: null, priority: "normal", important: false, status: "new", blocked_reason: null,
    proof_photo: null, comments: [], created_at: new Date(now - 30 * H).toISOString(), assigned_by: "abdallahsad35@gmail.com", ...o };
    t.updated_at = t.created_at; T.push(t); return t; };
  const A = "abdallahsad35@gmail.com";
  add({ title: "تركيب سويتشات فيلا التجمع — الدور الأرضي", assignee: "mostafa@demo.local", due_at: new Date(now - 5 * H).toISOString(), priority: "high", important: true, status: "doing" });
  add({ title: "عرض سعر فيلا الشيخ زايد (KNX)", assignee: "hagar@demo.local", due_at: cairoAt(0, 18).toISOString(), priority: "high" });
  add({ title: "متابعة عميل مدينتي — رد على العرض", assignee: "hoor@demo.local", due_at: cairoAt(1, 12).toISOString() });
  add({ title: "استلام شحنة الستاير من المخزن", assignee: "mostafa@demo.local", due_at: cairoAt(0, 15).toISOString(), status: "blocked", blocked_reason: "المخزن مقفول لحد بكرة" });
  add({ title: "تسليم كاميرات شقة المعادي + صورة", assignee: "omar@demo.local", due_at: new Date(now - 2 * H).toISOString(), important: true, status: "review", done_by: "omar@demo.local", done_at: new Date(now - H).toISOString() });
  add({ title: "مراجعة حسابات الأسبوع مع أيمن", assignee: A, assigned_by: A, due_at: cairoAt(0, 21).toISOString(), priority: "urgent" });
  add({ title: "تجهيز بوست الشغل الجديد للصفحة", assignee: A, assigned_by: "omar@demo.local", due_at: cairoAt(2, 14).toISOString() });
  add({ title: "اتصال بمورد الحساسات", assignee: A, assigned_by: A, due_at: null, priority: "low" });
  add({ title: "تحديث قايمة الأسعار", assignee: "hagar@demo.local", due_at: new Date(now - 26 * H).toISOString(), status: "doing" });
  add({ title: "زيارة موقع فيلا أكتوبر", assignee: "omar@demo.local", due_at: new Date(now - 3 * H).toISOString(), status: "done", done_by: "omar@demo.local", done_at: new Date(now - 4 * H).toISOString() });
  T[0].comments.push({ at: new Date(now - 6 * H).toISOString(), by: "mostafa@demo.local", kind: "comment", body: "فاضل 4 سويتشات ومستني الأسلاك" });
  const N = [];
  const notify = (co, to, actor, title, body, task) => [...new Set(to)].filter(e => e && e !== actor)
    .forEach(e => N.unshift({ id: id(), email: e, company: co, title, body, ref: { task }, created_at: new Date().toISOString(), read_at: null }));
  const audit = [];
  const log = (company, summary, title) => audit.unshift({ at: new Date().toISOString(), actor: asEmail, company, module: "tasks", summary: summary + (title ? " — «" + title + "»" : "") });
  const nm = e => P[e] || (e || "").split("@")[0];
  const isAdmin = e => admins.has(e);
  const lvl = (e, c, m) => isAdmin(e) ? 3 : ({ view: 1, edit: 2, approve: 3 }[perms[e]?.[c]?.[m]] || 0);
  const role = t => (t.assigned_by === asEmail || lvl(asEmail, t.company, "tasks") >= 3) ? "manager" : t.assignee === asEmail ? "assignee" : null;
  const overdue = t => ["new", "doing", "blocked"].includes(t.status) && t.due_at && new Date(t.due_at) < Date.now();
  const row = t => ({ ...t, company_name: CO[t.company], assignee_name: nm(t.assignee), assigned_by_name: nm(t.assigned_by),
    has_proof: !!t.proof_photo, overdue: overdue(t), comments: t.comments.filter(c => c.kind === "comment").length,
    mine: t.assignee === asEmail, can_manage: role(t) === "manager" });
  const recent = (t, days) => !["done", "cancelled"].includes(t.status) || (Date.now() - new Date(t.done_at || t.updated_at)) < days * 864e5;
  const sort = a => a.sort((x, y) => (["done","cancelled"].includes(x.status) - ["done","cancelled"].includes(y.status))
    || ((x.due_at ? new Date(x.due_at) : 9e15) - (y.due_at ? new Date(y.due_at) : 9e15)));
  const fail = m => { throw new Error(m); };
  const get = i => T.find(t => t.id === i) || fail("task not found");
  const ok = v => new Promise(r => setTimeout(() => r(v), 120));
  const companiesOf = e => isAdmin(e) ? Object.keys(CO) : Object.keys(perms[e] || {});
  return {
    me: () => ok({ email: asEmail, name: nm(asEmail), is_admin: isAdmin(asEmail),
      companies: companiesOf(asEmail).map(i => ({ id: i, name: CO[i] })),
      perms: Object.fromEntries(companiesOf(asEmail).map(c => [c, Object.fromEntries(MODULES.map(([m]) => [m, ["", "view", "edit", "approve"][lvl(asEmail, c, m)]]).filter(x => x[1]))])) }),
    myTasks: c => ok(sort(T.filter(t => (!c || t.company === c) && (t.assignee === asEmail || t.assigned_by === asEmail) && recent(t, 1)).map(row))),
    board: c => ok(sort(T.filter(t => (!c || t.company === c) && lvl(asEmail, t.company, "tasks") >= 3 && recent(t, 7)).map(row))),
    people: c => ok(Object.keys(P).filter(e => isAdmin(e) || perms[e]?.[c]).map(e => ({ email: e, name: nm(e) }))),
    taskGet: i => { const t = get(i); if (!role(t)) fail("not allowed");
      return ok({ ...row(t), my_role: role(t), comments: t.comments.map(c => ({ ...c, by_name: nm(c.by) })) }); },
    taskSave: d => {
      const a = (d.assignee || asEmail).toLowerCase();
      if (!d.title?.trim()) fail("title required");
      if (a !== asEmail && lvl(asEmail, d.company, "tasks") < 2) fail("not allowed to assign to others");
      if (d.id) { const t = get(d.id); if (role(t) !== "manager") fail("not allowed");
        const old = t.assignee; Object.assign(t, { title: d.title.trim(), details: d.details || null, assignee: a, due_at: d.due_at, priority: d.priority, important: !!d.important, updated_at: new Date().toISOString() });
        if (old !== a) notify(t.company, [a], asEmail, "مهمة جديدة — " + CO[t.company], `${nm(asEmail)} ادّاك: «${t.title}»`, t.id);
        log(t.company, "تعديل مهمة", t.title); return ok(t.id); }
      const t = add({ company: d.company, title: d.title.trim(), details: d.details || null, assignee: a, assigned_by: asEmail, due_at: d.due_at,
        priority: d.priority || "normal", important: !!d.important, created_at: new Date().toISOString() });
      notify(t.company, [a], asEmail, "مهمة جديدة — " + CO[t.company], `${nm(asEmail)} ادّاك: «${t.title}» — ${dueText(t)}`, t.id);
      log(t.company, "مهمة جديدة لـ " + nm(a), t.title); return ok(t.id);
    },
    setStatus: (i, s, r) => { const t = get(i), rl = role(t); if (!rl) fail("not allowed");
      if (s === "blocked" && !r) fail("reason required");
      if (["cancelled", "new"].includes(s) && rl !== "manager") fail("only the assigner can do this");
      if (["done", "cancelled"].includes(t.status) && rl !== "manager") fail("task is closed");
      let n = s; if (s === "done" && t.important && t.assigned_by !== asEmail) n = "review";
      t.comments.push({ at: new Date().toISOString(), by: asEmail, kind: "status", body: `${STATUS[t.status]} ← ${STATUS[n]}${r ? " — " + r : ""}` });
      Object.assign(t, { status: n, blocked_reason: n === "blocked" ? r : null, updated_at: new Date().toISOString(),
        done_at: ["done", "review"].includes(n) ? new Date().toISOString() : null, done_by: ["done", "review"].includes(n) ? asEmail : null });
      const C = CO[t.company];
      if (n === "done") notify(t.company, [t.assigned_by, t.assignee], asEmail, "مهمة خلصت — " + C, `${nm(asEmail)} خلّص «${t.title}»`, t.id);
      if (n === "review") notify(t.company, [t.assigned_by], asEmail, "مهمة مستنية موافقتك — " + C, `${nm(asEmail)} خلّص «${t.title}» ومستني موافقتك`, t.id);
      if (n === "blocked") notify(t.company, [t.assigned_by], asEmail, "مهمة واقفة — " + C, `«${t.title}» واقفة: ${r}`, t.id);
      if (n === "cancelled") notify(t.company, [t.assignee], asEmail, "مهمة اتراجعت — " + C, `«${t.title}» اتلغت`, t.id);
      log(t.company, "الحالة بقت " + STATUS[n], t.title); return ok(n); },
    approve: (i, yes, note) => { const t = get(i); if (role(t) !== "manager") fail("not allowed");
      if (!yes && !note) fail("reason required");
      t.status = yes ? "done" : "doing"; t.updated_at = new Date().toISOString(); if (!yes) { t.done_at = null; t.done_by = null; }
      t.comments.push({ at: new Date().toISOString(), by: asEmail, kind: "approval", body: (yes ? "اتوافق عليها" : "اترفضت") + (note ? " — " + note : "") });
      notify(t.company, [t.assignee], asEmail, yes ? "اتوافق على مهمتك" : "مهمة رجعتلك", `«${t.title}»`, t.id);
      log(t.company, yes ? "موافقة على مهمة" : "رفض مهمة", t.title); return ok(t.status); },
    comment: (i, b) => { const t = get(i); if (!role(t)) fail("not allowed");
      t.comments.push({ at: new Date().toISOString(), by: asEmail, kind: "comment", body: b });
      notify(t.company, [t.assignee, t.assigned_by], asEmail, "تعليق على مهمة", `${nm(asEmail)} على «${t.title}»: ${b}`, t.id); return ok(true); },
    setProof: (i, p) => { const t = get(i); t.proof_photo = p; t.comments.push({ at: new Date().toISOString(), by: asEmail, kind: "status", body: p ? "رفع صورة إثبات" : "شال صورة الإثبات" }); return ok(true); },
    notifications: () => ok(N.filter(n => n.email === asEmail).slice(0, 60)),
    notificationsRead: () => { N.forEach(n => { if (n.email === asEmail) n.read_at = n.read_at || new Date().toISOString(); }); return ok(0); },
    adminPeople: () => { if (!isAdmin(asEmail)) fail("not allowed");
      return ok(Object.keys(P).map(e => ({ email: e, name: nm(e), is_admin: isAdmin(e), perms: perms[e] || {} }))); },
    setAdmin: (e, on) => { if (!isAdmin(asEmail)) fail("not allowed"); e = e.toLowerCase().trim(); if (!e.includes("@")) fail("bad email");
      if (!on && e === asEmail) fail("cannot remove yourself"); P[e] = P[e] || e.split("@")[0]; on ? admins.add(e) : admins.delete(e);
      audit.unshift({ at: new Date().toISOString(), actor: asEmail, module: "users", summary: e + (on ? " بقى مدير" : " اتشال من المديرين") }); return ok(true); },
    setPermission: (c, e, m, l) => { if (!isAdmin(asEmail)) fail("not allowed"); e = e.toLowerCase().trim(); if (!e.includes("@")) fail("bad email");
      P[e] = P[e] || e.split("@")[0]; perms[e] = perms[e] || {}; perms[e][c] = perms[e][c] || {};
      if (l) perms[e][c][m] = l; else delete perms[e][c][m];
      audit.unshift({ at: new Date().toISOString(), actor: asEmail, company: c, module: "users", summary: `${e}: ${m} — ${l || "اتشالت الصلاحية"}` }); return ok(true); },
    activity: () => ok(audit.slice(0, 60)),
    pushSubscribe: () => ok(true),
    _people: () => Object.entries(P),
  };
}

// ---------------------------------------------------------------- boot / auth
function setDemoBar(text) { $("demoBar").textContent = text; $("demoBar").classList.remove("hidden"); }
function showLogin() { $("app").classList.add("hidden"); $("login").classList.remove("hidden"); }

async function startDemo(reason, email) {
  demo = true; api = demoApi(email || "abdallahsad35@gmail.com");
  const people = api._people();
  setDemoBar("");
  const bar = $("demoBar");
  bar.innerHTML = `${esc(reason || "نسخة تجريبية")} — بيانات وهمية، ومفيش حاجة بتتحفظ. شوف كأنك: <select id="demoAs" style="font:inherit;border-radius:6px;border:1px solid #e0c48c;background:#fff">` +
    people.map(([e, n]) => `<option value="${esc(e)}" ${e === (email || "abdallahsad35@gmail.com") ? "selected" : ""}>${esc(n)}</option>`).join("") + `</select>`;
  $("demoAs").onchange = e => { api = demoApi(e.target.value); boot(); };
  await boot();
}

async function boot() {
  try { me = await api.me(); }
  catch (e) {
    const m = (e.message || "") + (e.code || "");
    if (!demo && (/PGRST202|Could not find the function|42883|does not exist/.test(m))) {
      toast("النظام مش متجهّز على السيرفر — كلّم عبدالله"); return showLogin();
    }
    toast(arErr(e)); return showLogin();
  }
  if (!me.companies || !me.companies.length) { toast("حسابك لسه مالوش صلاحية في أي شركة — كلّم عبدالله"); }
  $("login").classList.add("hidden"); $("app").classList.remove("hidden");
  $("whoName").textContent = me.name || me.email;
  const canBoard = me.is_admin || Object.values(me.perms || {}).some(p => p.tasks === "approve");
  document.querySelector('[data-r="board"]').classList.toggle("hidden", !canBoard);
  document.querySelector('[data-r="admin"]').classList.toggle("hidden", !me.is_admin);
  if (!demo && "serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  refreshBell(); route();
}

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault(); $("loginErr").textContent = "";
  if (!sb) sb = makeSb();
  if (!sb) { $("loginErr").textContent = "مكتبة الاتصال ما اتحمّلتش — جرّب تاني"; return; }
  $("loginBtn").disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
  $("loginBtn").disabled = false;
  if (error) { $("loginErr").textContent = arErr(error); return; }
  demo = false; api = realApi(); boot();
});
function ensureSb() { if (!sb) sb = makeSb(); return sb; }
$("signupBtn").onclick = async () => {
  $("loginErr").textContent = "";
  const email = $("email").value.trim(), password = $("password").value;
  if (!email || password.length < 8) { $("loginErr").textContent = "اكتب إيميلك وباسورد 8 حروف أو أكتر، وبعدين دوس «إنشاء حساب جديد»"; return; }
  if (!ensureSb()) { $("loginErr").textContent = "مكتبة الاتصال ما اتحمّلتش — جرّب تاني"; return; }
  $("signupBtn").disabled = true;
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  $("signupBtn").disabled = false;
  if (error) { $("loginErr").textContent = arErr(error); return; }
  if (data.session) { demo = false; api = realApi(); boot(); toast("اتعمل حسابك — الأدمن هيديك الصلاحيات"); }
  else toast("اتعمل حسابك ✓ افتح إيميلك وأكّد، وبعدين ادخل. الأدمن هيديك الصلاحيات");
};
$("resetBtn").onclick = async () => {
  $("loginErr").textContent = "";
  const email = $("email").value.trim();
  if (!email) { $("loginErr").textContent = "اكتب إيميلك الأول"; return; }
  if (!ensureSb()) return;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) { $("loginErr").textContent = arErr(error); return; }
  toast("بعتنالك لينك تغيير الباسورد على الإيميل");
};
// the last home screen of this account, painted before anything comes back from the server (it is refreshed right after)
function paintHome(email) {
  try {
    if (!email || !["", "#dash"].includes(location.hash)) return;
    const c = JSON.parse(localStorage.getItem("aix.home." + email.toLowerCase()) || "null");
    if (!c || !c.html || Date.now() - c.at > 7 * 864e5) return;
    $("login").classList.add("hidden"); $("app").classList.remove("hidden"); $("whoName").textContent = c.name || "";
    $("view").innerHTML = c.html;
  } catch { /* no storage: normal load */ }
}
const forgetHome = () => { try { Object.keys(localStorage).filter(k => /^aix\.(home|fin)\./.test(k)).forEach(k => localStorage.removeItem(k)); } catch {} };
$("logoutBtn").onclick = async () => { forgetHome(); net.userSignOut = true; try { if (!demo) await sb.auth.signOut(); } finally { net.userSignOut = false; } demo = false; $("demoBar").classList.add("hidden"); location.hash = ""; showLogin(); };
$("bellBtn").onclick = () => { location.hash = "#notifications"; };
$("fab").onclick = () => openTaskForm();

// ---------------------------------------------------------------- helpers
function toast(m) { const t = $("toast"); t.textContent = m; t.classList.remove("hidden"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add("hidden"), 3200); }
const canTasks = (c, lv) => me.is_admin || ({ view: 1, edit: 2, approve: 3 }[me.perms?.[c]?.tasks] || 0) >= ({ view: 1, edit: 2, approve: 3 }[lv]);
const taskCompanies = () => (me.companies || []).filter(c => canTasks(c.id, "view"));
function companyChips(onPick) {
  const list = taskCompanies(); if (list.length < 2) return "";
  setTimeout(() => document.querySelectorAll("[data-co]").forEach(b => b.onclick = () => { company = b.dataset.co; onPick(); }));
  return `<div class="chips">` + [{ id: "", name: "كل الشركات" }, ...list].map(c =>
    `<button class="chip" data-co="${esc(c.id)}" aria-pressed="${company === c.id}">${esc(c.name)}</button>`).join("") + `</div>`;
}
async function refreshBell() {
  try { const n = await api.notifications(); unread = n.filter(x => !x.read_at).length; } catch { unread = 0; }
  $("bellCount").textContent = unread; $("bellCount").classList.toggle("hidden", !unread);
}
// Every sheet gets a sticky ✕ at the top. It does exactly what the sheet's own «إلغاء» / «قفل» button does (it clicks it,
// so any extra clean-up that button has runs too); a sheet without one closes as a tap on the backdrop does.
function sheet(html) { $("sheet").innerHTML = `<div class="sheet-bg" id="sheetBg"><div class="sheet" role="dialog" aria-modal="true"><div class="sheet-x"><button type="button" id="sheetX" aria-label="قفل" title="قفل">✕</button></div>${html}</div></div>`;
  $("sheetBg").addEventListener("click", e => { if (e.target.id === "sheetBg") closeSheet(); });
  $("sheetX").onclick = () => {
    const c = [...document.querySelectorAll("#sheet .sheet button.btn.line")].filter(b => ["إلغاء", "قفل"].includes(b.textContent.trim())).pop();
    if (c) c.click(); else $("sheetBg").click(); }; }
const closeSheet = () => { $("sheet").innerHTML = ""; };
function ask(title, placeholder) { return new Promise(res => {
  sheet(`<h2>${esc(title)}</h2><div class="form"><textarea id="askIn" placeholder="${esc(placeholder || "")}"></textarea></div>
    <div class="actions"><button class="btn" id="askOk">تمام</button><button class="btn line" id="askNo">إلغاء</button></div>`);
  $("askIn").focus(); $("askOk").onclick = () => { const v = $("askIn").value.trim(); closeSheet(); res(v || null); };
  $("askNo").onclick = () => { closeSheet(); res(null); }; }); }

// ---------------------------------------------------------------- router
window.addEventListener("hashchange", () => api && me && route());
function route() {
  const [r, arg] = (location.hash.slice(1) || "today").split("/");
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === r ? "page" : "false"));
  $("fab").classList.toggle("hidden", !["today", "board"].includes(r) || !taskCompanies().length);
  closeSheet(); window.scrollTo(0, 0);
  if (r === "task" && arg) return viewTask(arg);
  if (r === "board") return viewBoard();
  if (r === "notifications") return viewNotifications();
  if (r === "admin") return viewAdmin();
  return viewToday();
}

// ---------------------------------------------------------------- task card
function taskCard(t, opts = {}) {
  const closed = ["done", "cancelled"].includes(t.status);
  const cls = ["card", "task", t.overdue ? "overdue" : "", t.status === "blocked" ? "blocked" : "", t.status === "review" ? "review" : "", closed ? "closed" : ""].join(" ");
  const who = t.mine ? (t.assigned_by !== t.assignee ? "من " + esc(t.assigned_by_name) : "لنفسي") : "على " + esc(t.assignee_name);
  const canAct = (t.mine || t.can_manage) && !closed && t.status !== "review";
  const btn = (s, label, c) => `<button class="st ${c || ""}" data-id="${esc(t.id)}" data-s="${s}" aria-pressed="${t.status === s}">${label}</button>`;
  return `<article class="${cls}">
    <div class="top"><h3 data-open="${esc(t.id)}">${esc(t.title)}</h3><span class="pill ${t.status}">${STATUS[t.status]}</span></div>
    <div class="meta">
      ${t.overdue ? `<span class="late">${lateText(t)}</span>` : `<span>${esc(dueText(t))}</span>`}
      <span>${who}</span>
      ${opts.showCo !== false && taskCompanies().length > 1 ? `<span class="tag co">${esc(t.company_name)}</span>` : ""}
      ${t.priority === "urgent" ? `<span class="tag urgent">عاجلة</span>` : t.priority === "high" ? `<span class="tag high">مهمة</span>` : ""}
      ${t.important ? `<span class="tag imp">محتاجة موافقة</span>` : ""}
      ${t.comments ? `<span>💬 ${t.comments}</span>` : ""}${t.has_proof ? `<span>📷</span>` : ""}
    </div>
    ${t.status === "blocked" && t.blocked_reason ? `<div class="why">واقفة: ${esc(t.blocked_reason)}</div>` : ""}
    ${canAct ? `<div class="status-row">${btn("doing", "شغال")}${btn("blocked", "واقفة", "blk")}${btn("done", "خلصت", "done")}</div>` : ""}
    ${t.status === "review" && t.can_manage ? `<div class="status-row"><button class="st done" data-approve="${esc(t.id)}">موافق</button><button class="st" data-reject="${esc(t.id)}">ارفض</button></div>` : ""}
  </article>`;
}
function wireCards(reload) {
  document.querySelectorAll("[data-open]").forEach(h => h.onclick = () => { location.hash = "#task/" + h.dataset.open; });
  document.querySelectorAll(".st[data-s]").forEach(b => b.onclick = async () => {
    let reason = null;
    if (b.dataset.s === "blocked") { reason = await ask("واقفة ليه؟", "مثلاً: مستني خامات / العميل مش موجود"); if (!reason) return; }
    try { const s = await api.setStatus(b.dataset.id, b.dataset.s, reason);
      toast(s === "review" ? "اتبعتت للي ادّاها عشان يوافق" : "الحالة: " + STATUS[s]); reload(); refreshBell(); }
    catch (e) { toast(arErr(e)); }
  });
  document.querySelectorAll("[data-approve]").forEach(b => b.onclick = async () => {
    try { await api.approve(b.dataset.approve, true); toast("اتوافق — المهمة اتقفلت"); reload(); } catch (e) { toast(arErr(e)); } });
  document.querySelectorAll("[data-reject]").forEach(b => b.onclick = async () => {
    const n = await ask("رافض ليه؟", "اكتب المطلوب يتعمل"); if (!n) return;
    try { await api.approve(b.dataset.reject, false, n); toast("رجعت «شغال»"); reload(); } catch (e) { toast(arErr(e)); } });
}

// ---------------------------------------------------------------- «شغلي النهارده»
async function viewToday() {
  const v = $("view");
  const hello = `<div class="hello"><h2>أهلاً ${esc((me.name || "").split(" ")[0])} 👋</h2>
    <p>${fmt(Date.now(), { weekday: "long", day: "numeric", month: "long" })} — ده المطلوب منك</p></div>`;
  if (!taskCompanies().length) { v.innerHTML = hello + `<div class="empty">لسه مالكش صلاحية «المهام» في أي شركة. عبدالله يضيفها من شاشة الأدمن.</div>`; return; }
  v.innerHTML = hello + `<div class="empty">بيحمّل…</div>`;
  let rows; try { rows = await api.myTasks(company); } catch (e) { v.innerHTML = hello + `<div class="empty">${esc(arErr(e))}</div>`; return; }
  const today = dayKey(Date.now());
  const mine = rows.filter(t => t.mine), given = rows.filter(t => !t.mine);
  const open = mine.filter(t => !["done", "cancelled", "review"].includes(t.status));
  const g = {
    late: open.filter(t => t.overdue),
    today: open.filter(t => !t.overdue && t.due_at && dayKey(t.due_at) <= today),
    next: open.filter(t => !t.overdue && t.due_at && dayKey(t.due_at) > today),
    nodate: open.filter(t => !t.due_at),
  };
  const toApprove = given.filter(t => t.status === "review");
  const waiting = mine.filter(t => t.status === "review");
  const doneToday = rows.filter(t => t.status === "done" && t.mine);
  const givenOpen = given.filter(t => !["done", "cancelled", "review"].includes(t.status));
  const sec = (title, list, red) => list.length ? `<div class="sec ${red ? "red" : ""}"><span>${title}</span><span>${list.length}</span></div>` + list.map(t => taskCard(t)).join("") : "";
  v.innerHTML = hello + companyChips(viewToday) +
    `<div class="counters">
      <div class="counter red"><b>${g.late.length}</b><small>متأخر</small></div>
      <div class="counter"><b>${g.today.length}</b><small>النهارده</small></div>
      <div class="counter amber"><b>${open.filter(t => t.status === "blocked").length}</b><small>واقف</small></div>
      <div class="counter"><b>${doneToday.length}</b><small>خلص</small></div></div>` +
    (toApprove.length ? sec("مستنية موافقتك", toApprove) : "") +
    sec("متأخر", g.late, true) + sec("النهارده", g.today) + sec("الجاي", g.next) + sec("من غير ميعاد", g.nodate) +
    sec("مستنية موافقة اللي ادّاها", waiting) + sec("مهام إنت اديتها", givenOpen) + sec("خلصت", doneToday) +
    (!open.length && !toApprove.length && !givenOpen.length ? `<div class="empty">مفيش مهام مفتوحة عليك 🎉<br>اضغط + عشان تضيف مهمة</div>` : "");
  wireCards(viewToday);
}

// ---------------------------------------------------------------- add / edit task (target: under a minute)
async function openTaskForm(t, forOther) {
  const comps = taskCompanies(); if (!comps.length) return toast("مالكش صلاحية المهام");
  let co = t?.company || company || comps[0].id;
  const dues = [["النهارده 6م", () => cairoAt(0, 18)], ["بكرة 12ظ", () => cairoAt(1, 12)], ["بعد بكرة", () => cairoAt(2, 12)],
                ["بعد أسبوع", () => cairoAt(7, 12)], ["من غير ميعاد", () => null]];
  let due = t ? t.due_at : cairoAt(0, 18).toISOString(), priority = t?.priority || "normal";
  sheet(`<h2>${t ? "تعديل مهمة" : forOther ? "مهمة لشخص" : "مهمة جديدة"}</h2>
    <form class="form" id="tf">
      <label for="tTitle">المطلوب إيه؟</label>
      <input type="text" id="tTitle" required maxlength="200" value="${esc(t?.title || "")}" placeholder="مثلاً: تركيب 6 سويتشات شقة المعادي">
      ${comps.length > 1 ? `<label for="tCo">الشركة</label><select id="tCo" ${t ? "disabled" : ""}>${comps.map(c => `<option value="${esc(c.id)}" ${c.id === co ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>` : ""}
      <label for="tWho">على مين؟</label><select id="tWho"></select>
      <label>الميعاد</label>
      <div class="row" id="tDues">${dues.map(([l], i) => `<button type="button" class="chip" data-d="${i}">${l}</button>`).join("")}</div>
      <input type="datetime-local" id="tDue" value="${esc(toLocalInput(due))}" style="margin-top:8px">
      <label>الأولوية</label>
      <div class="row" id="tPr">${["normal", "high", "urgent", "low"].map(p => `<button type="button" class="chip" data-p="${p}" aria-pressed="${p === priority}">${PRIORITY[p]}</button>`).join("")}</div>
      <label class="check appr-opt"><input type="checkbox" id="tImp" ${t?.important ? "checked" : ""}>
        <span><b>محتاجة موافقتي لما تخلص</b><small>لما يدوس «خلصت» بتجيلك إنت الأول توافق أو ترفض</small></span></label>
      <label for="tDet">تفاصيل (اختياري)</label><textarea id="tDet" maxlength="4000">${esc(t?.details || "")}</textarea>
      <div class="actions"><button class="btn lime" type="submit" id="tSave">${t ? "حفظ" : "إضافة"}</button><button class="btn line" type="button" id="tCancel">إلغاء</button></div>
    </form>`);
  const fillPeople = async () => {
    const sel = $("tWho"); sel.innerHTML = `<option>بيحمّل…</option>`;
    let ppl = []; try { ppl = await api.people(co); } catch (e) { toast(arErr(e)); }
    if (!ppl.some(p => p.email === me.email)) ppl.unshift({ email: me.email, name: me.name });
    const canOthers = canTasks(co, "edit"), pick = forOther && !t && canOthers;
    sel.innerHTML = (pick ? `<option value="" selected>— اختار الشخص —</option>` : "") + ppl.filter(p => canOthers || p.email === me.email)
      .map(p => `<option value="${esc(p.email)}" ${!pick && (t ? t.assignee : me.email) === p.email ? "selected" : ""}>${esc(p.email === me.email ? "أنا (" + (me.name || "") + ")" : p.name)}</option>`).join("");
    sel.required = pick;
  };
  fillPeople();
  if ($("tCo")) $("tCo").onchange = e => { co = e.target.value; fillPeople(); };
  document.querySelectorAll("#tDues [data-d]").forEach(b => b.onclick = () => {
    const d = dues[+b.dataset.d][1](); due = d ? d.toISOString() : null; $("tDue").value = toLocalInput(due);
    document.querySelectorAll("#tDues .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  $("tDue").onchange = e => { due = fromLocalInput(e.target.value); };
  document.querySelectorAll("#tPr [data-p]").forEach(b => b.onclick = () => { priority = b.dataset.p;
    document.querySelectorAll("#tPr .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  $("tCancel").onclick = closeSheet;
  setTimeout(() => $("tTitle").focus(), 50);
  $("tf").onsubmit = async e => {
    e.preventDefault(); $("tSave").disabled = true;
    try {
      const id = await api.taskSave({ id: t?.id, company: co, title: $("tTitle").value, details: $("tDet").value,
        assignee: $("tWho").value, due_at: $("tDue").value ? fromLocalInput($("tDue").value) : null, priority, important: $("tImp").checked });
      closeSheet(); toast(t ? "اتحفظت" : "المهمة اتضافت"); refreshBell();
      if (t) viewTask(id); else route();
    } catch (err) { toast(arErr(err)); $("tSave").disabled = false; }
  };
}

// ---------------------------------------------------------------- task detail
async function viewTask(id) {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let t; try { t = await api.taskGet(id); } catch (e) { v.innerHTML = `<div class="empty">${esc(arErr(e))}</div>`; return; }
  const mgr = t.my_role === "manager", closed = ["done", "cancelled"].includes(t.status);
  v.innerHTML = `<div class="card detail">
    <a href="#today" style="font-size:13px;color:var(--muted)">→ رجوع</a>
    <h2>${esc(t.title)}</h2><span class="pill ${t.status}">${STATUS[t.status]}</span>
    ${t.overdue ? ` <span class="tag urgent">${lateText(t)}</span>` : ""}
    <dl class="kv">
      <dt>الشركة</dt><dd>${esc(t.company_name)}</dd>
      <dt>على</dt><dd>${esc(t.assignee_name)}</dd>
      <dt>ادّاها</dt><dd>${esc(t.assigned_by_name)}</dd>
      <dt>الميعاد</dt><dd>${esc(dueText(t))}</dd>
      <dt>الأولوية</dt><dd>${PRIORITY[t.priority]}${t.important ? " — محتاجة موافقة " + esc(t.assigned_by_name) : ""}</dd>
      ${t.blocked_reason ? `<dt>واقفة ليه</dt><dd>${esc(t.blocked_reason)}</dd>` : ""}
    </dl>
    ${t.details ? `<p style="white-space:pre-wrap">${esc(t.details)}</p>` : ""}
    ${!closed && t.status !== "review" ? `<div class="status-row">
      <button class="st" data-id="${esc(t.id)}" data-s="doing" aria-pressed="${t.status === "doing"}">شغال</button>
      <button class="st blk" data-id="${esc(t.id)}" data-s="blocked" aria-pressed="${t.status === "blocked"}">واقفة</button>
      <button class="st done" data-id="${esc(t.id)}" data-s="done">خلصت</button></div>` : ""}
    ${t.status === "review" && mgr ? `<div class="status-row"><button class="st done" data-approve="${esc(t.id)}">موافق — اقفلها</button><button class="st" data-reject="${esc(t.id)}">ارفض ورجّعها</button></div>` : ""}
    ${t.status === "review" && !mgr ? `<p class="hint">مستنية موافقة ${esc(t.assigned_by_name)}</p>` : ""}
    <div class="proof"><label class="sec" style="margin-top:16px">صورة الإثبات</label>
      ${t.proof_photo ? `<img src="${esc(t.proof_photo)}" alt="صورة إثبات">` : `<p class="hint">مفيش صورة لسه</p>`}
      <label class="btn line sm" style="display:inline-block;margin-top:8px">📷 ${t.proof_photo ? "غيّر الصورة" : "صوّر / ارفع صورة"}
        <input type="file" accept="image/*" capture="environment" id="proofIn" hidden></label></div>
    <div class="sec">التعليقات والسجل</div>
    <ul class="comments">${t.comments.map(c => `<li class="${c.kind !== "comment" ? "sys" : ""}"><small>${esc(c.by_name)} · ${ago(c.at)}</small>${esc(c.body)}</li>`).join("") || `<li class="sys">مفيش تعليقات</li>`}</ul>
    <form class="cbox" id="cf"><input id="cIn" placeholder="اكتب تعليق…" maxlength="2000"><button class="btn sm">ابعت</button></form>
    ${mgr && !closed ? `<div class="actions"><button class="btn line" id="edBtn">تعديل</button><button class="btn line" id="cnBtn" style="color:var(--red)">تراجع عن المهمة</button></div>` : ""}
    ${mgr && closed ? `<div class="actions"><button class="btn line" id="roBtn">افتحها تاني</button></div>` : ""}
  </div>`;
  const reload = () => viewTask(id);
  wireCards(reload);
  $("cf").onsubmit = async e => { e.preventDefault(); const b = $("cIn").value.trim(); if (!b) return;
    try { await api.comment(id, b); reload(); } catch (err) { toast(arErr(err)); } };
  $("proofIn").onchange = async e => { const f = e.target.files[0]; if (!f) return; toast("بيرفع الصورة…");
    try { await api.setProof(id, await compress(f)); toast("الصورة اترفعت"); reload(); } catch (err) { toast(arErr(err)); } };
  if ($("edBtn")) $("edBtn").onclick = () => openTaskForm(t);
  if ($("cnBtn")) $("cnBtn").onclick = async () => { if (!confirm("تتراجع عن المهمة دي؟")) return;
    try { await api.setStatus(id, "cancelled"); toast("اتراجعت"); reload(); } catch (err) { toast(arErr(err)); } };
  if ($("roBtn")) $("roBtn").onclick = async () => { try { await api.setStatus(id, "doing"); reload(); } catch (err) { toast(arErr(err)); } };
}
function compress(file) { return new Promise((res, rej) => {
  const img = new Image(); img.onload = () => { const max = 1280, k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); res(c.toDataURL("image/jpeg", 0.7)); };
  img.onerror = () => rej(new Error("الصورة مش مقروءة")); img.src = URL.createObjectURL(file); }); }

// ---------------------------------------------------------------- manager board
async function viewBoard() {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let rows; try { rows = await api.board(company); } catch (e) { v.innerHTML = `<div class="empty">${esc(arErr(e))}</div>`; return; }
  const open = rows.filter(t => !["done", "cancelled"].includes(t.status));
  const late = open.filter(t => t.overdue), blocked = open.filter(t => t.status === "blocked"), review = open.filter(t => t.status === "review");
  const byPerson = {};
  open.forEach(t => (byPerson[t.assignee] ||= { name: t.assignee_name, list: [] }).list.push(t));
  const line = t => `<div class="bline" data-open="${esc(t.id)}"><div class="l"><div>${esc(t.title)}</div>
      <small>${esc(t.company_name)} · من ${esc(t.assigned_by_name)}${t.status === "blocked" ? " · واقفة: " + esc(t.blocked_reason || "") : ""}</small></div>
      <div style="text-align:left;white-space:nowrap">${t.overdue ? `<span class="late">${lateText(t)}</span>` : `<small>${esc(dueText(t))}</small>`}<br><span class="pill ${t.status}">${STATUS[t.status]}</span></div></div>`;
  const people = Object.values(byPerson).sort((a, b) => b.list.filter(x => x.overdue).length - a.list.filter(x => x.overdue).length || b.list.length - a.list.length);
  v.innerHTML = `<div class="hello"><h2>لوحة المدير</h2><p>كل المهام المفتوحة — متقسمة بالشخص والشركة</p></div>` + companyChips(viewBoard) +
    `<div class="counters"><div class="counter"><b>${open.length}</b><small>مفتوحة</small></div>
      <div class="counter red"><b>${late.length}</b><small>متأخرة</small></div>
      <div class="counter amber"><b>${blocked.length}</b><small>واقفة</small></div>
      <div class="counter"><b>${review.length}</b><small>مستنية موافقة</small></div></div>` +
    (review.filter(t => t.can_manage).length ? `<div class="sec"><span>مستنية موافقتك</span></div>` + review.filter(t => t.can_manage).map(t => taskCard(t)).join("") : "") +
    (late.length ? `<div class="sec red"><span>المتأخر</span><span>${late.length}</span></div><div class="card">${late.map(line).join("")}</div>` : "") +
    (blocked.length ? `<div class="sec"><span>الواقف</span><span>${blocked.length}</span></div><div class="card">${blocked.map(line).join("")}</div>` : "") +
    `<div class="sec"><span>بالشخص</span><span>${people.length}</span></div>` +
    (people.map(p => { const l = p.list.filter(x => x.overdue).length, b = p.list.filter(x => x.status === "blocked").length;
      const cos = {}; p.list.forEach(t => cos[t.company_name] = (cos[t.company_name] || 0) + 1);
      return `<details class="person" ${l ? "open" : ""}><summary><span>${esc(p.name)}<br><small style="color:var(--muted);font-weight:400">${Object.entries(cos).map(([c, n]) => esc(c) + " " + n).join(" · ")}</small></span>
        <span class="nums"><span>${p.list.length} مفتوحة</span>${l ? `<span class="r">${l} متأخرة</span>` : ""}${b ? `<span class="a">${b} واقفة</span>` : ""}</span></summary>
        <div class="list">${p.list.map(line).join("")}</div></details>`; }).join("") || `<div class="empty">مفيش مهام مفتوحة</div>`) +
    (rows.length - open.length ? `<div class="sec"><span>خلصت/اتراجعت آخر 7 أيام</span><span>${rows.length - open.length}</span></div><div class="card">${rows.filter(t => !open.includes(t)).map(line).join("")}</div>` : "");
  wireCards(viewBoard);
}

// ---------------------------------------------------------------- notifications
const NOTI_IC = [["task.reminder", "🗓️"], ["task", "☑"], ["stock", "📦"], ["sale", "💰"], ["purchase", "🛒"], ["import", "🚢"], ["install", "🔧"], ["crm", "📞"], ["decision", "⚖️"]];
const notiIcon = k => (NOTI_IC.find(([p]) => String(k || "").startsWith(p)) || [0, "🔔"])[1];
async function viewNotifications() {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let list = []; try { list = await api.notifications(); } catch (e) { v.innerHTML = `<div class="empty">${esc(arErr(e))}</div>`; return; }
  const pushState = !("serviceWorker" in navigator && "PushManager" in window) ? "الموبايل ده مش بيدعم الإشعارات (على آيفون: ضيف التطبيق للشاشة الرئيسية الأول)"
    : Notification.permission === "granted" ? "مفعّلة على الجهاز ده" : "";
  v.innerHTML = `<div class="hello"><h2>الإشعارات</h2><p>مهمة جديدة، اتأخرت، خلصت، واقفة، تعليق</p></div>
    <div class="card"><b>إشعارات الموبايل (Push)</b><p class="hint" id="pushHint">${esc(pushState)}</p>
      ${pushState ? "" : `<button class="btn lime sm" id="pushBtn">شغّل الإشعارات على الجهاز ده</button>`}</div>
    <div class="card">${list.map(n => `<div class="noti ${n.read_at ? "" : "unread"}" ${n.kind === "task.reminder" ? `data-route="agenda"` : n.ref?.task ? `data-open="${esc(n.ref.task)}"` : n.ref?.route ? `data-route="${esc(n.ref.route)}"` : ""}>
      <b><span class="nic">${notiIcon(n.kind)}</span> ${esc(n.title)}</b><p>${esc(n.body || "")}</p><small>${ago(n.created_at)}</small></div>`).join("") || `<div class="empty">مفيش إشعارات</div>`}</div>`;
  document.querySelectorAll(".noti[data-open]").forEach(n => n.onclick = () => { location.hash = "#task/" + n.dataset.open; });
  document.querySelectorAll(".noti[data-route]").forEach(n => n.onclick = () => { location.hash = "#" + n.dataset.route; });
  if ($("pushBtn")) $("pushBtn").onclick = enablePush;
  if (list.some(n => !n.read_at)) { try { await api.notificationsRead(null); } catch {} refreshBell(); }
}
async function enablePush() {
  if (demo) return toast("في النسخة التجريبية الإشعارات بتبان هنا بس");
  try {
    let j = {};
    try { const { data } = await sb.rpc("sys_push_public_key"); j = { publicKey: data }; } catch {}
    if (!j.publicKey) { const r = await fetch(PUSH_FN).catch(() => null); j = r && r.ok ? await r.json().catch(() => ({})) : {}; }
    if (!j.publicKey) { $("pushHint").textContent = "إشعارات الموبايل لسه مش متظبطة على السيرفر (محتاج مفتاح من عبدالله). الإشعارات جوه التطبيق شغالة."; return; }
    if (await Notification.requestPermission() !== "granted") return toast("لازم توافق على الإشعارات من المتصفح");
    const reg = await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(j.publicKey.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((j.publicKey.length + 3) % 4)), c => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api.pushSubscribe(sub.toJSON()); $("pushHint").textContent = "مفعّلة على الجهاز ده"; $("pushBtn").remove(); toast("الإشعارات اتفعّلت");
  } catch (e) { toast(arErr(e)); }
}

// ---------------------------------------------------------------- admin: people & permissions
async function viewAdmin() {
  const v = $("view"); if (!me.is_admin) { v.innerHTML = `<div class="empty">الشاشة دي للأدمن بس</div>`; return; }
  v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let people, acts = [];
  try { people = await api.adminPeople(); } catch (e) { v.innerHTML = `<div class="empty">${esc(arErr(e))}</div>`; return; }
  try { acts = await api.activity(); } catch {}
  const comps = me.companies || [];
  v.innerHTML = `<div class="hello"><h2>الأدمن — الناس والصلاحيات</h2><p>يشوف ‹ يعدّل ‹ يوافق. الأدمن بيشوف ويعدّل كل حاجة في كل الشركات.</p></div>
    <div class="card"><b>ضيف شخص / أدمن</b><p class="hint">الإيميل لازم يكون نفس إيميل حسابه في فريق AIX. إيميل أيمن: مش موجود — أول ما يوصل اكتبه هنا وعلّم «أدمن».</p>
      <form class="form" id="addF"><input type="email" id="addEmail" class="ltr" placeholder="name@example.com" required>
      <label class="check"><input type="checkbox" id="addAdmin"> أدمن (زي عبدالله)</label>
      <label for="addCo">أو صلاحية «المهام» في شركة</label>
      <div class="row"><select id="addCo" style="flex:1">${comps.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select>
      <select id="addLv" style="flex:1"><option value="view">يشوف مهامه</option><option value="edit">يدي مهام</option><option value="approve">مدير (يوافق ويشوف الكل)</option></select></div>
      <div class="actions"><button class="btn lime">إضافة</button></div></form></div>
    <div class="chips">${comps.map((c, i) => `<button class="chip" data-ac="${esc(c.id)}" aria-pressed="${i === 0}">${esc(c.name)}</button>`).join("")}</div>
    <div id="admList"></div>
    <div class="sec"><span>مين عمل إيه وامتى</span></div>
    <div class="card">${acts.map(a => `<div class="act">${esc(a.summary)}<br><small>${esc(a.actor || "")} · ${ago(a.at)}</small></div>`).join("") || `<div class="empty">مفيش نشاط لسه</div>`}</div>`;
  let ac = comps[0]?.id;
  const renderPeople = () => {
    $("admList").innerHTML = people.map(p => `<div class="card adm-person"><div class="head"><span><b>${esc(p.name)}</b><small class="ltr">${esc(p.email)}</small></span>
      <label class="switch"><input type="checkbox" data-adm="${esc(p.email)}" ${p.is_admin ? "checked" : ""}> أدمن</label></div>
      ${p.is_admin ? `<p class="hint">أدمن — كل الصلاحيات في كل الشركات</p>` : `<div class="tbl-wrap"><table class="perm"><tbody>${MODULES.map(([m, l]) =>
        `<tr><th>${l}</th><td><select data-pe="${esc(p.email)}" data-pm="${m}">${LEVELS.map(([lv, ll]) =>
          `<option value="${lv}" ${(p.perms?.[ac]?.[m] || "") === lv ? "selected" : ""}>${ll}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>`}
    </div>`).join("");
    document.querySelectorAll("[data-adm]").forEach(c => c.onchange = async () => {
      try { await api.setAdmin(c.dataset.adm, c.checked); toast("اتحفظ"); viewAdmin(); } catch (e) { c.checked = !c.checked; toast(arErr(e)); } });
    document.querySelectorAll("[data-pe]").forEach(s => s.onchange = async () => {
      try { await api.setPermission(ac, s.dataset.pe, s.dataset.pm, s.value || null); toast("اتحفظ");
        const p = people.find(x => x.email === s.dataset.pe); p.perms[ac] = p.perms[ac] || {}; if (s.value) p.perms[ac][s.dataset.pm] = s.value; else delete p.perms[ac][s.dataset.pm];
      } catch (e) { toast(arErr(e)); } });
  };
  renderPeople();
  document.querySelectorAll("[data-ac]").forEach(b => b.onclick = () => { ac = b.dataset.ac;
    document.querySelectorAll("[data-ac]").forEach(x => x.setAttribute("aria-pressed", x === b)); renderPeople(); });
  $("addF").onsubmit = async e => { e.preventDefault(); const em = $("addEmail").value.trim().toLowerCase();
    try { if ($("addAdmin").checked) await api.setAdmin(em, true); else await api.setPermission($("addCo").value, em, "tasks", $("addLv").value);
      toast("اتضاف — مفيش دعوة بتتبعت، هو بيدخل بحسابه"); viewAdmin(); } catch (err) { toast(arErr(err)); } };
}

// ---------------------------------------------------------------- start
(async function start() {
  const params = new URLSearchParams(location.search);
  if (!window.supabase) { showLogin(); $("loginErr").textContent = "مكتبة الاتصال ما اتحمّلتش — اتأكد من النت وجرّب تاني"; return; }
  sb = makeSb();
  sb.auth.onAuthStateChange(async ev => {
    // back to the login screen only on a real sign-out (or an invalid refresh token, which supabase-js reports the same way): never on a network error
    if (ev === "SIGNED_OUT" && !net.userSignOut && !demo && !$("app").classList.contains("hidden")) {
      logClientError("signed_out", "unexpected SIGNED_OUT");
      showLogin(); toast("الجلسة خلصت — ادخل تاني");
      return;
    }
    if (ev === "SIGNED_IN") setTimeout(flushErrors, 2000);
    if (ev !== "PASSWORD_RECOVERY") return;
    const p = window.prompt("اكتب الباسورد الجديد (8 حروف أو أكتر)");
    if (!p || p.length < 8) return toast("الباسورد لازم 8 حروف أو أكتر — اطلب اللينك تاني");
    const { error } = await sb.auth.updateUser({ password: p });
    toast(error ? arErr(error) : "اتغيّر الباسورد ✓");
  });
  const { data } = await sb.auth.getSession();
  if (data?.session) { paintHome(data.session.user?.email); api = realApi(); return boot(); }
  showLogin();
})();
