// نظام AIX — المرحلة 3: داشبورد أنظم، مهام العملاء ونموذج المكالمة/المعاينة، القرارات، الجرد والتحويل وسجل الحركات،
// وفي شاشة الأدمن: «اربط بحساب قديم»، أسامي الفريق، إعدادات الأسعار.
// Loaded after app.js, crm.js and ops.js (defer) and reuses their globals. Data only through sys_* RPCs (migration 121 + 114).
"use strict";

// ---------------------------------------------------------------- labels (same lists as the old CRM, crm-team.js)
const CT_TYPES = { first_call: "أول مكالمة", follow_up: "متابعة", schedule_visit: "تحديد معاينة", do_visit: "معاينة",
  prepare_quote: "تجهيز عرض سعر", quote_follow_up: "متابعة عرض سعر", collect_payment: "تحصيل", schedule_install: "تحديد تركيب" };
const CT_FORM = ["first_call", "follow_up", "schedule_visit", "quote_follow_up"]; // closed with the call form (the old complete_task)
const F_CH = [["call", "مكالمة"], ["whatsapp", "واتساب"], ["visit", "زيارة"], ["email", "إيميل"]];
const F_OUT = [["interested", "مهتم"], ["wants_visit", "عايز معاينة"], ["thinking", "بيفكر"], ["not_interested", "مش مهتم"], ["not_now", "مش دلوقتي"], ["no_answer", "مردش"]];
const F_LOST = [["price", "السعر"], ["competitor", "راح لمنافس"], ["not_serious", "مش جاد"], ["other", "سبب تاني"]];
const F_AREA = ["الشيخ زايد", "أكتوبر", "التجمع", "العاصمة", "أخرى"].map(a => [a, a]);
const F_UNIT = [["villa", "فيلا"], ["twin", "توين"], ["town", "تاون"], ["apartment", "شقة"], ["commercial", "تجاري"]];
const F_STAGE = [["core", "طوب أحمر"], ["finishing", "تشطيب"], ["lived_in", "ساكنين فيها"]];
const F_NEEDS = [["lighting", "إضاءة"], ["curtains", "ستاير"], ["ac", "تكييف"], ["cameras", "كاميرات"], ["intercom", "إنتركم"], ["locks", "كوالين"], ["sensors", "حساسات"], ["gate", "بوابة"]];
const F_BUDGET = [["<50", "أقل من 50 ألف"], ["50-150", "50–150 ألف"], ["150-300", "150–300 ألف"], ["300+", "أكتر من 300 ألف"]];
const MV_KIND = { in: "وارد", out: "صادر", adjust: "تسوية جرد", transfer_in: "تحويل وارد", transfer_out: "تحويل صادر" };

Object.assign(OPS_ERR, {
  "task not found": "المهمة مش موجودة", "task is closed": "المهمة اتقفلت قبل كده", "use the call form": "المهمة دي بتتقفل بنموذج المكالمة",
  "channel and outcome required": "اختار اتواصلت إزاي والنتيجة", "note required": "اكتب اللي حصل (3 حروف على الأقل)",
  "old crm refused": "الـ CRM القديم رفض العملية", "decision not found": "القرار ده اتاخد قبل كده", "choice required": "اختار قرار",
  "no account with this email": "مفيش حساب بالإيميل ده — لازم الشخص يعمل حساب الأول", "already linked": "الحساب ده مربوط بالفعل",
  "team member not found": "الاسم ده مش موجود في الفريق القديم (أو اتربط قبل كده)", "settings row not found": "إعدادات الأسعار مش موجودة في الداتابيز",
  "count is not a draft": "الجرد ده اترحّل قبل كده", "from and to must differ": "اختار مخزنين مختلفين", "item is not part of this count": "الصنف مش في الجرد ده",
  "warehouse not found in this company": "المخزن مش موجود", "bad email": "الإيميل مش مظبوط",
});
const p3Err = e => { const m = (e && (e.message || e)) + "", l = m.match(/email already linked: (.*)/);
  return l ? `الإيميل ده مربوط بالفعل باسم «${l[1]}»` : opsErr(e); };
const whenTxt = d => d ? fmt(d, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "من غير ميعاد";
const num0 = x => Number(String(x ?? 0).replace(/[^\d.-]/g, "")) || 0;

// ---------------------------------------------------------------- router
const P3_ROUTES = ["ctasks", "followups", "decisions", "counts", "count", "item", "moves"];
const routeBeforeP3 = route;
route = function () {
  const [r, arg] = (location.hash.slice(1) || "dash").split("/");
  if (!P3_ROUTES.includes(r)) return routeBeforeP3();
  const cl = document.querySelector('[data-r="clients"]'); if (cl && me) cl.classList.toggle("hidden", !salesLevel());
  const navKey = ["ctasks", "followups"].includes(r) ? "clients" : "more";
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === navKey ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); fabSync(r);
  const v = $("view"), no = t => { v.innerHTML = `<div class="empty">مالكش صلاحية «${t}». عبدالله يضيفها من شاشة الأدمن.</div>`; };
  if (r === "ctasks") return salesLevel() ? viewCTasks() : no("المبيعات");
  if (r === "followups") return salesLevel() ? viewFollowups(arg || "today") : no("المبيعات");
  if (r === "decisions") return me.is_admin ? viewDecisions() : (v.innerHTML = `<div class="empty">الشاشة دي للأدمن بس</div>`);
  if (!modCos("inventory").length) return no("المخزون");
  if (r === "counts") return viewCounts();
  if (r === "count" && arg) return viewCount(arg);
  if (r === "item" && arg) return viewItem(arg);
  return viewMoves();
};
const moreBeforeP3 = moreItems;
moreItems = function () {
  const items = moreBeforeP3();
  const at = Math.max(0, items.findIndex(x => x[2] === "installs"));
  if (salesLevel()) items.splice(at, 0, ["📞", "مهام العملاء", "ctasks", "المكالمات والمعاينات"]);
  if (me?.is_admin) items.splice(at + (salesLevel() ? 1 : 0), 0, ["⚖", "القرارات", "decisions", "مستنية رأيك"]);
  return items;
};

// ================================================================ الداشبورد
let dashWho = "";
// every number opens its own list (with the filter already set)
function openList(k) {
  const go = h => { location.hash = h; };
  const sales = f => { saleState.filter = f; go("#sales"); }, inst = f => { instState.q = ""; instState.status = f; go("#installs"); };
  const quotes = f => { listState.qq = ""; listState.qstatus = f; go("#quotes"); }, pur = f => { purState.q = ""; purState.filter = f; go("#purchases"); };
  ({
    fu_today: () => go("#followups/today"), fu_late: () => go("#followups/late"),
    ct_late: () => { ctState.who = dashWho; go("#ctasks"); }, ct_today: () => { ctState.who = dashWho; go("#ctasks"); },
    clients: () => go(me.is_admin && !dashWho ? "#clients/all" : "#clients"), unassigned: () => go("#clients/unassigned"),
    quotes_open: () => quotes(""), quotes_sent: () => quotes("sent"), disc: () => quotes("disc_pending"),
    accepted_no_sale: () => pickQuoteForSale(), due: () => sales("due"), sales: () => sales(""), month: () => sales(""),
    inst_progress: () => inst("in_progress"), inst_pending: () => inst("pending"), inst_today: () => inst("today"), inst_late: () => inst(""), no_tech: () => inst(""),
    stock: () => { stockQ = ""; go("#stock"); }, counts: () => go("#counts"),
    pur_nr: () => pur("not_received"), pur_due: () => pur("due"), pur_month: () => pur(""),
    tasks_late: () => go("#today"), tasks_today: () => go("#today"), to_approve: () => go("#today"), blocked: () => go("#today"), team_late: () => go("#board"),
    decisions: () => go("#decisions"),
  }[k] || (() => {}))();
}
// a section with numbers; when every number is zero it shrinks to one line
const dsec = (icon, title, cells, foot = "") => {
  const live = cells.filter(Boolean);
  if (!live.some(c => num0(c[1]))) return `<button class="dline" data-k="${esc(live[0]?.[0] || "")}"><span>${icon} ${title}</span><small>مفيش حاجة لسه</small></button>`;
  return `<section class="dsec"><h3>${icon} ${title}</h3><div class="dnums">${live.map(([k, n, l, c]) =>
    `<button data-k="${k}" class="${num0(n) ? c || "" : ""}"><b>${n}</b><small>${l}</small></button>`).join("")}</div>${foot}</section>`;
};
viewDash = async function () {
  const v = $("view"), hello = `<div class="hello"><h2>أهلاً ${esc((me.name || "").split(" ")[0])} 👋</h2>
    <p>${fmt(Date.now(), { weekday: "long", day: "numeric", month: "long" })}</p></div>`;
  busy(v, hello);
  let d; try { d = await rpc("sys_dash", { p_who: dashWho || null }); }
  catch (e) { if (here("dash")) oops(v, e, hello); return; }
  if (!here("dash")) return;
  const s = d.sales, i = d.installs, p = d.purchases, st = d.stock, t = d.tasks, who = d.who_name;

  const filter = d.is_admin && d.people?.length ? `<div class="dfilter"><label for="dWho">أرقام مين؟</label>
    <select id="dWho"><option value="">الكل</option>${d.people.map(x => `<option value="${esc(x.email)}" ${x.email === dashWho ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>` : "";

  // 1) the numbers row
  const kpi = [];
  if (s) kpi.push(["fu_today", s.fu_today, "متابعات النهارده", "blue"], ["fu_late", s.fu_late, "متابعات متأخرة", "red"],
    ["quotes_open", s.quotes_open, "عروض مفتوحة", "", money(s.quotes_value) + " ج"], ["due", money(s.due), "تحصيل متبقي (ج)", "red", s.due_count ? s.due_count + " بيعة" : ""]);
  if (i) kpi.push(["inst_progress", i.in_progress, "تركيبات جارية", "blue", i.pending ? i.pending + " مستنية" : ""]);
  const kpis = kpi.length ? `<div class="kpis">${kpi.map(([k, n, l, c, sub]) => `<button class="kpi ${num0(n) ? c || "" : ""}" data-k="${k}">
    <b>${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ""}</button>`).join("")}</div>` : "";

  // 2) «محتاج تتعمل النهارده»: only what is not zero
  const todo = [], add = (k, n, l, c) => { if (num0(n) > 0) todo.push([k, n, l, c]); };
  if (t) { add("tasks_late", t.late, "مهام متأخرة", "red"); add("tasks_today", t.today, "مهام النهارده", "blue"); add("to_approve", t.to_approve, "مهام مستنية موافقتك", "amber");
    add("blocked", t.blocked, "مهام واقفة", "amber"); if (t.team_late != null) add("team_late", t.team_late, "مهام متأخرة عند الفريق", "red"); }
  if (s) { add("ct_late", s.crm_tasks_late, "مكالمات ومعاينات متأخرة", "red"); add("ct_today", s.crm_tasks_today, "مكالمات ومعاينات النهارده", "blue");
    add("fu_late", s.fu_late, "عملاء متابعتهم متأخرة", "red"); add("fu_today", s.fu_today, "عملاء متابعتهم النهارده", "blue");
    if (s.discount_pending != null) add("disc", s.discount_pending, "خصومات مستنية موافقة", "amber");
    add("accepted_no_sale", s.accepted_no_sale, "عروض اتقبلت ولسه ما بقتش بيعة", "amber"); }
  if (d.decisions != null) add("decisions", d.decisions, "قرارات مستنياك", "amber");
  if (i) { add("inst_today", i.today, "تركيبات النهارده", "blue"); add("inst_late", i.late, "تركيبات متأخرة", "red"); add("no_tech", i.no_technician, "تركيبات من غير فني", "amber"); }
  if (p) add("pur_nr", p.not_received, "مشتريات مستنية استلام", "amber");
  if (st) add("counts", st.counts_open, "جرد مستني ترحيل", "amber");
  const today = `<section class="dsec today"><h3>🔥 محتاج تتعمل النهارده</h3>${todo.length
    ? `<div class="todo">${todo.map(([k, n, l, c]) => `<button data-k="${k}"><span class="n ${c || ""}">${n}</span><span>${l}</span><i>←</i></button>`).join("")}</div>`
    : `<p class="hint" style="margin:0">مفيش حاجة مستعجلة النهارده 👌</p>`}</section>`;

  // 3) the sections, in order of importance
  const secs = [];
  if (s) secs.push(dsec("💰", "المبيعات", [["clients", s.clients_open, "عميل مفتوح"], ["quotes_open", s.quotes_open, "عرض مفتوح"],
    ["quotes_open", money(s.quotes_value), "قيمة العروض (ج)"], ["month", money(s.month_sales), "بيعات الشهر (ج)"],
    ["month", money(s.month_collected), "اتحصّل الشهر (ج)"], ["due", money(s.due), "باقي تحصيل (ج)", "red"],
    s.unassigned != null ? ["unassigned", s.unassigned, "عميل مش متوزّع", "amber"] : null]));
  if (i) secs.push(dsec("🔧", "التركيبات", [["inst_progress", i.in_progress, "جارية", "blue"], ["inst_pending", i.pending, "مستنية"],
    ["inst_today", i.today, "النهارده"], ["inst_late", i.late, "متأخرة", "red"]]));
  if (st) secs.push(dsec("📦", "المخزن", [["stock", st.items, "صنف"], ["stock", money(st.qty), "قطعة"], ["stock", st.zero, "رصيده صفر", "amber"],
    ["stock", st.low, "تحت الحد الأدنى", "red"]], st.low_list.length ? `<p class="hint dfoot">ناقص: ${st.low_list.map(x => `${esc(x.name)} (${money(x.qty)})`).join("، ")}</p>` : ""));
  if (p) secs.push(dsec("🛒", "المشتريات", [["pur_nr", p.not_received, "مستنية استلام", "amber"], ["pur_due", money(p.due), "باقي للموردين (ج)", "red"],
    ["pur_month", money(p.month_total), "شراء الشهر (ج)"]]));
  if (d.finance && !dashWho) secs.push(`<div id="moneyCard"><section class="dsec"><h3>💵 الفلوس</h3><div class="hint">بيحمّل…</div></section></div>`);

  const nothing = !kpi.length && !secs.length && !t;
  v.innerHTML = hello + filter + (who ? `<div class="warn">بتشوف أرقام <b>${esc(who)}</b> بس. <a href="#dash" id="dAll">ارجع للكل</a></div>` : "") +
    (nothing ? `<div class="empty">حسابك لسه مالوش صلاحية على أي قسم — كلّم عبدالله.</div>` : kpis + today + secs.join(""));
  document.querySelectorAll("#view [data-k]").forEach(b => b.onclick = () => openList(b.dataset.k));
  if ($("dWho")) $("dWho").onchange = e => { dashWho = e.target.value; viewDash(); };
  if ($("dAll")) $("dAll").onclick = e => { e.preventDefault(); dashWho = ""; viewDash(); };
  if (d.finance && !dashWho) loadMoney();
};

// ================================================================ متابعات العملاء (النهارده / المتأخرة / الجاية)
async function viewFollowups(tab) {
  const v = $("view"), t = todayISO();
  const head = `<div class="tabs2"><a href="#followups/today" aria-current="${tab === "today"}">النهارده</a><a href="#followups/late" aria-current="${tab === "late"}">متأخرة</a>
    <a href="#followups/next" aria-current="${tab === "next"}">الجاية</a><a href="#ctasks">مهام العملاء</a></div>` +
    (dashWho ? `<div class="warn">عملاء ${esc(me.is_admin ? "الموظف اللي اخترته في الداشبورد" : "")} بس. <a href="#followups/${esc(tab)}" id="fuAll">الكل</a></div>` : "");
  busy(v, head);
  let res; try { res = await rpc("sys_crm_leads", { p_q: null, p_status: null, p_scope: salesLevel() === 9 ? "all" : "mine" }); }
  catch (e) { if (here("followups")) oops(v, e, head); return; }
  if (!here("followups")) return;
  const rows = res.rows.filter(l => l.next_follow_up && !["won", "lost"].includes(l.status) && (!dashWho || l.owner_email === dashWho)
      && (tab === "today" ? l.next_follow_up === t : tab === "late" ? l.next_follow_up < t : l.next_follow_up > t))
    .sort((a, b) => (a.next_follow_up < b.next_follow_up ? -1 : 1) * (tab === "late" ? -1 : 1));
  v.innerHTML = head + (rows.length ? rows.map(l => `<article class="card lead" data-lead="${esc(l.id)}">
      <div class="top"><h3>${esc(l.name)}</h3><span class="pill s-${esc(l.status)}">${esc(lbl(L_STATUS, l.status))}</span></div>
      <div class="meta"><span class="${l.next_follow_up < t ? "late" : ""}">متابعة: ${fmtDay(l.next_follow_up)}</span><span class="ltr">${esc(l.phone)}</span>
        ${salesLevel() === 9 ? `<span>${l.unassigned ? "مش متوزّع" : esc(l.owner_name || "")}</span>` : ""}</div>
      <div class="quick"><a href="tel:${esc(l.phone)}">☎ اتصال</a><a href="${waLink(l.phone)}" target="_blank" rel="noopener">✆ واتساب</a>
        ${salesLevel() >= 2 ? `<button data-call="${esc(l.id)}">📝 سجّل</button>` : ""}</div></article>`).join("")
    : `<div class="empty">${tab === "today" ? "مفيش متابعات النهارده 👌" : tab === "late" ? "مفيش متابعات متأخرة 👌" : "مفيش متابعات جاية متحددة"}</div>`);
  if ($("fuAll")) $("fuAll").onclick = e => { e.preventDefault(); dashWho = ""; viewFollowups(tab); };
  document.querySelectorAll(".quick a").forEach(a => a.addEventListener("click", e => e.stopPropagation()));
  document.querySelectorAll("[data-call]").forEach(b => b.onclick = e => { e.stopPropagation();
    const l = rows.find(x => x.id === b.dataset.call); openCallForm({ lead: l, done: () => viewFollowups(tab) }); });
  document.querySelectorAll("[data-lead]").forEach(a => a.onclick = () => { location.hash = "#lead/" + a.dataset.lead; });
}

// ================================================================ مهام العملاء (public.tasks) + نموذج المكالمة/المعاينة
const ctState = { who: "" };
async function viewCTasks() {
  const v = $("view"), admin = salesLevel() === 9;
  const head = `<div class="hello"><h2>مهام العملاء</h2><p>المكالمات والمعاينات اللي النظام بيحطها لكل عميل — بتقفلها من هنا</p></div>`;
  busy(v, head);
  let rows, ppl = [];
  try { rows = await rpc("sys_crm_tasks", { p_who: admin ? ctState.who || "all" : null }); if (admin) ppl = await rpc("sys_crm_people"); }
  catch (e) { if (here("ctasks")) oops(v, e, head); return; }
  if (!here("ctasks")) return;
  const now = Date.now(), tk = dayKey(now);
  const g = { late: rows.filter(t => t.due_at && new Date(t.due_at) < now) };
  g.today = rows.filter(t => !g.late.includes(t) && t.due_at && dayKey(t.due_at) === tk);
  g.next = rows.filter(t => t.due_at && !g.late.includes(t) && !g.today.includes(t));
  g.none = rows.filter(t => !t.due_at);
  const card = t => { const l = t.lead, lateC = g.late.includes(t), form = CT_FORM.includes(t.type);
    return `<article class="card task ${lateC ? "overdue" : ""}">
      <div class="top"><span class="tag">${esc(CT_TYPES[t.type] || t.type || "مهمة")}</span><span class="${lateC ? "late" : ""}" style="font-size:12.5px">${lateC ? "⚠ متأخرة · " : ""}${esc(whenTxt(t.due_at))}</span></div>
      <h3 style="margin-top:6px">${esc(t.title || "")}</h3>
      ${t.instructions ? `<p class="hint" style="white-space:pre-wrap">${esc(t.instructions)}</p>` : ""}
      ${l ? `<div class="meta"><a href="#lead/${esc(l.id)}"><b>${esc(l.name)}</b></a>${l.area ? `<span>${esc(l.area)}</span>` : ""}
        <span class="pill s-${esc(l.status)}">${esc(lbl(L_STATUS, l.status))}</span>${!t.mine ? `<span>على ${esc(t.assigned_name || "")}</span>` : ""}</div>
        <div class="quick"><a href="tel:${esc(l.phone)}">☎ اتصال</a><a href="${waLink(l.phone)}" target="_blank" rel="noopener">✆ واتساب</a></div>` : ""}
      ${salesLevel() >= 2 && (t.mine || admin) ? `<div class="status-row">
        ${form ? `<button class="st done" data-form="${esc(t.id)}">سجّل وقفل ✓</button>` : ctAction(t)}
        ${!form || admin ? `<button class="st" data-close="${esc(t.id)}">قفل${form ? " من غير نموذج" : ""}</button>` : ""}</div>` : ""}</article>`; };
  const sec = (title, list, red) => list.length ? `<div class="sec ${red ? "red" : ""}"><span>${title}</span><span>${list.length}</span></div>` + list.map(card).join("") : "";
  v.innerHTML = head + (admin ? `<div class="dfilter"><label for="ctWho">مهام مين؟</label><select id="ctWho"><option value="">كل الفريق</option>
      ${ppl.map(x => `<option value="${esc(x.email)}" ${x.email === ctState.who ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>` : "") +
    `<div class="counters"><div class="counter red"><b>${g.late.length}</b><small>متأخرة</small></div><div class="counter"><b>${g.today.length}</b><small>النهارده</small></div>
      <div class="counter"><b>${g.next.length}</b><small>الجاية</small></div><div class="counter"><b>${rows.length}</b><small>مفتوحة</small></div></div>` +
    (rows.length ? sec("⚠ متأخرة", g.late, true) + sec("النهارده", g.today) + sec("الأيام الجاية", g.next) + sec("من غير ميعاد", g.none)
      : `<div class="empty">مفيش مهام مفتوحة 👌</div>`);
  if ($("ctWho")) $("ctWho").onchange = e => { ctState.who = e.target.value; viewCTasks(); };
  document.querySelectorAll("[data-form]").forEach(b => b.onclick = () => { const t = rows.find(x => x.id === b.dataset.form); openCallForm({ task: t, lead: t.lead, done: viewCTasks }); });
  document.querySelectorAll("[data-close]").forEach(b => b.onclick = async () => {
    const t = rows.find(x => x.id === b.dataset.close);
    const note = await ask(`قفل «${t.title || CT_TYPES[t.type] || ""}»`, "اكتب اللي اتعمل (مثلاً: العرض اتبعت من السيستم)"); if (!note) return;
    try { await rpc("sys_crm_task_close", { p_task: t.id, p_note: note }); toast("المهمة اتقفلت ✓"); viewCTasks(); } catch (e) { toast(p3Err(e)); } });
  document.querySelectorAll("[data-act]").forEach(b => b.onclick = () => { const t = rows.find(x => x.id === b.dataset.act), l = t.lead || {};
    if (t.type === "prepare_quote" && l.id) location.hash = "#qnew/" + l.id;
    else if (t.type === "collect_payment") { saleState.q = l.name || ""; saleState.filter = "due"; location.hash = "#sales"; }
    else if (t.type === "schedule_install") openInstForm(null, null, { customer_name: l.name, phone: l.phone, area: l.area });
    else if (l.id) openCallForm({ lead: l, visit: true, done: viewCTasks }); });
}
// the shortcut button for the types that have no form of their own
function ctAction(t) {
  const l = t.lead; if (!l) return "";
  if (t.type === "prepare_quote") return `<button class="st" data-act="${esc(t.id)}">🧾 اعمل العرض</button>`;
  if (t.type === "collect_payment") return `<button class="st" data-act="${esc(t.id)}">💵 التحصيل</button>`;
  if (t.type === "schedule_install") return instLevel() >= 2 ? `<button class="st" data-act="${esc(t.id)}">🔧 حدّد التركيب</button>` : "";
  if (t.type === "do_visit") return `<button class="st" data-act="${esc(t.id)}">📝 سجّل المعاينة</button>`;
  return "";
}

// the call / visit form. With a task: closes it through the old CRM (status + next task). Without: one interaction on the client.
function openCallForm({ task, lead, visit, done }) {
  if (salesLevel() < 2) return toast("صلاحيتك قراية بس");
  const qualify = !task || task.type === "first_call", l = lead || {};
  const st = { channel: visit ? "visit" : "", outcome: "", lost_reason: "", area: l.area && F_AREA.some(a => a[0] === l.area) ? l.area : "",
    unit_type: l.unit_type || "", unit_stage: l.unit_stage || "", budget_band: l.budget_band || "", needs: new Set(Array.isArray(l.needs) ? l.needs : []) };
  const grp = (key, list, multi) => `<div class="row" data-grp="${key}" ${multi ? "data-multi" : ""}>${list.map(([v, t]) =>
    `<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="${multi ? st[key].has(v) : st[key] === v}">${esc(t)}</button>`).join("")}</div>`;
  sheet(`<h2>${task ? esc(task.title || CT_TYPES[task.type] || "مهمة") : "سجّل مكالمة / زيارة"}</h2>
    ${l.name ? `<p class="hint" style="margin-top:0">${esc(l.name)}${l.phone ? ` · <span class="ltr">${esc(l.phone)}</span>` : ""}</p>` : ""}
    <form class="form" id="cf3">
      <label>اتواصلت إزاي؟ *</label>${grp("channel", F_CH)}
      <label>النتيجة *</label>${grp("outcome", F_OUT)}
      <div id="cfLost" class="hidden"><label>ليه مش مهتم؟</label>${grp("lost_reason", F_LOST)}</div>
      ${qualify ? `<details class="qual" ${task ? "open" : ""}><summary>بيانات العميل${task ? "" : " (اختياري)"}</summary>
        <label>المنطقة</label>${grp("area", F_AREA)}<label>نوع الوحدة</label>${grp("unit_type", F_UNIT)}
        <label>مرحلة الوحدة</label>${grp("unit_stage", F_STAGE)}<label>محتاج إيه؟ (أكتر من واحد)</label>${grp("needs", F_NEEDS, true)}
        <label>الميزانية</label>${grp("budget_band", F_BUDGET)}</details>` : ""}
      <label for="cfNote">ملاحظة *</label><textarea id="cfNote" required minlength="3" placeholder="اكتب اللي حصل في سطر"></textarea>
      <label for="cfNext" id="cfNextL">ميعاد المتابعة الجاية</label><input type="datetime-local" id="cfNext">
      <div class="actions"><button class="btn lime" id="cfSave">${task ? "سجّل وقفل المهمة" : "سجّل"}</button><button type="button" class="btn line" id="cfCancel">إلغاء</button></div>
    </form>`);
  const sync = () => {
    $("cfLost").classList.toggle("hidden", st.outcome !== "not_interested");
    const visitNext = task?.type === "schedule_visit" && st.outcome === "wants_visit";
    const need = !!task && (["interested", "thinking"].includes(st.outcome) || visitNext);
    $("cfNextL").textContent = (visitNext ? "ميعاد المعاينة" : "ميعاد المتابعة الجاية") + (need ? " *" : "");
    $("cfNext").required = need;
  };
  document.querySelectorAll("#cf3 [data-grp]").forEach(g => g.querySelectorAll(".chip").forEach(b => b.onclick = () => {
    const k = g.dataset.grp, val = b.dataset.v;
    if (g.hasAttribute("data-multi")) { st[k].has(val) ? st[k].delete(val) : st[k].add(val); b.setAttribute("aria-pressed", st[k].has(val)); }
    else { st[k] = st[k] === val ? "" : val; g.querySelectorAll(".chip").forEach(x => x.setAttribute("aria-pressed", x.dataset.v === st[k])); }
    sync(); }));
  sync(); $("cfCancel").onclick = closeSheet;
  $("cf3").onsubmit = async e => {
    e.preventDefault();
    if (!st.channel || !st.outcome) return toast("اختار اتواصلت إزاي والنتيجة");
    const p = { channel: st.channel, outcome: st.outcome, note: $("cfNote").value.trim() };
    if ($("cfNext").value) p.next_at = fromLocalInput($("cfNext").value);
    if (st.outcome === "not_interested" && st.lost_reason) p.lost_reason = st.lost_reason;
    if (qualify) { ["area", "unit_type", "unit_stage", "budget_band"].forEach(k => { if (st[k]) p[k] = st[k]; }); if (st.needs.size) p.needs = [...st.needs]; }
    $("cfSave").disabled = true;
    try {
      if (task) {
        const r = await rpc("sys_crm_task_done", { p_task: task.id, p }) || {};
        closeSheet(); toast(`اتقفلت ✓${r.lead_status ? " — العميل: " + lbl(L_STATUS, r.lead_status) : ""}${r.next_task ? " — الجاية: " + (CT_TYPES[r.next_task] || r.next_task) : ""}`);
      } else { await rpc("sys_crm_interaction", { p_lead: l.id, p }); closeSheet(); toast("اتسجّل ✓"); }
      done && done();
    } catch (err) { toast(p3Err(err)); $("cfSave").disabled = false; }
  };
}

// lead screen: what we know about the client + «سجّل مكالمة / زيارة»
const viewLeadBeforeP3 = viewLead;
viewLead = async function (id) {
  await viewLeadBeforeP3(id);
  if (!here("lead") || !$("view").querySelector(".detail")) return;
  let d; try { d = await rpc("sys_crm_lead_get", { p_id: id }); } catch { return; }
  if (!here("lead")) return;
  const l = d.lead, row = (k, val) => val ? `<dt>${k}</dt><dd>${val}</dd>` : "";
  const info = row("الوحدة", [lbl(F_UNIT, l.unit_type), l.unit_stage && lbl(F_STAGE, l.unit_stage)].filter(x => x && x !== "—").map(esc).join(" · ")) +
    row("محتاج", (Array.isArray(l.needs) ? l.needs : []).map(n => esc(lbl(F_NEEDS, n))).join("، ")) + row("الميزانية", l.budget_band && esc(lbl(F_BUDGET, l.budget_band)));
  const box = document.createElement("div");
  box.innerHTML = `<div class="card">${info ? `<dl class="kv" style="margin-top:0">${info}</dl>` : `<p class="hint" style="margin-top:0">لسه مفيش بيانات تأهيل (نوع الوحدة، الاحتياجات، الميزانية)</p>`}
    ${d.can_edit ? `<div class="actions" style="margin-top:6px"><button class="btn" id="lCall">📞 سجّل مكالمة / زيارة</button></div>` : ""}</div>`;
  const first = $("view").querySelector(".detail > .card"); first?.after(box);
  if ($("lCall")) $("lCall").onclick = () => openCallForm({ lead: { ...l, id }, done: () => viewLead(id) });
  document.querySelectorAll("[data-ctask]").forEach(a => a.onclick = () => { location.hash = "#ctasks"; });
};

// ================================================================ القرارات (أدمن)
async function viewDecisions() {
  const v = $("view"), head = `<div class="hello"><h2>القرارات</h2><p>الحاجات اللي النظام مستني رأيك فيها</p></div>`;
  busy(v, head);
  let rows; try { rows = await rpc("sys_decisions_list"); } catch (e) { if (here("decisions")) oops(v, e, head); return; }
  if (!here("decisions")) return;
  const det = x => !x ? "" : typeof x !== "object" ? `<p>${esc(x)}</p>`
    : `<dl class="kv">${Object.entries(x).map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(Array.isArray(val) ? val.join("، ") : val && typeof val === "object" ? JSON.stringify(val) : val)}</dd>`).join("")}</dl>`;
  v.innerHTML = head + (rows.length ? rows.map((x, n) => `<article class="card" data-dec="${n}"><b>${esc(x.title || "")}</b>
      <small style="display:block;color:var(--muted)">${esc(ago(x.created_at))}</small>${det(x.details)}
      <div class="form"><textarea class="dcom" placeholder="تعليق (اختياري)"></textarea></div>
      <div class="status-row">${(x.options || []).map(o => `<button class="st" data-o="${esc(o)}">${esc(String(o).split("|")[0])}</button>`).join("")}</div></article>`).join("")
    : `<div class="empty">مفيش قرارات مستنياك 👌</div>`);
  document.querySelectorAll("[data-dec]").forEach(c => c.querySelectorAll("[data-o]").forEach(b => b.onclick = async () => {
    const x = rows[+c.dataset.dec]; c.querySelectorAll("button").forEach(y => y.disabled = true);
    try { await rpc("sys_decide", { p_id: x.id, p_choice: b.dataset.o, p_comment: c.querySelector(".dcom").value }); toast("اتسجّل ✓"); viewDecisions(); }
    catch (e) { toast(p3Err(e)); c.querySelectorAll("button").forEach(y => y.disabled = false); } }));
}

// ================================================================ المخزن: الجرد، الصنف وحركاته، التحويل، المخازن
const stockTabs = on => `<div class="tabs2"><a href="#stock" aria-current="${on === "s"}">الأصناف</a><a href="#counts" aria-current="${on === "c"}">الجرد</a>
  <a href="#moves" aria-current="${on === "m"}">الحركات</a></div>`;
const refTxt = r => { r = String(r || ""); const [k, x] = r.split(":");
  return k === "purchase" ? "شراء " + x : k === "sale" ? "بيعة " + x : k === "install" ? "تركيب" : k === "count" ? "جرد" : r === "STOCK30-11-2026" ? "رصيد افتتاحي" : r; };
const moveLine = (m, withName) => { const sign = ["in", "transfer_in"].includes(m.kind) ? "+" : m.kind === "adjust" ? (Number(m.qty) > 0 ? "+" : "") : "−";
  return `<div class="qline" style="cursor:default"><span>${withName ? `<b>${esc(m.item_name)}</b> · ` : ""}${esc(MV_KIND[m.kind] || m.kind)}${m.ref ? " · " + esc(refTxt(m.ref)) : ""}
    <small>${esc(fmt(m.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))} · ${esc(m.warehouse_name || "")} · ${esc(String(m.by_email || "").split("@")[0])}${m.note ? " · " + esc(m.note) : ""}</small></span>
    <span style="text-align:left;white-space:nowrap"><span class="money" style="color:${sign === "−" || Number(m.qty) < 0 ? "var(--red)" : "var(--lime-dark)"}">${sign}${money(Math.abs(m.qty))}</span><small>الرصيد ${money(m.qty_after)}</small></span></div>`; };

async function viewCounts() {
  const v = $("view"), co = coOf("inventory"), lv = lvlIn(co, "inventory"), head = stockTabs("c") + coChips("inventory");
  busy(v, head);
  let rows, whs; try { [rows, whs] = await Promise.all([rpc("sys_counts_list", { p_company: co }), rpc("sys_warehouses_list", { p_company: co })]); }
  catch (e) { if (here("counts")) oops(v, e, head); return; }
  if (!here("counts")) return;
  const ST = { draft: ["مفتوح", "d-pending"], posted: ["اترحّل ✓", "q-accepted"], cancelled: ["ملغي", "q-rejected"] };
  v.innerHTML = head + (lv >= 2 ? `<div class="actions" style="margin:0 0 10px"><button class="btn lime" id="cNew">+ جرد جديد</button><button class="btn line" id="whNew">+ مخزن</button></div>` : "") +
    `<p class="hint">الجرد: بتعدّ الموجود فعلاً، والترحيل (مدير المخزن) بيخلّي الرصيد = اللي اتعدّ. المخازن: ${whs.filter(w => w.active).map(w => esc(w.name)).join("، ") || "لسه مفيش"}.</p>` +
    (rows.length ? `<div class="card">${rows.map(c => `<div class="qline" data-cnt="${esc(c.id)}"><span>${esc(c.warehouse_name)}${c.note ? " — " + esc(c.note) : ""}
        <small>${esc(fmt(c.created_at, { day: "numeric", month: "short" }))} · ${esc(String(c.created_by || "").split("@")[0])} · اتعدّ ${c.lines_counted} من ${c.lines_total}</small></span>
        <span class="pill ${ST[c.status]?.[1] || ""}">${ST[c.status]?.[0] || esc(c.status)}</span></div>`).join("")}</div>` : `<div class="empty">لسه مفيش جرد</div>`);
  wireCoChips("inventory", viewCounts);
  document.querySelectorAll("[data-cnt]").forEach(a => a.onclick = () => { location.hash = "#count/" + a.dataset.cnt; });
  if ($("whNew")) $("whNew").onclick = () => {
    sheet(`<h2>مخزن جديد</h2><form class="form" id="whf"><label for="whName">اسم المخزن *</label><input type="text" id="whName" required maxlength="80">
      <label for="whLoc">المكان</label><input type="text" id="whLoc"><div class="actions"><button class="btn lime" id="whSave">إضافة</button><button type="button" class="btn line" id="whCancel">إلغاء</button></div></form>`);
    $("whCancel").onclick = closeSheet;
    $("whf").onsubmit = async e => { e.preventDefault(); $("whSave").disabled = true;
      try { await rpc("sys_warehouse_save", { p_company: co, p_id: null, p_name: $("whName").value, p_location: $("whLoc").value, p_active: true }); closeSheet(); toast("المخزن اتضاف ✓"); viewCounts(); }
      catch (err) { toast(/duplicate key/.test(err.message || "") ? "فيه مخزن بنفس الاسم" : p3Err(err)); $("whSave").disabled = false; } };
  };
  if ($("cNew")) $("cNew").onclick = () => {
    const act = whs.filter(w => w.active); if (!act.length) return toast("ضيف مخزن الأول");
    sheet(`<h2>جرد جديد</h2><form class="form" id="cnf"><label for="cnWh">أنهي مخزن؟</label><select id="cnWh">${act.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join("")}</select>
      <label for="cnNote">ملاحظة</label><input type="text" id="cnNote" placeholder="مثلاً: جرد آخر الشهر">
      <p class="hint">كل الأصناف بتتنسخ بالرصيد الحالي، وإنت بتكتب العدد الفعلي قدام كل واحد.</p>
      <div class="actions"><button class="btn lime" id="cnSave">ابدأ</button><button type="button" class="btn line" id="cnCancel">إلغاء</button></div></form>`);
    $("cnCancel").onclick = closeSheet;
    $("cnf").onsubmit = async e => { e.preventDefault(); $("cnSave").disabled = true;
      try { const id = await rpc("sys_count_start", { p_company: co, p_warehouse: $("cnWh").value, p_note: $("cnNote").value || null }); closeSheet(); location.hash = "#count/" + id; }
      catch (err) { toast(p3Err(err)); $("cnSave").disabled = false; } };
  };
}

const countState = { q: "", f: "" };
async function viewCount(id) {
  const v = $("view"); busy(v, stockTabs("c"));
  let c; try { c = await rpc("sys_count_get", { p_count: id }); } catch (e) { if (here("count")) oops(v, e, stockTabs("c")); return; }
  if (!here("count")) return;
  const lv = lvlIn(c.company, "inventory"), ed = c.status === "draft" && lv >= 2;
  const counted = c.lines.filter(l => l.counted != null), diffs = counted.filter(l => Number(l.diff) !== 0);
  v.innerHTML = stockTabs("c") + `<div class="card"><div class="lead"><div class="top"><h2 style="margin:0">جرد «${esc(c.warehouse_name)}»</h2>
      <span class="pill ${c.status === "draft" ? "d-pending" : "q-accepted"}">${c.status === "draft" ? "مفتوح" : c.status === "posted" ? "اترحّل ✓" : "ملغي"}</span></div></div>
      <p class="hint">${esc(fmt(c.created_at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))} · ${esc(String(c.created_by || "").split("@")[0])}${c.note ? " · " + esc(c.note) : ""}
        ${c.posted_at ? ` · اترحّل ${esc(fmt(c.posted_at, { day: "numeric", month: "short" }))}` : ""}</p>
      <div class="bar"><i style="width:${c.lines.length ? Math.round(counted.length / c.lines.length * 100) : 0}%"></i></div>
      <p class="hint" id="cProg">اتعدّ ${counted.length} من ${c.lines.length} · فيه فرق في ${diffs.length}</p>
      ${c.status === "draft" && lv >= 3 ? `<div class="actions"><button class="btn lime" id="cPost">رحّل الجرد (الرصيد = اللي اتعدّ)</button></div>`
        : c.status === "draft" ? `<p class="hint">الترحيل لمدير المخزن (صلاحية «يوافق»).</p>` : ""}</div>
    <input type="search" class="search" id="clq" placeholder="دوّر على صنف" value="${esc(countState.q)}">
    <div class="chips">${[["", "الكل"], ["todo", "لسه"], ["diff", "فيه فرق"]].map(([f, l]) => `<button class="chip" data-cf="${f}" aria-pressed="${countState.f === f}">${l}</button>`).join("")}</div>
    <div id="cLines"></div>`;
  const draw = () => { const q = countState.q.trim().toLowerCase();
    const list = c.lines.filter(l => (!q || [l.name, l.code].some(x => String(x || "").toLowerCase().includes(q)))
      && (countState.f !== "todo" || l.counted == null) && (countState.f !== "diff" || (l.counted != null && Number(l.diff) !== 0)));
    $("cLines").innerHTML = list.length ? `<div class="card">${list.map(l => `<div class="qline cl" style="cursor:default"><span>${esc(l.name)}<small>المتسجّل ${money(l.expected)} ${esc(l.unit || "")}
        ${l.counted != null && Number(l.diff) ? ` · <b style="color:${Number(l.diff) < 0 ? "var(--red)" : "var(--lime-dark)"}">فرق ${Number(l.diff) > 0 ? "+" : ""}${money(l.diff)}</b>` : ""}</small></span>
        ${ed ? `<input type="number" min="0" step="any" inputmode="decimal" class="ltr" data-cl="${esc(l.item_id)}" value="${l.counted ?? ""}" placeholder="—" aria-label="العدد الفعلي">`
          : `<span class="money">${l.counted == null ? "—" : money(l.counted)}</span>`}</div>`).join("")}</div>` : `<div class="empty">مفيش</div>`;
    document.querySelectorAll("[data-cl]").forEach(inp => inp.onchange = async () => {
      const l = c.lines.find(x => x.item_id === inp.dataset.cl), val = inp.value === "" ? null : Number(inp.value);
      inp.disabled = true;
      try { await rpc("sys_count_set", { p_count: id, p_item: l.item_id, p_counted: val }); l.counted = val; l.diff = val == null ? null : val - Number(l.expected);
        const cc = c.lines.filter(x => x.counted != null); $("cProg").textContent = `اتعدّ ${cc.length} من ${c.lines.length} · فيه فرق في ${cc.filter(x => Number(x.diff) !== 0).length}`;
        inp.classList.add("saved"); const sm = inp.previousElementSibling.querySelector("small");
        sm.innerHTML = `المتسجّل ${money(l.expected)} ${esc(l.unit || "")}` + (val != null && l.diff ? ` · <b style="color:${l.diff < 0 ? "var(--red)" : "var(--lime-dark)"}">فرق ${l.diff > 0 ? "+" : ""}${money(l.diff)}</b>` : "");
      } catch (e) { toast(p3Err(e)); } finally { inp.disabled = false; } });
  };
  $("clq").oninput = e => { countState.q = e.target.value; draw(); };
  document.querySelectorAll("[data-cf]").forEach(b => b.onclick = () => { countState.f = b.dataset.cf; document.querySelectorAll("[data-cf]").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); });
  draw();
  if ($("cPost")) $("cPost").onclick = async () => {
    const n = c.lines.filter(l => l.counted != null && Number(l.diff) !== 0).length;
    if (!confirm(`ترحّل الجرد؟ ${n} صنف رصيدهم هيتعدّل للعدد الفعلي. الأصناف اللي ما اتعدّتش مش هتتلمس.`)) return;
    try { const r = await rpc("sys_count_post", { p_count: id }); toast(`اترحّل ✓ — ${r.adjusted} تسوية من ${r.lines} سطر`); viewCount(id); } catch (e) { toast(p3Err(e)); } };
}

async function viewItem(id) {
  const v = $("view"), co = coOf("inventory"), lv = lvlIn(co, "inventory"); busy(v, stockTabs("s"));
  let items, whs, moves;
  try { [items, whs, moves] = await Promise.all([rpc("sys_items_list", { p_company: co, p_warehouse: null }), rpc("sys_warehouses_list", { p_company: co }),
    rpc("sys_moves_list", { p_company: co, p_item: id, p_limit: 150 })]); }
  catch (e) { if (here("item")) oops(v, e, stockTabs("s")); return; }
  const it = items.find(x => x.id === id); if (!here("item")) return;
  if (!it) { v.innerHTML = stockTabs("s") + `<div class="empty">الصنف مش موجود</div>`; return; }
  const act = whs.filter(w => w.active);
  let per = []; if (act.length > 1) { try { per = await Promise.all(act.map(async w => [w, (await rpc("sys_items_list", { p_company: co, p_warehouse: w.id })).find(x => x.id === id)?.wh_qty || 0])); } catch { per = []; } }
  if (!here("item")) return;
  v.innerHTML = stockTabs("s") + `<div class="card"><div class="lead"><div class="top"><h2 style="margin:0" dir="auto">${esc(it.name)}</h2>${it.low ? `<span class="pill d-rejected">ناقص</span>` : ""}</div></div>
      <dl class="kv">${it.code ? `<dt>الكود</dt><dd class="ltr">${esc(it.code)}</dd>` : ""}${it.category ? `<dt>التصنيف</dt><dd>${esc(it.category)}</dd>` : ""}
        <dt>الرصيد</dt><dd><b class="money">${money(it.total_qty)}</b> ${esc(it.unit || "")}</dd>${it.min_qty != null ? `<dt>الحد الأدنى</dt><dd>${money(it.min_qty)}</dd>` : ""}
        ${per.map(([w, q]) => `<dt>${esc(w.name)}</dt><dd>${money(q)}</dd>`).join("")}</dl>
      ${lv >= 2 ? `<div class="actions"><button class="btn line" id="itEdit">✎ تعديل / حركة يدوية</button>${act.length > 1 ? `<button class="btn line" id="itMove">⇄ تحويل</button>` : ""}</div>` : ""}</div>
    <div class="sec"><span>سجل الحركات</span><span>${moves.length}</span></div>
    <div class="card">${moves.map(m => moveLine(m)).join("") || `<div class="hint">مفيش حركات</div>`}</div>`;
  if ($("itEdit")) $("itEdit").onclick = () => openItemForm(it, co);
  if ($("itMove")) $("itMove").onclick = () => {
    const from = per.filter(([, q]) => Number(q) > 0);
    sheet(`<h2>تحويل «${esc(it.name)}»</h2><form class="form" id="trf">
      <div class="grid2"><div><label for="trFrom">من</label><select id="trFrom">${from.map(([w, q]) => `<option value="${esc(w.id)}">${esc(w.name)} (${money(q)})</option>`).join("")}</select></div>
        <div><label for="trTo">لـ</label><select id="trTo">${act.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join("")}</select></div></div>
      <label for="trQty">العدد *</label><input type="number" id="trQty" required min="0.01" step="any" inputmode="decimal" class="ltr">
      <label for="trNote">ملاحظة</label><input type="text" id="trNote">
      <div class="actions"><button class="btn lime" id="trSave">حوّل</button><button type="button" class="btn line" id="trCancel">إلغاء</button></div></form>`);
    $("trCancel").onclick = closeSheet;
    if (!from.length) { $("trSave").disabled = true; toast("الصنف رصيده صفر في كل المخازن"); }
    $("trf").onsubmit = async e => { e.preventDefault(); $("trSave").disabled = true;
      try { await rpc("sys_transfer", { p_company: co, p_item: id, p_from: $("trFrom").value, p_to: $("trTo").value, p_qty: Number($("trQty").value), p_note: $("trNote").value || null });
        closeSheet(); toast("اتحوّل ✓"); viewItem(id); } catch (err) { toast(p3Err(err)); $("trSave").disabled = false; } };
  };
}

let movesQ = "";
async function viewMoves() {
  const v = $("view"), co = coOf("inventory"), head = stockTabs("m") + coChips("inventory");
  busy(v, head);
  let rows; try { rows = await rpc("sys_moves_list", { p_company: co, p_item: null, p_limit: 400 }); } catch (e) { if (here("moves")) oops(v, e, head); return; }
  if (!here("moves")) return;
  v.innerHTML = head + `<input type="search" class="search" id="mvq" placeholder="دوّر بالصنف، النوع (وارد/صادر/تحويل)، المرجع (PO-، SO-)" value="${esc(movesQ)}"><div id="mvl"></div>
    <p class="hint">آخر 400 حركة. سجل كل صنف لوحده من صفحة الصنف.</p>`;
  wireCoChips("inventory", viewMoves);
  const draw = () => { const q = movesQ.trim().toLowerCase();
    const list = rows.filter(m => !q || [m.item_name, m.ref, refTxt(m.ref), MV_KIND[m.kind], m.note, m.by_email].some(x => String(x || "").toLowerCase().includes(q)));
    $("mvl").innerHTML = list.length ? `<div class="card">${list.map(m => moveLine(m, true).replace('style="cursor:default"', `data-mi="${esc(m.item_id)}"`)).join("")}</div>` : `<div class="empty">مفيش حركات</div>`;
    document.querySelectorAll("[data-mi]").forEach(a => a.onclick = () => { location.hash = "#item/" + a.dataset.mi; }); };
  $("mvq").oninput = e => { movesQ = e.target.value; draw(); };
  draw();
}

// ================================================================ شاشة الأدمن: اربط بحساب قديم + أسامي الفريق + إعدادات الأسعار
const viewAdminBeforeP3 = viewAdmin;
viewAdmin = async function () {
  await viewAdminBeforeP3();
  if (!me?.is_admin || !$("addF")) return;
  const box = document.createElement("div");
  box.innerHTML = `<div class="card" id="rlCard"><b>🔗 اربط بحساب قديم</b>
      <p class="hint">لموظف عمل حساب جديد وكان شغال على الـ CRM القديم بإيميل تاني (أو من غير إيميل): عملاءه وعروضه ومهامه المفتوحة بتتنقل لحسابه الجديد، وكل حاجة اتغيّرت بتتسجّل.</p>
      <div id="rlSign" class="hint">بيحمّل…</div>
      <form class="form" id="rlF"><label for="rlNew">الحساب الجديد (الإيميل)</label><input type="email" id="rlNew" class="ltr" list="rlNews" required placeholder="name@example.com"><datalist id="rlNews"></datalist>
        <label for="rlOld">اسمه في الفريق القديم</label><select id="rlOld" required><option value="">بيحمّل…</option></select>
        <div class="actions"><button class="btn lime" id="rlBtn">اربط</button></div></form></div>
    <details class="card" id="nmCard"><summary><b>👤 أسامي الفريق</b></summary><div id="nmList" class="hint">بيحمّل…</div>
      <form class="form" id="nmF"><label>اسم لإيميل جديد</label><div class="row" style="flex-wrap:nowrap"><input type="email" id="nmEmail" class="ltr" required placeholder="الإيميل" style="flex:3;min-width:0">
        <input type="text" id="nmName" required placeholder="الاسم" style="flex:2;min-width:0"><button class="btn sm" id="nmBtn">حفظ</button></div></form></details>
    <details class="card" id="prCard"><summary><b>🏷 إعدادات الأسعار</b></summary><div id="prBox" class="hint">بيحمّل…</div></details>`;
  $("view").insertBefore(box, $("view").children[1] || null);

  // relink
  let cands = [];
  Promise.all([rpc("sys_relink_candidates"), rpc("sys_pending_signups").catch(() => [])]).then(([c, sig]) => {
    cands = c;
    $("rlOld").innerHTML = `<option value="">— اختار —</option>` + c.map((x, n) => `<option value="${n}">${esc(x.name)} — ${x.email ? esc(x.email) : "من غير إيميل"} · ${x.leads} عميل، ${x.quotations} عرض${x.has_account ? " · عنده حساب" : ""}</option>`).join("");
    $("rlNews").innerHTML = sig.map(s => `<option value="${esc(s.email)}">`).join("");
    $("rlSign").innerHTML = sig.length ? `حسابات جديدة من غير صلاحية: ${sig.map(s => `<button type="button" class="chip" data-rl="${esc(s.email)}">${esc(s.email)}</button>`).join(" ")}` : "";
    document.querySelectorAll("[data-rl]").forEach(b => b.onclick = () => { $("rlNew").value = b.dataset.rl; $("rlOld").focus(); });
  }).catch(e => { $("rlSign").textContent = p3Err(e); });
  $("rlF").onsubmit = async e => {
    e.preventDefault(); const c = cands[+$("rlOld").value], em = $("rlNew").value.trim().toLowerCase(); if (!c) return toast("اختار الاسم القديم");
    if (!confirm(`تربط ${em} بـ «${c.name}»؟\n${c.leads} عميل و${c.quotations} عرض ومهامه المفتوحة هيتنقلوا للإيميل الجديد${c.email ? ` (من ${c.email})` : ""}.`)) return;
    $("rlBtn").disabled = true;
    try { const r = await rpc("sys_relink", { p_new_email: em, p_name: c.name, p_old_email: c.email || "" });
      toast(`اتربط ✓ — ${r.leads} عميل، ${r.quotations} عرض، ${r.tasks} مهمة. متنساش تدّيله صلاحيات.`); viewAdmin(); }
    catch (err) { toast(p3Err(err)); $("rlBtn").disabled = false; }
  };

  // names
  const drawNames = async () => {
    let ppl; try { ppl = await api.adminPeople(); } catch (e) { $("nmList").textContent = p3Err(e); return; }
    $("nmList").innerHTML = ppl.map(p => `<div class="qline" style="cursor:default"><span>${esc(p.name)}<small class="ltr">${esc(p.email)}</small></span>
      <button type="button" class="btn line sm" data-nm="${esc(p.email)}" data-nv="${esc(p.name)}">✎</button></div>`).join("");
    document.querySelectorAll("[data-nm]").forEach(b => b.onclick = () => { $("nmEmail").value = b.dataset.nm; $("nmName").value = b.dataset.nv; $("nmName").focus(); });
  };
  $("nmCard").addEventListener("toggle", () => { if ($("nmCard").open && $("nmList").classList.contains("hint")) { $("nmList").classList.remove("hint"); drawNames(); } });
  $("nmF").onsubmit = async e => { e.preventDefault(); $("nmBtn").disabled = true;
    try { await rpc("sys_team_save", { p_email: $("nmEmail").value, p_name: $("nmName").value }); toast("الاسم اتحفظ ✓"); $("nmF").reset(); drawNames(); }
    catch (err) { toast(p3Err(err)); } finally { $("nmBtn").disabled = false; } };

  // price settings
  $("prCard").addEventListener("toggle", async () => {
    if (!$("prCard").open || !$("prBox").classList.contains("hint")) return;
    let s; try { s = await rpc("sys_price_settings_get"); } catch (e) { $("prBox").textContent = p3Err(e); return; }
    $("prBox").classList.remove("hint");
    $("prBox").innerHTML = `<label class="check"><input type="checkbox" id="prP" ${s.free_price ? "checked" : ""}> سعر حر — المبيعات تقدر تغيّر سعر المنتج في العرض</label>
      <label class="check"><input type="checkbox" id="prD" ${s.free_discount ? "checked" : ""}> خصم حر — أي نسبة خصم (مش بس 0/10/20/30/40)</label>
      <p class="hint">الخصم الإجمالي فوق 20% لسه محتاج موافقة في الحالتين. الأدمن دايماً حر.</p>`;
    [["prP", "p_free_price"], ["prD", "p_free_discount"]].forEach(([id, k]) => $(id).onchange = async () => {
      try { await rpc("sys_price_settings_set", { p_free_price: null, p_free_discount: null, [k]: $(id).checked }); toast("اتحفظ ✓"); crm = null; }
      catch (e) { $(id).checked = !$(id).checked; toast(p3Err(e)); } });
  });
};

// app.js / crm.js / ops.js may have drawn the screen before this file loaded
if (me && api) route();
