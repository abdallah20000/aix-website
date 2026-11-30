// نظام AIX — «المطلوب مننا»: ليستة المواعيد (تحت سكاجول «جدولي» في الرئيسية) + صفحة #agenda (الكالندر + الليستة كاملة).
// خط زمني: المتأخر فوق بالأحمر، وبعده النهارده / بكرة / الأسبوع. كل بند: الوقت + النوع + العميل/المكان + زرار سريع.
// Data: sys_my_agenda(p_who) + sys_agenda_set (migration 127). The home card is part of the cached home screen (team.js).
"use strict";

const AG_K = { task: ["☑", "مهمة"], crm: ["📞", "مهمة عميل"], visit: ["📐", "معاينة"], collect: ["💵", "تحصيل"], install_plan: ["🔧", "تحديد تركيب"],
  followup: ["📞", "متابعة"], quote: ["🧾", "عرض سعر"], install: ["🔧", "تركيب"], sale_deliver: ["📦", "تسليم بيعة"], sale_collect: ["💵", "تحصيل"],
  purchase_receive: ["🛒", "استلام مشتريات"], import_stage: ["🚢", "استيراد"] };
const AG_DATEABLE = ["sale_deliver", "sale_collect", "purchase_receive", "import_stage"];
const AG_TABS = [["today", "النهارده"], ["tomorrow", "بكرة"], ["week", "الأسبوع"]];
let agTab = "today", agWho = "", agLast = null;

function agBuckets(ag) {
  const b = { late: [], today: [], tomorrow: [], week: [] };
  for (const x of ag?.items || []) {
    if (x.late) b.late.push(x);
    else if (x.on === ag.today) b.today.push(x);
    else if (x.on === ag.tomorrow) b.tomorrow.push(x);
    else b.week.push(x);
  }
  return b;
}
const agDay = (x, ag) => x.on === ag.today ? "النهارده" : x.on === ag.tomorrow ? "بكرة"
  : fmt(x.on + "T12:00:00", { weekday: "long", day: "numeric", month: "short" });
const agTime = x => { if (!x.tm) return "طول اليوم"; const [h, m] = x.tm.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`; };

function agRow(x, ag, showDay) {
  const [ic, kl] = AG_K[x.k] || ["•", x.k], who = [x.who, ag.who == null && ag.is_admin && x.owner_name ? "👤 " + x.owner_name : ""].filter(Boolean).join(" · ");
  const acts = [];
  if (x.act === "task_done") acts.push(`<button type="button" class="st done" data-agdone="${esc(x.id)}">✓ خلصت</button>`);
  if (x.act === "crm_form" && typeof openCallForm === "function") acts.push(`<button type="button" class="st done" data-agform="${esc(x.id)}">✓ خلصت</button>`);
  if (x.phone) acts.push(`<a class="st" href="tel:${esc(String(x.phone).replace(/[^\d+]/g, ""))}">📞 اتصل</a>`);
  if (AG_DATEABLE.includes(x.k)) acts.push(`<button type="button" class="st" data-agdate="${esc(x.k)}|${esc(x.id)}">📅 ${x.on ? "غيّر الميعاد" : "حدّد ميعاد"}</button>`);
  if (x.asg && ag.can_assign) acts.push(`<button type="button" class="st" data-agasg="${esc(x.k)}|${esc(x.id)}">↪ حوّل لـ</button>`);
  acts.push(`<button type="button" class="st" data-agopen="${esc(x.open)}">افتح ←</button>`);
  const pick = typeof schSelMode !== "undefined" && schSelMode && x.asg
    ? `<label class="agpick"><input type="checkbox" data-agsel="${esc(x.k)}|${esc(x.id)}" ${schSel.has(x.k + "|" + x.id) ? "checked" : ""} aria-label="اختار"></label>` : "";
  return `<div class="agrow ${x.late ? "late" : ""}" data-k="${esc(x.k)}">${pick}
    <div class="agt"><b>${x.on ? esc(agTime(x)) : "—"}</b>${showDay && x.on ? `<small>${esc(agDay(x, ag))}</small>` : ""}</div>
    <div class="agm"><span class="agk">${ic} ${esc(kl)}${x.late ? ` · <b class="late">متأخر</b>` : ""}${x.urgent ? ` · <b class="late">عاجلة</b>` : ""}</span>
      <b class="agti">${esc(x.title)}${x.amount ? ` <small>(${money(x.amount)} ج)</small>` : ""}</b>${who ? `<small>${esc(who)}</small>` : ""}
      <div class="agacts">${acts.join("")}</div></div></div>`;
}

// p.full = the #agenda page (all rows + «من غير ميعاد» + its own person filter); otherwise the home card (6 rows a tab)
function agendaBlock(ag, p = {}) {
  if (!ag) return "";
  agLast = ag;
  const b = agBuckets(ag), lim = p.full ? 1e9 : 6, cut = (rows, showDay) => rows.slice(0, lim).map(x => agRow(x, ag, showDay)).join("")
    + (rows.length > lim ? `<button type="button" class="link" data-agall>و${rows.length - lim} كمان — كل الجدول ←</button>` : "");
  const rows = b[agTab];
  const filt = p.full && !p.nofilter && ag.is_admin && ag.people ? `<div class="dfilter"><label>جدول مين؟</label><select id="agWho"><option value="">الكل</option>
      ${ag.people.map(x => `<option value="${esc(x.email)}" ${x.email === agWho ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>` : "";
  return `<section class="dsec agenda" id="agenda">
    <h3>📋 المطلوب مننا${ag.who_name ? ` — ${esc(ag.who_name)}` : ag.is_admin && ag.who == null ? " — الكل" : ""}
      ${p.full ? "" : `<button type="button" class="link" data-agall>الليستة كلها ←</button>`}</h3>${filt}
    ${b.late.length ? `<div class="aglate"><h4>⚠ متأخر (${b.late.length})</h4>${cut(b.late, true)}</div>` : ""}
    <div class="chips agtabs">${AG_TABS.map(([k, l]) => `<button type="button" class="chip" data-agtab="${k}" aria-pressed="${k === agTab}">${l} <b>${b[k].length}</b></button>`).join("")}</div>
    <div class="aglist">${rows.length ? cut(rows, agTab === "week") : `<p class="hint">${agTab === "today" ? "مفيش حاجة النهارده ✓" : agTab === "tomorrow" ? "مفيش حاجة بكرة" : "مفيش حاجة الأسبوع ده"}</p>`}</div>
    ${(ag.undated || []).length ? (p.full
      ? `<details class="agund"><summary>من غير ميعاد (${ag.undated.length})</summary>${ag.undated.map(x => agRow(x, ag, false)).join("")}</details>`
      : `<button type="button" class="link" data-agall>${ag.undated.length} حاجة مفتوحة من غير ميعاد ←</button>`) : ""}
  </section>`;
}

function wireAgenda(root, reload) {
  if (!root) return;
  root.querySelectorAll("[data-agtab]").forEach(b => b.onclick = () => { agTab = b.dataset.agtab; const s = root.querySelector("#agenda");
    if (s && agLast) { s.outerHTML = agendaBlock(agLast, { full: here("agenda") }); wireAgenda(root, reload); } });
  root.querySelectorAll("[data-agall]").forEach(b => b.onclick = () => { location.hash = "#agenda"; });
  root.querySelectorAll("[data-agopen]").forEach(b => b.onclick = () => { location.hash = b.dataset.agopen; });
  root.querySelectorAll("[data-agdone]").forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { const s = await rpc("sys_task_set_status", { p_id: b.dataset.agdone, p_status: "done", p_reason: null });
      toast(s === "review" ? "اتبعتت للي ادّاها عشان يوافق" : "خلصت ✓"); reload(); }
    catch (e) { b.disabled = false; toast(typeof arErr === "function" ? arErr(e) : e.message); } });
  root.querySelectorAll("[data-agform]").forEach(b => b.onclick = () => {
    const x = (agLast?.items || []).find(i => String(i.id) === b.dataset.agform); if (!x) return;
    openCallForm({ task: { id: x.id, type: x.type, title: x.title }, lead: { id: x.lead, name: (x.who || "").split(" · ")[0], phone: x.phone }, done: reload }); });
  const agItem = v => [...(agLast?.items || []), ...(agLast?.undated || [])].find(i => i.k + "|" + i.id === v);
  root.querySelectorAll("[data-agasg]").forEach(b => b.onclick = () => { const x = agItem(b.dataset.agasg); if (x) schPick([x]); });
  root.querySelectorAll("[data-agsel]").forEach(b => b.onchange = () => { const x = agItem(b.dataset.agsel); if (x) schToggle(x); });
  root.querySelectorAll("[data-agdate]").forEach(b => b.onclick = () => agDateSheet(...b.dataset.agdate.split("|"), reload));
  const w = root.querySelector("#agWho"); if (w) w.onchange = () => { agWho = w.value; reload(); };
}

function agDateSheet(kind, id, reload) {
  const x = [...(agLast?.items || []), ...(agLast?.undated || [])].find(i => i.k === kind && String(i.id) === id) || {};
  sheet(`<h2>📅 ميعاد «${esc(x.title || AG_K[kind]?.[1] || "")}»</h2>
    <form id="agF"><label>اليوم<input type="date" id="agD" required value="${esc(x.on || agLast?.today || "")}"></label>
      <label>الساعة (اختياري)<input type="time" id="agT" value="${esc(x.tm || "")}"></label>
      <div class="actions"><button class="btn lime" id="agS">احفظ</button>${x.on ? `<button type="button" class="btn line" id="agX">شيل الميعاد</button>` : ""}
        <button type="button" class="btn line" id="agC">إلغاء</button></div></form>`);
  const save = async d => { try { await rpc("sys_agenda_set", { p_kind: kind, p_id: id, p_date: d, p_time: d ? $("agT").value || null : null });
    closeSheet(); toast(d ? "اتحدد الميعاد ✓" : "اتشال الميعاد"); reload(); } catch (e) { toast(typeof arErr === "function" ? arErr(e) : e.message); } };
  $("agF").onsubmit = e => { e.preventDefault(); save($("agD").value); };
  $("agC").onclick = closeSheet; if ($("agX")) $("agX").onclick = () => save(null);
}

// ---------------------------------------------------------------- the full page #agenda (the reminder notification opens it)
const routeBeforeAg = route;
route = function () {
  const [r] = (location.hash.slice(1) || "dash").split("/");
  if (r !== "agenda") return routeBeforeAg();
  if (typeof endStage === "function") endStage();
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === "dash" ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); $("fab").classList.add("hidden");
  return viewAgenda();
};
async function viewAgenda() {
  const v = $("view"); if (!v.querySelector("#agenda")) v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let ag, sc; try { [ag, sc] = await Promise.all([rpc("sys_my_agenda", { p_who: agWho || null }), schLoad()]); }
  catch (e) { v.innerHTML = `<div class="empty">${esc(typeof arErr === "function" ? arErr(e) : e.message)}</div>`; return; }
  if (!here("agenda")) return;
  const filt = ag.is_admin && ag.people ? `<div class="dfilter"><label>جدول مين؟</label><select id="agWho"><option value="">الكل</option>
      ${ag.people.map(x => `<option value="${esc(x.email)}" ${x.email === agWho ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>` : "";
  v.innerHTML = `<div class="hello"><h2>🗓️ جدولي</h2><p>يوم / أسبوع / شهر، وتحت «المطلوب مننا»</p></div>` + filt + scheduleBlock(sc) + agendaBlock(ag, { full: true, nofilter: true });
  wireSchedule(v); wireAgenda(v, viewAgenda); schScrollToday();
}
const moreBeforeAg = moreItems;
moreItems = function () { const it = moreBeforeAg(); it.unshift(["🗓️", "جدولي", "agenda", "يوم / أسبوع / شهر + المطلوب مننا"]); return it; };
