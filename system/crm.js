// نظام AIX — العملاء والمتابعات وعروض الأسعار (موديول sales). Loaded after app.js (defer) and reuses its globals
// ($, esc, toast, sheet, closeSheet, fmt, dayKey, ago, me, sb, api, route, viewAdmin, ERRORS, arErr, openTaskForm, taskCompanies).
// Data: the SAME tables as the old CRM (crm.html), only through sys_crm_* RPCs (migration 117). Nothing is copied.
"use strict";

const L_STATUS = [["new","جديد"],["contacted","اتكلمنا"],["visit_scheduled","معاينة متحددة"],["site_visit","زيارة موقع"],
  ["quotation_sent","عرض سعر اتبعت"],["negotiation","تفاوض"],["won","اتقفل ✓"],["lost","خسرناه"]];
const L_SOURCE = [["instagram","Instagram"],["facebook","Facebook"],["whatsapp","WhatsApp"],["referral","ترشيح"],
  ["field_visit","زيارة ميدانية"],["website","الموقع"],["dealer","ديلر"],["other","أخرى"]];
const Q_ST = { draft: "مسودة", sent: "اتبعت", accepted: "اتقبل ✓", rejected: "اترفض" };
const D_ST = { pending: "الخصم مستني موافقة", approved: "الخصم اتوافق عليه", rejected: "الخصم اترفض" };
const CH = { call: "مكالمة", whatsapp: "واتساب", visit: "زيارة", email: "إيميل" };
const OUT = { interested: "مهتم", wants_visit: "عايز معاينة", thinking: "بيفكر", not_interested: "مش مهتم", not_now: "مش دلوقتي", no_answer: "مردش" };
const DISCS = [0, 10, 20, 30, 40];
const lbl = (list, v) => (list.find(x => x[0] === v) || [, v || "—"])[1];
const money = n => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const waLink = p => { let n = String(p || "").replace(/\D/g, ""); if (n.startsWith("0")) n = "2" + n; return "https://wa.me/" + n; };
const fmtDay = d => d ? fmt(String(d).length === 10 ? d + "T12:00:00" : d, { day: "numeric", month: "short" }) : "—";
const todayISO = () => dayKey(Date.now());
const addDaysISO = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const opts = (list, cur, empty) => (empty != null ? `<option value="">${esc(empty)}</option>` : "") +
  list.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("");

const DEFAULT_TERMS = ["The quoted price includes installation and configuration fees.", "Brands : TYSH", "US Standards",
  "Payment Terms : 50% DP , 40% on Delivery - 10% After Installation And Configuration", "Delivery : 2-4 weeks from PO & DP",
  "Warranty : 5 Years", "Thank you for your business!"].join("\n");
const COMPANY = { tagline: "aix , Automated Intelligence eXperience", email: "aix.s.egypt@gmail.com", phone: "+20 114 409 4440",
  address: ["6th october", "Giza", "Egypt"], contact: "aix" };
const HTML2PDF_URL = "vendor/html2pdf.bundle.min.js"; // local copy: no CDN dependency on phones
const HTML2PDF_CDN = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";

Object.assign(ERRORS, {
  "duplicate phone": "الموبايل ده متسجّل قبل كده لعميل تاني", "won needs an accepted quotation": "مينفعش «اتقفل ✓» من غير عرض سعر «اتقبل» — البيعة ما تتحسبش من غير عميل + عرض سعر",
  "name required": "اكتب اسم العميل", "phone required": "اكتب موبايل صحيح", "note required": "اكتب اللي حصل",
  "discount not allowed": "الخصم المسموح 0/10/20/30/40% بس", "discount needs approval": "الخصم أكتر من 20% ومحتاج موافقة الأول",
  "quote is locked": "العرض اتبعت ومينفعش يتعدّل — اعمل نسخة جديدة", "add at least one line": "ضيف بند واحد على الأقل",
  "qty must be more than zero": "العدد لازم يكون أكبر من صفر", "a quotation needs a client": "عرض السعر لازم يكون على عميل",
  "lead not found": "العميل مش موجود", "quotation not found": "العرض مش موجود", "bad template": "قالب مش معروف",
});
const crmErr = e => { const m = (e && (e.message || e)) + ""; const d = m.match(/duplicate phone: (.*)/);
  return d ? `الموبايل ده متسجّل قبل كده باسم «${d[1]}»` : arErr(e); };

// ---------------------------------------------------------------- API
let crm = null, crmFor = null, products = null;
const isDemo = () => typeof demo !== "undefined" && demo;
async function rpc(fn, args) {
  if (isDemo() || !sb) throw new Error("العملاء مش متاحين في النسخة التجريبية");
  const { data, error } = await sb.rpc(fn, args || {}); if (error) throw error; return data;
}
const salesLevel = () => me && (me.is_admin ? 9 : ({ view: 1, edit: 2, approve: 3 }[me.perms?.aix?.sales] || 0));
async function crmMe() {
  if (crm && crmFor === me?.email) return crm;
  crm = await rpc("sys_crm_me"); crmFor = me.email; products = null; return crm;
}
async function loadProducts() { if (!products) products = await rpc("sys_crm_products"); return products; }

// ---------------------------------------------------------------- router hook (no edits inside app.js's router)
const appRoute = route;
const CRM_ROUTES = ["clients", "lead", "quotes", "quote", "qedit", "qnew"];
route = function () {
  const [r, arg] = (location.hash.slice(1) || "today").split("/");
  const nav = document.querySelector('[data-r="clients"]');
  if (nav && me) nav.classList.toggle("hidden", !salesLevel());
  if (!CRM_ROUTES.includes(r)) { appRoute(); fabSync(r); return; }
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === "clients" ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); fabSync(r);
  if (!salesLevel()) { $("view").innerHTML = `<div class="empty">مالكش صلاحية «المبيعات». عبدالله يضيفها من شاشة الأدمن.</div>`; return; }
  if (r === "lead" && arg) return viewLead(arg);
  if (r === "quotes") return viewClients("quotes");
  if ((r === "quote" || r === "qedit") && arg) return viewQuote(arg);
  if (r === "qnew" && arg) return viewQuote(null, arg);
  return viewClients(arg === "unassigned" ? "unassigned" : arg === "all" ? "all" : "mine");
};

// one «+» for everything: shows only what my permissions allow
function plusItems() {
  const items = [];
  if (salesLevel() >= 2) items.push(["👤", "عميل جديد", () => openLeadForm()], ["🧾", "عرض سعر", pickLeadForQuote]);
  if (taskCompanies().length) items.push(["☑", "مهمة", () => openTaskForm()]);
  return items;
}
function fabSync(r) {
  const on = ["today", "board", ...CRM_ROUTES].includes(r) && !["qedit", "qnew", "quote"].includes(r) && me && plusItems().length > 0;
  $("fab").classList.toggle("hidden", !on);
}
$("fab").onclick = () => {
  const items = plusItems();
  if (items.length === 1) return items[0][2]();
  sheet(`<h2>إضافة</h2><div class="menu-list">${items.map(([i, l], n) => `<button data-m="${n}"><span>${i}</span>${esc(l)}</button>`).join("")}</div>
    <div class="actions"><button class="btn line" id="mClose">إلغاء</button></div>`);
  document.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { closeSheet(); items[+b.dataset.m][2](); });
  $("mClose").onclick = closeSheet;
};

// ---------------------------------------------------------------- clients / quotes lists
let listState = { q: "", status: "", qq: "", qstatus: "" };
async function viewClients(tab) {
  const v = $("view"), lv = salesLevel();
  const tabs = `<div class="tabs2"><a href="#clients" aria-current="${tab !== "quotes" && tab !== "unassigned" && tab !== "all"}">${lv === 9 ? "عملائي" : "العملاء"}</a>
    ${lv === 9 ? `<a href="#clients/all" aria-current="${tab === "all"}">كل العملاء</a><a href="#clients/unassigned" aria-current="${tab === "unassigned"}">مش متوزّع</a>` : ""}
    <a href="#quotes" aria-current="${tab === "quotes"}">العروض</a><a href="#sales">البيعات</a></div>`;
  v.innerHTML = tabs + `<div class="empty">بيحمّل…</div>`;
  try { await crmMe(); } catch (e) { v.innerHTML = tabs + `<div class="empty">${esc(crmErr(e))}</div>`; return; }
  if (tab === "quotes") return renderQuotes(v, tabs);
  v.innerHTML = tabs + `<input type="search" class="search" id="lq" placeholder="دوّر بالاسم أو الموبايل أو المنطقة" value="${esc(listState.q)}">
    <div class="chips" id="lst"></div><div id="oldTasks"></div><div id="llist"><div class="empty">بيحمّل…</div></div>`;
  let timer;
  $("lq").oninput = e => { clearTimeout(timer); timer = setTimeout(() => { listState.q = e.target.value; load(); }, 300); };
  const load = async () => {
    let res; try { res = await rpc("sys_crm_leads", { p_q: listState.q || null, p_status: listState.status || null, p_scope: tab }); }
    catch (e) { $("llist").innerHTML = `<div class="empty">${esc(crmErr(e))}</div>`; return; }
    const c = res.counts || {};
    $("lst").innerHTML = [["", "الكل", res.total], ...L_STATUS.map(([s, l]) => [s, l, c[s] || 0])].map(([s, l, n]) =>
      `<button class="chip" data-st="${s}" aria-pressed="${listState.status === s}">${esc(l)}<b>${n}</b></button>`).join("");
    document.querySelectorAll("[data-st]").forEach(b => b.onclick = () => { listState.status = b.dataset.st; load(); });
    const t = todayISO();
    $("llist").innerHTML = res.rows.length ? (tab === "unassigned" ? `<div class="hint" style="margin-bottom:8px">العملاء دول من الـ CRM القديم ومالهمش صاحب معروف — افتح العميل ووزّعه على حد.</div>` : "") +
      res.rows.map(l => { const late = l.next_follow_up && l.next_follow_up <= t && !["won", "lost"].includes(l.status);
        return `<article class="card lead ${l.unassigned ? "unassigned" : ""}" data-lead="${esc(l.id)}">
          <div class="top"><h3>${esc(l.name)}${l.client_type === "dealer" ? ` <span class="tag">ديلر</span>` : ""}</h3><span class="pill s-${esc(l.status)}">${esc(lbl(L_STATUS, l.status))}</span></div>
          <div class="meta"><span class="ltr">${esc(l.phone)}</span>${l.area ? `<span>${esc(l.area)}</span>` : ""}
            ${l.next_follow_up && !["won", "lost"].includes(l.status) ? `<span class="${late ? "late" : ""}">متابعة: ${fmtDay(l.next_follow_up)}${l.next_follow_up < t ? " · متأخر" : ""}</span>` : ""}
            <span>🧾 ${l.quote_count}${l.accepted_total ? ` · مقبول ${money(l.accepted_total)}` : ""}</span>
            ${lv === 9 ? `<span>${l.unassigned ? "مش متوزّع" : esc(l.owner_name || "")}</span>` : ""}
            ${l.status === "won" && !l.accepted_total ? `<span class="late">بيعة من غير عرض مقبول</span>` : ""}</div></article>`; }).join("")
      : `<div class="empty">${listState.q || listState.status ? "مفيش نتايج" : tab === "unassigned" ? "مفيش عملاء مش متوزّعين 👌" : "لسه مفيش عملاء — اضغط + وضيف أول عميل"}</div>`;
    document.querySelectorAll("[data-lead]").forEach(a => a.onclick = () => { location.hash = "#lead/" + a.dataset.lead; });
  };
  load();
  if (tab === "mine") rpc("sys_crm_my_old_tasks").then(ts => {
    if (!ts.length || !$("oldTasks")) return;
    $("oldTasks").innerHTML = `<details class="card"><summary><b>مهام العملاء المفتوحة عليك (${ts.length})</b> — <a href="#ctasks">افتحها واقفلها ←</a></summary>
      ${ts.map(x => `<div class="qline" data-lead="${esc(x.lead_id || "")}"><span>${esc(x.title)}<small>${esc(x.lead_name || "")}</small></span>
        <small>${x.due_at ? esc(fmt(x.due_at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })) : "من غير ميعاد"}</small></div>`).join("")}
      </details>`;
    $("oldTasks").querySelectorAll("[data-lead]").forEach(a => a.onclick = () => { if (a.dataset.lead) location.hash = "#lead/" + a.dataset.lead; });
  }).catch(() => {});
}

async function renderQuotes(v, tabs) {
  const sts = [["", "الكل"], ["draft", "مسودة"], ["sent", "اتبعت"], ["accepted", "اتقبل"], ["rejected", "اترفض"], ["disc_pending", "خصم مستني موافقة"]];
  v.innerHTML = tabs + `<input type="search" class="search" id="qq" placeholder="رقم العرض أو اسم العميل" value="${esc(listState.qq)}">
    <div class="chips">${sts.map(([s, l]) => `<button class="chip" data-qs="${s}" aria-pressed="${listState.qstatus === s}">${l}</button>`).join("")}</div>
    <div id="qlist"><div class="empty">بيحمّل…</div></div>`;
  let timer;
  $("qq").oninput = e => { clearTimeout(timer); timer = setTimeout(() => { listState.qq = e.target.value; load(); }, 300); };
  document.querySelectorAll("[data-qs]").forEach(b => b.onclick = () => { listState.qstatus = b.dataset.qs;
    document.querySelectorAll("[data-qs]").forEach(x => x.setAttribute("aria-pressed", x === b)); load(); });
  const load = async () => {
    let rows; try { rows = await rpc("sys_crm_quotes", { p_q: listState.qq || null, p_status: listState.qstatus || null }); }
    catch (e) { $("qlist").innerHTML = `<div class="empty">${esc(crmErr(e))}</div>`; return; }
    const acc = rows.filter(q => q.status === "accepted").reduce((s, q) => s + Number(q.total || 0), 0);
    $("qlist").innerHTML = rows.length ? `<div class="card">${rows.map(q => `<div class="qline" data-q="${esc(q.id)}">
        <span><b class="ltr">${esc(q.quote_number || "—")}</b> · ${esc(q.lead_name || q.client_name || "")}<small>${fmtDay(q.quote_date)}${salesLevel() === 9 ? " · " + esc(q.created_by_name || "") : ""}</small></span>
        <span style="text-align:left"><span class="money">${money(q.total)}</span><br><span class="pill q-${esc(q.status)}">${esc(Q_ST[q.status] || q.status)}</span>
        ${q.discount_status && D_ST[q.discount_status] && q.status === "draft" ? ` <span class="pill d-${esc(q.discount_status)}">${D_ST[q.discount_status]}</span>` : ""}</span></div>`).join("")}</div>
        ${acc ? `<p class="hint">إجمالي المقبول في القايمة دي: <span class="money">${money(acc)}</span> ج</p>` : ""}`
      : `<div class="empty">مفيش عروض</div>`;
    document.querySelectorAll("[data-q]").forEach(a => a.onclick = () => { location.hash = "#quote/" + a.dataset.q; });
  };
  load();
}

// ---------------------------------------------------------------- lead detail
async function viewLead(id) {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let d; try { await crmMe(); d = await rpc("sys_crm_lead_get", { p_id: id }); } catch (e) { if (location.hash === "#lead/" + id) v.innerHTML = `<div class="empty">${esc(crmErr(e))}</div>`; return; }
  if (location.hash !== "#lead/" + id || !document.body.contains(v)) return;   // the user moved on while it was loading
  const l = d.lead, admin = salesLevel() === 9, accepted = d.quotations.filter(q => q.status === "accepted");
  const tl = [...d.follow_ups.map(f => ({ at: f.created_at, body: f.note, by: f.done_by_name || f.done_by })),
              ...d.interactions.map(i => ({ at: i.created_at, by: i.done_by, body: [CH[i.channel] || i.channel, OUT[i.outcome] || i.outcome].filter(Boolean).join(" · ") + (i.note ? " — " + i.note : "") }))]
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  v.innerHTML = `<div class="detail">
    <div class="tabs2"><a href="#clients">← العملاء</a></div>
    <div class="card">
      <div class="lead"><div class="top"><h2 style="margin:0">${esc(l.name)}</h2><span class="pill s-${esc(l.status)}">${esc(lbl(L_STATUS, l.status))}</span></div></div>
      <div class="quick"><a href="tel:${esc(l.phone)}">☎ اتصال</a><a href="${waLink(l.phone)}" target="_blank" rel="noopener">✆ واتساب</a>
        ${d.can_edit ? `<button id="lEdit">✎ تعديل</button>` : ""}</div>
      <dl class="kv"><dt>الموبايل</dt><dd class="ltr">${esc(l.phone)}</dd>
        ${l.area ? `<dt>المنطقة</dt><dd>${esc(l.area)}</dd>` : ""}
        <dt>جه منين</dt><dd>${esc(lbl(L_SOURCE, l.source))}</dd>
        <dt>النوع</dt><dd>${l.client_type === "dealer" ? "ديلر" : "عميل نهائي"}</dd>
        ${l.budget ? `<dt>الميزانية</dt><dd class="money">${money(l.budget)}</dd>` : ""}
        <dt>المتابعة الجاية</dt><dd>${fmtDay(l.next_follow_up)}</dd>
        <dt>المسؤول</dt><dd>${l.owner_email ? esc(l.owner_name || l.owner_email) : `<span style="color:var(--amber)">مش متوزّع</span>`}</dd>
        ${l.notes ? `<dt>ملاحظات</dt><dd style="white-space:pre-wrap">${esc(l.notes)}</dd>` : ""}</dl>
      ${admin ? `<div class="form"><label for="lAssign">وزّعه على</label><div class="row"><select id="lAssign" style="flex:1"><option value="">بيحمّل…</option></select>
        <button class="btn sm" id="lAssignBtn">حفظ</button></div></div>` : ""}
    </div>
    ${l.status === "won" && !accepted.length ? `<div class="warn red">العميل ده «اتقفل ✓» من غير عرض سعر مقبول — البيعة دي مش متحسبة لحد ما يتسجّل عرض «اتقبل».</div>` : ""}
    <div class="sec"><span>عروض الأسعار</span><span>${d.quotations.length}</span></div>
    <div class="card">${d.quotations.map(q => `<div class="qline" data-q="${esc(q.id)}"><span><b class="ltr">${esc(q.quote_number || "—")}</b><small>${fmtDay(q.quote_date)}</small></span>
        <span style="text-align:left"><span class="money">${money(q.total)}</span><br><span class="pill q-${esc(q.status)}">${esc(Q_ST[q.status] || q.status)}</span>
        ${q.status === "draft" && D_ST[q.discount_status] ? ` <span class="pill d-${esc(q.discount_status)}">${D_ST[q.discount_status]}</span>` : ""}</span></div>`).join("")
      || `<div class="empty" style="padding:10px">لسه مفيش عرض سعر — من غير عرض سعر البيعة ما تتحسبش</div>`}
      ${d.can_edit ? `<div class="actions"><button class="btn lime" id="lNewQ">+ عرض سعر جديد</button></div>` : ""}</div>
    ${d.can_edit ? `<div class="sec"><span>سجّل متابعة</span></div>
    <form class="card form" id="fuF"><textarea id="fuNote" required placeholder="حصل إيه؟ مثلاً: كلمته وطلب معاينة الخميس"></textarea>
      <div class="grid2"><div><label for="fuSt">غيّر الحالة</label><select id="fuSt">${opts(L_STATUS, "", "بدون تغيير")}</select></div>
      <div><label for="fuNext">المتابعة الجاية</label><input type="date" id="fuNext"></div></div>
      <div class="actions"><button class="btn" id="fuBtn">سجّل</button></div></form>` : ""}
    ${d.tasks.length ? `<div class="sec"><span>مهام العميل المفتوحة</span><span>${d.tasks.length}</span></div>
      <div class="card">${d.tasks.map(t => `<div class="act" data-ctask style="cursor:pointer">${esc(t.title)}<br><small>${esc(t.assigned_to || "")} · ${t.due_at ? esc(fmt(t.due_at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })) : "من غير ميعاد"}</small></div>`).join("")}</div>` : ""}
    <div class="sec"><span>التاريخ</span><span>${tl.length}</span></div>
    <div class="card"><ul class="tl">${tl.map(x => `<li>${esc(x.body)}<small>${esc(x.by || "")} · ${esc(fmt(x.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}</small></li>`).join("")
      || `<li class="hint">لسه مفيش متابعات</li>`}</ul></div>
    ${d.installations.length ? `<div class="sec"><span>تركيبات (بنفس الموبايل)</span><span>${d.installations.length}</span></div>
      <div class="card">${d.installations.map(s => `<div class="act" data-inst="${esc(s.id)}" style="cursor:pointer">${esc(s.customer_name || "")} — ${esc(s.status || "")}<br><small>${fmtDay(s.scheduled_date)} ${esc(s.scheduled_time || "")} · ${esc(s.technician || "")}</small></div>`).join("")}</div>` : ""}
  </div>`;
  document.querySelectorAll("[data-q]").forEach(a => a.onclick = () => { location.hash = "#quote/" + a.dataset.q; });
  document.querySelectorAll("[data-inst]").forEach(a => a.onclick = () => { location.hash = "#install/" + a.dataset.inst; });
  if ($("lEdit")) $("lEdit").onclick = () => openLeadForm(l);
  if ($("lNewQ")) $("lNewQ").onclick = () => { location.hash = "#qnew/" + id; };
  if ($("fuF")) $("fuF").onsubmit = async e => {
    e.preventDefault(); $("fuBtn").disabled = true;
    try { await rpc("sys_crm_follow_up", { p_lead: id, p_note: $("fuNote").value, p_status: $("fuSt").value || null, p_next: $("fuNext").value || null });
      toast("المتابعة اتسجّلت ✓"); viewLead(id); } catch (err) { toast(crmErr(err)); $("fuBtn").disabled = false; }
  };
  if (admin) {
    rpc("sys_crm_people").then(ppl => {
      $("lAssign").innerHTML = `<option value="">— محدش —</option>` + ppl.map(p => `<option value="${esc(p.email)}" ${p.email === l.owner_email ? "selected" : ""}>${esc(p.name)} (${esc(p.email)})</option>`).join("")
        + (l.owner_email && !ppl.some(p => p.email === l.owner_email) ? `<option value="${esc(l.owner_email)}" selected>${esc(l.owner_name || l.owner_email)}</option>` : "");
    }).catch(e => toast(crmErr(e)));
    $("lAssignBtn").onclick = async () => {
      try { await rpc("sys_crm_assign", { p_ids: [id], p_email: $("lAssign").value || null }); toast("اتوزّع ✓"); viewLead(id); } catch (e) { toast(crmErr(e)); } };
  }
}

// add / edit a lead — the add form only asks what's needed (name + mobile), the rest is optional
function openLeadForm(l) {
  if (salesLevel() < 2) return toast("صلاحيتك قراية بس");
  sheet(`<h2>${l ? "تعديل عميل" : "عميل جديد"}</h2>
    <form class="form" id="lf">
      <label for="lfName">الاسم *</label><input type="text" id="lfName" required maxlength="120" value="${esc(l?.name || "")}">
      <label for="lfPhone">الموبايل *</label><input type="tel" id="lfPhone" required class="ltr" inputmode="tel" value="${esc(l?.phone || "")}">
      <label>جه منين</label><div class="row" id="lfSrc">${L_SOURCE.map(([v, t]) => `<button type="button" class="chip" data-v="${v}" aria-pressed="${(l?.source || "") === v}">${t}</button>`).join("")}</div>
      <div class="grid2"><div><label for="lfArea">المنطقة / الكمبوند</label><input type="text" id="lfArea" value="${esc(l?.area || "")}"></div>
        <div><label for="lfType">النوع</label><select id="lfType">${opts([["end_customer", "عميل نهائي"], ["dealer", "ديلر"]], l?.client_type || "end_customer")}</select></div>
        <div><label for="lfBudget">الميزانية (جنيه)</label><input type="number" id="lfBudget" min="0" step="1000" class="ltr" value="${esc(l?.budget ?? "")}"></div>
        <div><label for="lfNext">المتابعة الجاية</label><input type="date" id="lfNext" value="${esc(l?.next_follow_up || "")}"></div></div>
      ${l ? `<label for="lfSt">الحالة</label><select id="lfSt">${opts(L_STATUS, l.status)}</select>` : ""}
      <label for="lfNotes">ملاحظات</label><textarea id="lfNotes">${esc(l?.notes || "")}</textarea>
      <div class="actions"><button class="btn lime" id="lfSave">${l ? "حفظ" : "إضافة"}</button><button type="button" class="btn line" id="lfCancel">إلغاء</button></div>
    </form>`);
  let src = l?.source || "";
  document.querySelectorAll("#lfSrc .chip").forEach(b => b.onclick = () => { src = b.dataset.v;
    document.querySelectorAll("#lfSrc .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  $("lfCancel").onclick = closeSheet;
  setTimeout(() => $("lfName").focus(), 50);
  $("lf").onsubmit = async e => {
    e.preventDefault(); $("lfSave").disabled = true;
    const data = { name: $("lfName").value, phone: $("lfPhone").value, area: $("lfArea").value, client_type: $("lfType").value,
      budget: $("lfBudget").value || null, next_follow_up: $("lfNext").value || null, notes: $("lfNotes").value };
    if (src) data.source = src;
    if (l) data.status = $("lfSt").value;
    try { const nid = await rpc("sys_crm_lead_save", { p_id: l?.id || null, p_data: data });
      closeSheet(); toast(l ? "اتعدل ✓" : "العميل اتضاف ✓");
      if (location.hash === "#lead/" + nid) viewLead(nid); else location.hash = "#lead/" + nid;
    } catch (err) { toast(crmErr(err)); $("lfSave").disabled = false; }
  };
}

// «+ عرض سعر» from the menu: pick the client first (a quotation always belongs to a client)
async function pickLeadForQuote() {
  sheet(`<h2>عرض سعر لمين؟</h2><input type="search" class="search" id="pkq" placeholder="اسم العميل أو الموبايل">
    <div id="pkl"><div class="empty">بيحمّل…</div></div>
    <div class="actions"><button class="btn line" id="pkNew">عميل جديد</button><button class="btn line" id="pkClose">إلغاء</button></div>`);
  $("pkClose").onclick = closeSheet; $("pkNew").onclick = () => openLeadForm();
  const load = async q => {
    try { const r = await rpc("sys_crm_leads", { p_q: q || null, p_status: null, p_scope: salesLevel() === 9 ? "all" : "mine" });
      $("pkl").innerHTML = r.rows.slice(0, 30).map(l => `<div class="qline" data-pk="${esc(l.id)}"><span>${esc(l.name)}<small class="ltr">${esc(l.phone)}</small></span><small>${esc(lbl(L_STATUS, l.status))}</small></div>`).join("")
        || `<div class="empty">مفيش — ضيف العميل الأول</div>`;
      document.querySelectorAll("[data-pk]").forEach(a => a.onclick = () => { closeSheet(); location.hash = "#qnew/" + a.dataset.pk; });
    } catch (e) { $("pkl").innerHTML = `<div class="empty">${esc(crmErr(e))}</div>`; }
  };
  let t; $("pkq").oninput = e => { clearTimeout(t); t = setTimeout(() => load(e.target.value), 300); };
  load("");
}

// ---------------------------------------------------------------- quotation: view + editor + PDF
let Q = null, qDirty = false, copyFrom = null;
const lineTotal = i => (Number(i.qty) || 0) * (Number(i.unit_price) || 0) * (1 - Math.min(Number(i.discount_pct) || 0, 100) / 100);
function calc() {
  const sub = Q.items.reduce((s, i) => s + lineTotal(i), 0), gross = Q.items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unit_price) || 0), 0);
  const instPct = Number(Q.head.install_pct) || 0, discPct = Number(Q.head.discount_pct) || 0;
  const inst = Math.round(sub * instPct / 100), disc = Math.round((sub + inst) * discPct / 100);
  const need = !crm.is_admin && (gross <= 0 ? discPct > 20 : 1 - sub * (1 - discPct / 100) / gross > 0.2001);
  return { sub, instPct, inst, discPct, disc, total: sub + inst - disc, need };
}
const priceFor = (p, type) => type === "dealer" ? (p.dealer_price ?? p.end_user_price) : p.end_user_price;
const pimg = id => id ? (products || []).find(p => p.id === id)?.image_url || null : null;

async function viewQuote(id, leadId) {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  try {
    await crmMe(); await loadProducts();
    if (id) {
      const d = await rpc("sys_crm_quote_get", { p_id: id }), q = d.quote;
      Q = { id, number: q.quote_number, lead: d.lead, lead_id: q.lead_id, status: q.status, can_edit: d.can_edit, can_review: d.can_review,
        discount_status: q.discount_status, discount_note: q.discount_note, discount_requested_by: q.discount_requested_by,
        head: { client_name: q.client_name, client_type: q.client_type, quote_date: q.quote_date, valid_until: q.valid_until,
                notes: q.notes || "", terms: q.terms || "", install_pct: Number(q.install_pct) || 0, discount_pct: Number(q.discount_pct) || 0 },
        items: d.items.map(i => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price), discount_pct: Number(i.discount_pct) || 0 })) };
      qDirty = false;
    } else {
      const d = await rpc("sys_crm_lead_get", { p_id: leadId }), l = d.lead, t = todayISO();
      Q = { id: null, number: null, lead: { id: leadId, name: l.name, phone: l.phone, client_type: l.client_type }, lead_id: leadId, status: "draft",
        can_edit: salesLevel() >= 2, can_review: salesLevel() >= 3, discount_status: "none",
        head: { client_name: l.name, client_type: l.client_type === "dealer" ? "dealer" : "end_customer", quote_date: t, valid_until: addDaysISO(t, 7),
                notes: "", terms: DEFAULT_TERMS, install_pct: 0, discount_pct: 0 }, items: [] };
      if (copyFrom && copyFrom.lead_id === leadId) { Q.items = copyFrom.items.map(i => ({ ...i })); Object.assign(Q.head, { ...copyFrom.head, quote_date: t, valid_until: addDaysISO(t, 7) }); }
      copyFrom = null; qDirty = true;
    }
  } catch (e) { v.innerHTML = `<div class="empty">${esc(crmErr(e))}</div>`; return; }
  renderQuote();
}

function renderQuote() {
  const v = $("view"), ed = Q.can_edit, c = calc(), h = Q.head;
  const freeP = crm.free_price, freeD = crm.free_discount;
  const discSel = (cur, attr) => freeD ? `<input type="number" min="0" max="100" step="any" class="ltr" ${attr} value="${cur || ""}" placeholder="0" ${ed ? "" : "disabled"}>`
    : `<select ${attr} ${ed ? "" : "disabled"}>${[...new Set([...DISCS, Number(cur) || 0])].sort((a, b) => a - b).map(d => `<option value="${d}" ${d === (Number(cur) || 0) ? "selected" : ""}>${d}%</option>`).join("")}</select>`;
  const discBox = () => {
    if (Q.status !== "draft" || !c.need && Q.discount_status !== "pending") return "";
    const st = Q.discount_status;
    if (st === "approved" && !qDirty) return `<div class="warn ok">✓ الخصم اتوافق عليه — تقدر تطلّع الـ PDF.</div>`;
    if (st === "pending") return `<div class="warn">⏳ الخصم مستني موافقة${Q.discount_requested_by ? " (طلبه " + esc(Q.discount_requested_by.split("@")[0]) + ")" : ""}.
      ${Q.can_review ? `<div class="actions"><button class="btn lime sm" id="dOk">موافق</button><button class="btn red sm" id="dNo">ارفض</button></div>` : ""}</div>`;
    return `<div class="warn ${st === "rejected" ? "red" : ""}">${st === "rejected" ? "الخصم اترفض" + (Q.discount_note ? ": " + esc(Q.discount_note) : "") + ". عدّل واطلب تاني." : "الخصم الإجمالي أكتر من 20% — لازم موافقة قبل ما العرض يتبعت."}
      ${ed ? `<div class="actions"><button class="btn sm" id="dReq">احفظ واطلب موافقة</button></div>` : ""}</div>`;
  };
  v.innerHTML = `<div class="detail">
    <div class="tabs2"><a href="#lead/${esc(Q.lead_id)}">← ${esc(Q.lead?.name || "العميل")}</a><a href="#quotes">العروض</a></div>
    <div class="card"><div class="lead"><div class="top"><h2 style="margin:0">${Q.number ? "عرض سعر <span class='ltr'>" + esc(Q.number) + "</span>" : "عرض سعر جديد"}</h2>
      <span class="pill q-${esc(Q.status)}">${esc(Q_ST[Q.status] || Q.status)}</span></div></div>
      ${!ed && Q.status !== "draft" ? `<p class="hint">العرض اتبعت للعميل فمش ممكن يتعدّل. لو محتاج تغيّر، اعمل «نسخة جديدة».</p>` : ""}
      <div class="form">
        <label for="hName">اسم العميل في العرض</label><input type="text" id="hName" value="${esc(h.client_name || "")}" ${ed ? "" : "disabled"}>
        <div class="grid2"><div><label for="hType">الأسعار</label><select id="hType" ${ed ? "" : "disabled"}>${opts([["end_customer", "سعر العميل"], ["dealer", "سعر الديلر"]], h.client_type)}</select></div>
          <div><label for="hDate">التاريخ</label><input type="date" id="hDate" value="${esc(h.quote_date || "")}" ${ed ? "" : "disabled"}></div>
          <div><label for="hValid">ساري لحد</label><input type="date" id="hValid" value="${esc(h.valid_until || "")}" ${ed ? "" : "disabled"}></div></div>
      </div></div>
    <div class="sec"><span>البنود</span><span>${Q.items.length}</span></div>
    <div id="qItems">${Q.items.map((i, n) => `<div class="qitem" data-n="${n}">
        <div class="r1">${pimg(i.product_id) || i.image_url ? `<img src="${esc(pimg(i.product_id) || i.image_url)}" alt="" loading="lazy">` : ""}
          <input data-k="name" value="${esc(i.name)}" dir="auto" aria-label="البند" ${ed ? "" : "disabled"}>${ed ? `<button class="x" data-del="${n}" aria-label="شيل">×</button>` : ""}</div>
        <div class="r2"><span><label>المكان</label><input data-k="room" value="${esc(i.room || "")}" placeholder="المكان" ${ed ? "" : "disabled"}></span>
          <span><label>العدد</label><input data-k="qty" type="number" min="0.01" step="any" inputmode="decimal" class="ltr" value="${esc(i.qty)}" ${ed ? "" : "disabled"}></span>
          <span><label>السعر</label><input data-k="unit_price" type="number" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(i.unit_price ?? "")}" ${!ed || (!freeP && i.product_id) ? "readonly" : ""}></span>
          <span><label>خصم</label>${discSel(i.discount_pct, `data-k="discount_pct"`)}</span></div>
        <div class="lt"><small>${i.description ? esc(i.description).slice(0, 80) : ""}</small><span class="money" data-lt="${n}">${money(lineTotal(i))}</span></div></div>`).join("")
      || `<div class="empty">ضيف منتجات من الكتالوج</div>`}</div>
    ${ed ? `<div class="actions"><button class="btn" id="addP">+ من الكتالوج</button><button class="btn line" id="addM">+ بند يدوي</button></div>` : ""}
    <div class="totals">
      <div><span>المجموع</span><span class="money" id="tSub">${money(c.sub)}</span></div>
      <div><span>تركيب ${ed ? `<input type="number" id="tInst" min="0" max="100" step="any" class="ltr" value="${h.install_pct || ""}" placeholder="0">%` : `(${h.install_pct || 0}%)`}</span><span class="money" id="tInstV">${money(c.inst)}</span></div>
      <div><span>خصم على العرض ${discSel(h.discount_pct, `id="tDisc"`)}</span><span class="money" id="tDiscV">${c.disc ? "−" + money(c.disc) : "0"}</span></div>
      <div class="t"><b>الإجمالي</b><span class="money" id="tTot">${money(c.total)} ج</span></div></div>
    <div id="dBox">${discBox()}</div>
    <div class="form card"><label for="hNotes">ملاحظات للعميل</label><textarea id="hNotes" ${ed ? "" : "disabled"}>${esc(h.notes || "")}</textarea>
      <label for="hTerms">الشروط</label><textarea id="hTerms" style="min-height:120px" class="ltr" ${ed ? "" : "disabled"}>${esc(h.terms || "")}</textarea></div>
    ${Q.id && Q.status === "sent" && salesLevel() >= 2 ? `<div class="actions"><button class="btn lime" data-set="accepted">العميل وافق ✓ (اتقبل)</button><button class="btn line" data-set="rejected">اترفض</button></div>` : ""}
    ${Q.id && Q.status === "accepted" ? `<div class="warn ok">✓ العرض ده اتقبل — بيتحسب بيعة للعميل «${esc(Q.lead?.name || "")}».</div><div id="saleBox"></div>` : ""}
    <div class="sticky-actions">${ed ? `<button class="btn lime" id="qSave">حفظ</button>` : ""}
      <button class="btn" id="qPdf">📄 PDF وابعته</button>${Q.id ? `<button class="btn line" id="qCopy">نسخة جديدة</button>` : ""}</div>
  </div>`;
  wireQuote();
}

function wireQuote() {
  const ed = Q.can_edit, upd = () => {
    const c = calc();
    $("tSub").textContent = money(c.sub); $("tInstV").textContent = money(c.inst);
    $("tDiscV").textContent = c.disc ? "−" + money(c.disc) : "0"; $("tTot").textContent = money(c.total) + " ج";
    Q.items.forEach((i, n) => { const el = document.querySelector(`[data-lt="${n}"]`); if (el) el.textContent = money(lineTotal(i)); });
    $("dBox").innerHTML = ""; // re-shown after save (approval state depends on the saved numbers)
  };
  if (ed) {
    document.querySelectorAll(".qitem").forEach(box => {
      const it = Q.items[+box.dataset.n];
      box.querySelectorAll("[data-k]").forEach(inp => inp.addEventListener("input", () => {
        const k = inp.dataset.k; it[k] = ["qty", "unit_price", "discount_pct"].includes(k) ? (inp.value === "" ? 0 : Number(inp.value)) : inp.value;
        qDirty = true; upd(); }));
    });
    document.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { Q.items.splice(+b.dataset.del, 1); qDirty = true; readHead(); renderQuote(); });
    [["hName", "client_name"], ["hDate", "quote_date"], ["hValid", "valid_until"], ["hNotes", "notes"], ["hTerms", "terms"]].forEach(([id, k]) =>
      $(id).addEventListener("input", () => { Q.head[k] = $(id).value; qDirty = true; }));
    $("hType").onchange = () => { Q.head.client_type = $("hType").value; let n = 0;
      Q.items.forEach(i => { const p = i.product_id && products.find(x => x.id === i.product_id); if (p) { i.unit_price = Number(priceFor(p, Q.head.client_type)) || 0; n++; } });
      qDirty = true; readHead(); renderQuote(); if (n) toast("الأسعار اتحدّثت حسب النوع"); };
    $("tInst").oninput = () => { Q.head.install_pct = Number($("tInst").value) || 0; qDirty = true; upd(); };
    $("tDisc").addEventListener("input", () => { Q.head.discount_pct = Number($("tDisc").value) || 0; qDirty = true; upd(); });
    $("addP").onclick = openPicker;
    $("addM").onclick = () => { readHead(); Q.items.push({ product_id: null, name: "", room: lastRoom(), qty: 1, unit_price: 0, discount_pct: 0 }); qDirty = true; renderQuote();
      const all = document.querySelectorAll('.qitem [data-k="name"]'); all[all.length - 1]?.focus(); };
    $("qSave").onclick = async () => { if (await saveQuote()) toast(`العرض ${Q.number} اتحفظ ✓`); };
  }
  if ($("dReq")) $("dReq").onclick = async () => {
    if ((qDirty || !Q.id) && !await saveQuote()) return;
    try { Q.discount_status = await rpc("sys_crm_quote_discount", { p_id: Q.id, p_action: "request" }); toast("طلب الموافقة اتبعت ✓"); renderQuote(); } catch (e) { toast(crmErr(e)); } };
  if ($("dOk")) $("dOk").onclick = () => review("approve");
  if ($("dNo")) $("dNo").onclick = () => review("reject");
  document.querySelectorAll("[data-set]").forEach(b => b.onclick = async () => {
    try { Q.status = await rpc("sys_crm_quote_set_status", { p_id: Q.id, p_status: b.dataset.set }); toast(Q.status === "accepted" ? "اتقبل ✓ — اتحسبت بيعة" : "اتسجّل"); viewQuote(Q.id); }
    catch (e) { toast(crmErr(e)); } });
  if ($("qCopy")) $("qCopy").onclick = () => { readHead(); copyFrom = { lead_id: Q.lead_id, items: Q.items.map(({ image_url, ...i }) => i), head: { ...Q.head } };
    location.hash = "#qnew/" + Q.lead_id; };
  $("qPdf").onclick = makePdf; loadScript(HTML2PDF_URL).catch(() => {});
}
async function review(action) {
  let note = null;
  if (action === "reject") { note = await ask("رافض الخصم ليه؟", "مثلاً: أقصى حاجة 25%"); if (!note) return; }
  try { Q.discount_status = await rpc("sys_crm_quote_discount", { p_id: Q.id, p_action: action, p_note: note }); toast(action === "approve" ? "وافقت على الخصم ✓" : "الخصم اترفض"); viewQuote(Q.id); }
  catch (e) { toast(crmErr(e)); }
}
function readHead() {
  if (!Q.can_edit || !$("hName")) return;
  Object.assign(Q.head, { client_name: $("hName").value, client_type: $("hType").value, quote_date: $("hDate").value, valid_until: $("hValid").value,
    notes: $("hNotes").value, terms: $("hTerms").value, install_pct: Number($("tInst").value) || 0, discount_pct: Number($("tDisc").value) || 0 });
}
const lastRoom = () => Q.items.length ? Q.items[Q.items.length - 1].room || "" : "";

async function saveQuote() {
  readHead();
  const items = Q.items.filter(i => String(i.name || "").trim());
  if (!items.length) { toast("ضيف بند واحد على الأقل"); return false; }
  const b = $("qSave"); if (b) { b.disabled = true; b.textContent = "بيحفظ…"; }
  try {
    const r = await rpc("sys_crm_quote_save", { p_id: Q.id, p_lead: Q.lead_id, p_head: Q.head,
      p_items: items.map(i => ({ product_id: i.product_id, name: i.name.trim(), description: i.description || null, room: i.room || null,
        qty: Number(i.qty), unit_price: Number(i.unit_price) || 0, discount_pct: Number(i.discount_pct) || 0 })) });
    const fresh = !Q.id;
    Q.id = r.id; Q.number = r.quote_number; Q.discount_status = r.discount_status; Q.items = items; qDirty = false;
    if (fresh) { history.replaceState(null, "", "#quote/" + r.id); }
    await viewQuote(r.id); return true;
  } catch (e) { toast(crmErr(e)); return false; }
  finally { if (b && document.body.contains(b)) { b.disabled = false; b.textContent = "حفظ"; } }
}

function openPicker() {
  readHead();
  const active = products, brands = [...new Set(active.map(p => (p.brand || "").trim()).filter(Boolean))].sort();
  let cat = "", brand = "";
  sheet(`<h2>ضيف من الكتالوج</h2>
    <div class="row" style="gap:6px;margin:8px 0"><input type="search" class="search" id="pq" placeholder="دوّر بالاسم أو الكود" style="flex:2;margin:0">
      <select id="pb" style="flex:1;border:1px solid var(--line);border-radius:8px;background:#fff"><option value="">كل البراندات</option>${brands.map(b => `<option>${esc(b)}</option>`).join("")}</select></div>
    <div class="chips" id="pc"></div><div class="pgrid" id="pg"></div>
    <div class="actions"><button class="btn lime" id="pDone">تمام</button></div>`);
  const draw = () => {
    const q = $("pq").value.trim().toLowerCase();
    const pool = active.filter(p => (!brand || (p.brand || "").trim() === brand) && (!q || [p.name, p.code, p.brand, p.category].some(x => String(x || "").toLowerCase().includes(q))));
    const cats = [...new Set(pool.map(p => p.category || "أخرى"))].sort();
    if (cat && !cats.includes(cat)) cat = "";
    $("pc").innerHTML = [["", `الكل (${pool.length})`], ...cats.map(c => [c, `${c} (${pool.filter(p => (p.category || "أخرى") === c).length})`])]
      .map(([c, l]) => `<button class="chip" data-c="${esc(c)}" aria-pressed="${c === cat}" dir="auto">${esc(l)}</button>`).join("");
    document.querySelectorAll("#pc [data-c]").forEach(b => b.onclick = () => { cat = b.dataset.c; draw(); });
    const inQ = {}; Q.items.forEach(i => { if (i.product_id) inQ[i.product_id] = (inQ[i.product_id] || 0) + (Number(i.qty) || 0); });
    const hits = pool.filter(p => !cat || (p.category || "أخرى") === cat).slice(0, 300);
    $("pg").innerHTML = hits.map(p => { const pr = priceFor(p, Q.head.client_type);
      return `<button class="pcard" data-p="${esc(p.id)}" title="${esc(p.name)}">${inQ[p.id] ? `<span class="cnt">${inQ[p.id]}</span>` : ""}
        ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : `<span class="ph">📦</span>`}
        <span class="pn" dir="auto">${esc(p.name)}</span><span class="pp">${pr != null ? money(pr) + " LE" : "من غير سعر"}</span></button>`; }).join("")
      || `<div class="empty" style="grid-column:1/-1">مفيش منتج بالاسم ده — استخدم «بند يدوي»</div>`;
    document.querySelectorAll("#pg [data-p]").forEach(b => b.onclick = () => {
      const p = active.find(x => x.id === b.dataset.p), room = lastRoom();
      const same = Q.items.find(i => i.product_id === p.id && (i.room || "") === room);
      if (same) same.qty = (Number(same.qty) || 0) + 1;
      else Q.items.push({ product_id: p.id, name: p.name, description: p.description, room, qty: 1, unit_price: Number(priceFor(p, Q.head.client_type)) || 0, discount_pct: 0, image_url: p.image_url });
      qDirty = true; toast("اتضاف: " + p.name); draw();
    });
  };
  $("pq").oninput = draw; $("pb").onchange = e => { brand = e.target.value; draw(); };
  $("pDone").onclick = () => { closeSheet(); renderQuote(); };
  $("sheetBg").addEventListener("click", e => { if (e.target.id === "sheetBg") renderQuote(); });
  draw();
}

// ---------- PDF (same template and method as crm.html: html2pdf in the browser) ----------
function loadScript(src) {
  const one = u => new Promise((ok, fail) => { if (window.html2pdf) return ok();
    const s = document.createElement("script"); s.src = u; s.onload = ok; s.onerror = () => fail(new Error("load " + u)); document.head.appendChild(s); });
  return one(src).catch(() => src === HTML2PDF_URL ? one(HTML2PDF_CDN) : Promise.reject(new Error("load " + src)));
}
function keepArabicSpaces(root) { // html2canvas drops spaces between Arabic words; join them with no-break runs
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
  while (w.nextNode()) if (/[؀-ۿ]/.test(w.currentNode.nodeValue)) nodes.push(w.currentNode);
  nodes.forEach(n => { n.nodeValue = n.nodeValue.split("\n").map(line => { const ws = line.split(/ +/), out = [];
    for (let i = 0; i < ws.length; i += 5) out.push(ws.slice(i, i + 5).join(" ")); return out.join("  "); }).join("\n"); });
}
function buildPdf() {
  let holder = $("pdfHolder");
  if (!holder) { holder = document.createElement("div"); holder.id = "pdfHolder"; holder.setAttribute("aria-hidden", "true");
    holder.innerHTML = `<div id="pdfDoc" dir="ltr"></div>`; document.body.appendChild(holder); }
  const t = calc(), h = Q.head;
  const d = v => v ? new Date(v + "T00:00:00").toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" }) : "—";
  const n2 = v => Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const order = [], groups = {};
  Q.items.forEach(i => { const r = (i.room || "").trim(); if (!(r in groups)) { groups[r] = []; order.push(r); } groups[r].push(i); });
  const hasRooms = order.some(r => r);
  const rows = order.map(r => (hasRooms ? `<tr class="room-row"><td colspan="5">${esc(r || "General")}</td></tr>` : "") +
    groups[r].map(i => { const img = pimg(i.product_id) || i.image_url; return `<tr><td dir="auto">${img ? `<div class="d-prod"><img src="${esc(img)}" alt=""><span>${esc(i.name)}</span></div>` : esc(i.name)}</td>
      <td>${n2(i.qty)} Units</td><td>${n2(i.unit_price)}</td><td>${Number(i.discount_pct) ? n2(i.discount_pct) : ""}</td><td class="amt">${n2(lineTotal(i))} LE</td></tr>`; }).join("")).join("");
  const extra = (t.inst ? `<div class="s"><span>Installation (${n2(t.instPct)}%)</span><span>${n2(t.inst)} LE</span></div>` : "") +
                (t.disc ? `<div class="s"><span>Discount (${n2(t.discPct)}%)</span><span>-${n2(t.disc)} LE</span></div>` : "");
  $("pdfDoc").innerHTML = `
    <div class="d-band"><div><img src="/logo-black.png" alt="aix"><div class="d-mail">${COMPANY.email}</div><div class="d-phone">${COMPANY.phone}</div></div>
      <div class="d-addr">${COMPANY.address.join("<br>")}</div></div>
    <div class="d-titlerow"><div class="d-title">Quotation # ${esc(Q.number)}</div></div>
    <div class="d-body"><div class="d-cust"><div dir="auto">${esc(h.client_name)}</div></div>
      <div class="d-info"><div><b>Quotation Date</b>${d(h.quote_date)}</div><div><b>Expiration</b>${d(h.valid_until)}</div><div><b>Contact</b>${COMPANY.contact}</div></div>
      <div class="d-tbl"><table><thead><tr><th>Description</th><th>Quantity</th><th>Unit Price</th><th>Disc.%</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="d-sums">${extra ? `<div style="margin-top:6px">${extra}</div>` : ""}<div class="d-total"><span>Total</span><span>${n2(t.total)} LE</span></div></div>
      ${(h.terms || "").trim() ? `<div class="d-terms" dir="auto">${esc(h.terms.trim())}</div>` : ""}
      ${(h.notes || "").trim() ? `<div class="d-note" dir="auto">${esc(h.notes.trim())}</div>` : ""}</div>`;
  keepArabicSpaces($("pdfDoc"));
  return $("pdfDoc");
}
async function shareOrDownload(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); return "shared"; }
    catch (e) { if (e.name === "AbortError") return "cancelled"; }
  }
  pdfSheet(file); return "sheet";
}
// always-works fallback: a sheet with a real link the person taps (phones block auto-download / share after a wait)
function pdfSheet(file) {
  const url = URL.createObjectURL(file), canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  sheet(`<h2>الـ PDF جاهز ✓</h2><p class="hint">${esc(file.name)}</p><div class="actions" style="flex-direction:column;gap:8px">
    ${canShare ? `<button class="btn lime" id="pdfShare">📤 ابعته (واتساب…)</button>` : ""}
    <a class="btn" id="pdfOpen" href="${url}" download="${esc(file.name)}" target="_blank" rel="noopener">⬇️ افتح / نزّل الـ PDF</a>
    <button class="btn line" id="pdfClose">قفل</button></div>`);
  if ($("pdfShare")) $("pdfShare").onclick = async () => { try { await navigator.share({ files: [file], title: file.name }); closeSheet(); } catch (e) { if (e.name !== "AbortError") toast("المشاركة ما اشتغلتش — دوس «افتح / نزّل»"); } };
  $("pdfClose").onclick = closeSheet;
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
}
// trace each PDF step to the server (sys_client_log, SQL 129) so a failure on someone's phone can be read by the admin
const pdfTrace = (step, msg, extra) => { try { rpc("sys_client_log_add", { p_step: "pdf." + step, p_msg: msg ? String(msg).slice(0, 1000) : null,
  p_ua: navigator.userAgent, p_extra: Object.assign({ quote: Q && Q.number, standalone: !!(window.matchMedia && matchMedia("(display-mode: standalone)").matches) }, extra || {}) }).catch(() => {}); } catch { /* never block the PDF */ } };
// عبدالله: مفيش PDF غير لما اسم العميل وبياناته يتكتبوا الأول (اسم حقيقي فيه حروف، ورقم تليفون العميل)
function clientReady() {
  readHead();
  const name = String(Q.head?.client_name || "").trim(), phone = String(Q.lead?.phone || "").replace(/\D/g, "");
  const badName = name.length < 3 || !/[A-Za-z\u0600-\u06FF]/.test(name);
  if (badName) { toast("اكتب اسم العميل الحقيقي الأول (مش رقم) — وبعدين اعمل الـ PDF"); $("hName")?.focus(); return false; }
  if (phone.length < 10) { toast("بيانات العميل ناقصة: رقم تليفونه مش متسجّل. كمّلها من صفحة العميل الأول"); return false; }
  return true;
}
let pendingFile = null;
async function makePdf() {
  const btn = $("qPdf"); pdfTrace("click", null, { id: Q && Q.id, dirty: qDirty, status: Q && Q.status, pending: !!pendingFile });
  if (pendingFile) { await shareOrDownload(pendingFile); pendingFile = null; btn.textContent = "📄 PDF وابعته"; return; }
  if (!clientReady()) return;
  if (Q.can_edit && (qDirty || !Q.id)) { if (!await saveQuote()) return; }
  if (Q.status === "draft" && calc().need && Q.discount_status !== "approved") {
    toast(Q.discount_status === "pending" ? "لسه مستني موافقة على الخصم" : "الخصم أكتر من 20% ومحتاج موافقة — اضغط «احفظ واطلب موافقة»"); renderQuote(); return;
  }
  const b = $("qPdf"); b.disabled = true; b.textContent = "بيجهز الـ PDF…";
  pdfTrace("start");
  try {
    await loadScript(HTML2PDF_URL); pdfTrace("lib", null, { ok: !!window.html2pdf });
    const el = buildPdf(), filename = `${Q.number}.pdf`, back = window.scrollY;
    window.scrollTo(0, 0);
    const blob = await html2pdf().set({ margin: [16, 0, 42, 0], filename, image: { type: "jpeg", quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff", scrollX: 0, scrollY: 0 },
      jsPDF: { unit: "pt", format: "a4", orientation: "portrait" }, pagebreak: { mode: ["css", "legacy"] } })
      .from(el).toPdf().get("pdf").then(pdf => {
        const n = pdf.internal.getNumberOfPages(), W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
        for (let i = 1; i <= n; i++) { pdf.setPage(i); pdf.setDrawColor(40); pdf.setLineWidth(0.7); pdf.line(25, H - 32, W - 25, H - 32);
          pdf.setFont("helvetica", "normal"); pdf.setFontSize(9); pdf.setTextColor(30); pdf.text(COMPANY.tagline, 25, H - 18);
          pdf.setTextColor(110); pdf.text(`Page ${i} / ${n}`, W - 25, H - 18, { align: "right" }); }
      }).outputPdf("blob").finally(() => window.scrollTo(0, back));
    pdfTrace("built", null, { size: blob && blob.size });
    const file = new File([blob], filename, { type: "application/pdf" });
    if (Q.status === "draft") { try { Q.status = await rpc("sys_crm_quote_set_status", { p_id: Q.id, p_status: "sent" }); } catch (e) { toast(crmErr(e)); } }
    const r = await shareOrDownload(file); pdfTrace("done", r);
    if (r === "shared" && Q.status === "sent" && Q.can_edit && !crm.is_admin) viewQuote(Q.id);
  } catch (e) { pdfTrace("error", (e && (e.stack || e.message)) || String(e)); toast("مقدرتش أعمل الـ PDF: " + String(e && e.message || e).slice(0, 80) + " — جرّب تاني"); console.error(e); }
  finally { const nb = $("qPdf"); if (nb) { nb.disabled = false; if (!pendingFile) nb.textContent = "📄 PDF وابعته"; } }
}

// ---------------------------------------------------------------- admin screen add-ons (templates, new sign-ups, who owns what)
const TEMPLATES = [["sales", "مبيعات", "المبيعات يعدّل + المهام يعدّل"], ["tech", "فني", "المهام يعدّل + المخزون يشوف + التركيبات يعدّل"], ["ops", "مدير تشغيل", "كل حاجة يعدّل"]];
const appViewAdmin = viewAdmin;
viewAdmin = async function () {
  await appViewAdmin();
  if (!me?.is_admin || isDemo() || !$("addF")) return;
  const comps = me.companies || [], box = document.createElement("div");
  box.innerHTML = `<div class="card"><b>قوالب صلاحيات — بضغطة</b><p class="hint">اكتب الإيميل (أو اختار من الحسابات الجديدة تحت) ودوس على القالب. القالب بيحط الصلاحيات دي بالظبط في الشركة دي ويشيل الباقي.</p>
      <div class="form"><input type="email" id="tplEmail" class="ltr" placeholder="name@example.com">
      ${comps.length > 1 ? `<select id="tplCo" style="margin-top:8px">${comps.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("")}</select>` : ""}
      <div class="menu-list">${TEMPLATES.map(([k, l, d]) => `<button type="button" data-tpl="${k}"><span>⚡</span>${l}<small style="color:var(--muted);font-weight:400;margin-inline-start:auto">${d}</small></button>`).join("")}</div></div></div>
    <div class="card" id="signups"><b>حسابات جديدة لسه من غير صلاحية</b><div class="hint">بيحمّل…</div></div>
    <div class="card" id="owners"><b>مين صاحب إيه في الـ CRM</b><div class="hint">بيحمّل…</div></div>`;
  $("view").insertBefore(box, $("view").children[1] || null);
  document.querySelectorAll("[data-tpl]").forEach(b => b.onclick = async () => {
    const em = $("tplEmail").value.trim().toLowerCase(); if (!em) { toast("اكتب الإيميل الأول"); $("tplEmail").focus(); return; }
    const co = $("tplCo")?.value || comps[0]?.id || "aix";
    try { await rpc("sys_apply_template", { p_company: co, p_email: em, p_template: b.dataset.tpl });
      toast(`${em}: قالب «${TEMPLATES.find(t => t[0] === b.dataset.tpl)[1]}» اتطبّق ✓`); viewAdmin(); } catch (e) { toast(crmErr(e)); } });
  rpc("sys_pending_signups").then(list => {
    $("signups").innerHTML = `<b>حسابات جديدة لسه من غير صلاحية</b>` + (list.length ? list.map(s => `<div class="qline" data-su="${esc(s.email)}"><span class="ltr">${esc(s.email)}<small>${esc(ago(s.created_at))}${s.confirmed ? "" : " · لسه ما أكّدش الإيميل"}</small></span><small>اختار ↑</small></div>`).join("")
      : `<div class="hint">مفيش — أي حد يعمل حساب من «إنشاء حساب جديد» هيظهر هنا.</div>`);
    document.querySelectorAll("[data-su]").forEach(a => a.onclick = () => { $("tplEmail").value = a.dataset.su; $("tplEmail").scrollIntoView({ block: "center" }); });
  }).catch(e => { $("signups").innerHTML = `<b>حسابات جديدة</b><div class="hint">${esc(crmErr(e))}</div>`; });
  rpc("sys_crm_ownership").then(rows => {
    $("owners").innerHTML = `<b>مين صاحب إيه في الـ CRM</b><p class="hint">بالإيميل (ولو القديم متسجّل بالاسم، بيتربط من team_members). أول ما الشخص يعمل حساب بنفس الإيميل، داتاه بتظهرله لوحدها.</p>
      <div class="tbl-wrap"><table class="own"><thead><tr><th>الشخص</th><th>عملاء</th><th>عروض</th><th>متابعات</th><th>مهام مفتوحة</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${r.email ? `${esc(r.name)}<br><small class="ltr" style="color:var(--muted)">${esc(r.email)}${r.has_account ? "" : " · مالوش حساب"}</small>` : `<a href="#clients/unassigned">مش متوزّع ←</a>`}</td>
        <td class="n">${r.leads}</td><td class="n">${r.quotations}</td><td class="n">${r.follow_ups}</td><td class="n">${r.open_tasks}</td></tr>`).join("")}</tbody></table></div>`;
  }).catch(e => { $("owners").innerHTML = `<b>مين صاحب إيه</b><div class="hint">${esc(crmErr(e))}</div>`; });
};

// ---------------------------------------------------------------- sign-up: tell an existing account to log in instead
$("signupBtn").onclick = async () => {
  $("loginErr").textContent = "";
  const email = $("email").value.trim(), password = $("password").value;
  if (!email || password.length < 8) { $("loginErr").textContent = "اكتب إيميلك وباسورد 8 حروف أو أكتر، وبعدين دوس «إنشاء حساب جديد»"; return; }
  if (!sb && window.supabase) sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  if (!sb) { $("loginErr").textContent = "مكتبة الاتصال ما اتحمّلتش — جرّب تاني"; return; }
  $("signupBtn").disabled = true;
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  $("signupBtn").disabled = false;
  const exists = (error && /already registered|already exists|user_already_exists/i.test(error.message + (error.code || "")))
    || (!error && data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0);
  if (exists) { $("loginErr").textContent = "الإيميل ده ليه حساب قبل كده (من الـ CRM). ادخل بباسوردك القديم، أو دوس «نسيت الباسورد»."; return; }
  if (error) { $("loginErr").textContent = arErr(error); return; }
  if (data.session) { api = realApi(); boot(); toast("اتعمل حسابك — الأدمن هيديك الصلاحيات"); }
  else toast("اتعمل حسابك ✓ افتح إيميلك وأكّد، وبعدين ادخل. الأدمن هيديك الصلاحيات");
};

// app.js may have finished booting before this file loaded: draw the current screen again
if (me && api) route();
