// نظام AIX — الرئيسية: «مهمة لشخص»، «مستنية موافقتك»، «المهام اللي بعتها»، «كل مهام الفريق» (أدمن)، «نشاط الفريق» (أدمن)،
// صفحة نشاط موظف، و«اتشافت ✓✓» في المهمة. Loaded last (defer) and wraps the dashboard of whatever file drew it before.
// Data: sys_tasks_overview / sys_team_activity / sys_person_activity / sys_task_get (migration 121).
"use strict";

const TK_ST = { new: "جديدة", doing: "شغال", blocked: "واقفة", review: "مستنية موافقة", done: "خلصت ✅", cancelled: "اتراجعت" };
const ACT_KIND = { followup: ["📞", "متابعة"], lead: ["👤", "عميل جديد"], quote: ["🧾", "عرض"], task_done: ["✅", "مهمة"], move: ["📦", "مخزن"],
  task: ["☑", "مهام"], sales: ["💰", "مبيعات"], purchase: ["🛒", "مشتريات"], inst: ["🔧", "تركيب"], supplier: ["🛒", "مشتريات"] };
const hm = d => fmt(d, { hour: "numeric", minute: "2-digit" });
const whenShort = d => dayKey(d) === dayKey(Date.now()) ? "النهارده " + hm(d)
  : dayKey(d) === dayKey(Date.now() - 864e5) ? "امبارح " + hm(d) : fmt(d, { day: "numeric", month: "short" }) + " " + hm(d);
const seenTag = t => t.seen_at ? `<span class="seen" title="شافها ${esc(whenShort(t.seen_at))}">✓✓ ${esc(whenShort(t.seen_at))}</span>`
  : ["new", "doing", "blocked"].includes(t.status) ? `<span class="unseen">✓ لسه ما اتشافتش</span>` : "";
let actRange = "today";

// ---------------------------------------------------------------- the dashboard: tasks + team activity on top
const viewDashBeforeTeam = viewDash;
// loads never overlap: a second call while one is drawing waits and draws once more at the end
// (two overlapping loads let the older one wipe the cards the newer one had added)
let dashRun = null, dashAgain = false;
viewDash = function () {
  if (dashRun) { dashAgain = true; return dashRun; }
  dashRun = (async () => { try { do { dashAgain = false; await drawDash(); } while (dashAgain); } finally { dashRun = null; } })();
  return dashRun;
};
// ---------------------------------------------------------------- speed: the last home screen stays on screen (from the
// previous visit, or from this phone's cache at start-up) while the fresh one is built hidden, then they swap
let stageOld = null;
function startStage() {
  const shown = $("view"); if (!here("dash") || !shown || !shown.children.length || stageOld) return;   // only the home screen is kept like this
  shown.id = "viewOld"; shown.classList.add("stale"); shown.querySelectorAll("[id]").forEach(e => e.removeAttribute("id"));
  const fresh = document.createElement("main"); fresh.id = "view"; fresh.hidden = true; shown.after(fresh); stageOld = shown;
}
function endStage() { if (!stageOld) return; stageOld.remove(); stageOld = null; const v = $("view"); if (v) v.hidden = false; }
const homeKey = k => "aix." + k + "." + (me?.email || "");
function saveHome() {
  try { if (!here("dash") || stageOld || (typeof dashWho !== "undefined" && dashWho)) return;
    const v = $("view"); if (!v || v.hidden || !v.querySelector(".hello") || v.innerText.includes("بيحمّل…")) return;
    const html = v.innerHTML; if (html.length < 400000) localStorage.setItem(homeKey("home"), JSON.stringify({ at: Date.now(), name: me.name, html })); } catch { /* storage full / private mode */ }
}
async function drawDash() {
  if (!here("dash")) return;   // a queued reload after the user already moved to another screen
  startStage();
  try { if (localStorage.getItem(homeKey("fin"))) window.pendingBal = rpc("sys_balances_get").catch(() => null); } catch { /* no storage */ }
  const pTasks = rpc("sys_tasks_overview").catch(() => null);
  const pSched = typeof scheduleBlock === "function" ? schLoad().catch(() => null) : Promise.resolve(null);
  const pAgenda = typeof agendaBlock === "function" ? rpc("sys_my_agenda", { p_who: (typeof dashWho !== "undefined" && dashWho) || null }).catch(() => null) : Promise.resolve(null);
  const pAct = me?.is_admin ? rpc("sys_team_activity", { p_range: actRange }).catch(() => null) : Promise.resolve(null);
  const sco = coOf("inventory");
  const pStock = sco ? rpc("sys_stock_overview", { p_company: sco }).then(s => [s, sco]).catch(() => null) : Promise.resolve(null);
  try { await viewDashBeforeTeam(); } finally { if (!here("dash")) endStage(); }
  const [o, a, st, ag, sc] = await Promise.all([pTasks, pAct, pStock, pAgenda, pSched]);
  if (!here("dash") || !$("view").querySelector(".hello")) { endStage(); return; }
  $("teamTop")?.remove();
  const box = document.createElement("div"); box.id = "teamTop";
  box.innerHTML = tasksBlock(o, sc) + (ag && typeof agendaBlock === "function" ? agendaBlock(ag) : "") + (a ? activityBlock(a) : "") + (st ? stockBlock(st[0]) : "");
  // after the greeting (and after the person filter / notice of the newer dashboard, when there is one)
  const anchor = [...$("view").children].filter(el => el.matches(".hello, .dfilter, .warn")).pop();
  anchor.after(box);
  wireTeamTop(o); if (ag) wireAgenda(box, () => viewDash()); if (sc) wireSchedule(box);
  endStage(); if (sc && typeof schScrollToday === "function") schScrollToday(); setTimeout(saveHome, 1500);
  if (st) {
    wireStock(st[1]);
    // the new card replaces the small stock summary of the dashboard underneath (no double «المخزن»)
    [...$("view").children].filter(el => el.id !== "teamTop" && (el.matches('.dcard[data-go="stock"], .dline[data-k="stock"]')
      || (el.matches(".dsec") && el.querySelector('[data-k="stock"]')))).forEach(el => el.remove());
  }
}

function taskRow(t, team) {
  return `<div class="trow ${t.overdue ? "late" : ""}" data-task="${esc(t.id)}"><span class="tt">${esc(t.title)}
      <small>${team ? `${esc(t.assigned_by_name)} ← ` : ""}${esc(t.assignee_name)}${t.due_at ? " · " + esc(whenShort(t.due_at)) : ""}${t.overdue ? ` · <b class="late">متأخرة</b>` : ""}
        ${t.status === "blocked" && t.blocked_reason ? ` · واقفة: ${esc(t.blocked_reason)}` : ""}</small>${seenTag(t)}</span>
    <span class="pill ${esc(t.status)}">${TK_ST[t.status] || esc(t.status)}</span></div>`;
}
const listWithMore = (rows, team, id) => rows.length ? `<div class="tlist" id="${id}">${rows.slice(0, 6).map(t => taskRow(t, team)).join("")}
  ${rows.length > 6 ? `<div class="more-rows hidden">${rows.slice(6).map(t => taskRow(t, team)).join("")}</div><button type="button" class="link" data-more="${id}">كل القايمة (${rows.length}) ↓</button>` : ""}</div>` : "";
const cnt = (n, l, c, k) => `<button type="button" class="tc ${Number(n) ? c || "" : ""}" ${k ? `data-tf="${k}"` : ""}><b>${n}</b><small>${l}</small></button>`;

function tasksBlock(o, sc) {
  const canGive = taskCompanies().length > 0;
  let h = typeof openCapture === "function" ? `<div class="capbar"><button type="button" class="cap" data-cap="voice"><span>🎤</span><b>سجّل بالصوت</b></button>
    <button type="button" class="cap" data-cap="photo"><span>📷</span><b>صورة</b></button></div>` : "";
  if (sc && typeof scheduleBlock === "function") h += scheduleBlock(sc);   // the «جدولي» calendar comes first, right under the two buttons
  h += canGive ? `<button class="btn lime give" id="giveTask">＋ مهمة لشخص</button>` : "";
  if (!o) return h;
  if (o.to_approve.length) h += `<section class="dsec appr"><h3>⏳ مستنية موافقتك <span class="badge">${o.to_approve.length}</span></h3>
    ${o.to_approve.map(t => `<div class="arow"><div class="tt" data-task="${esc(t.id)}">${esc(t.title)}<small>${esc(t.assignee_name)} خلّصها ${t.done_at ? esc(whenShort(t.done_at)) : ""}${o.is_admin ? " · بعتها " + esc(t.assigned_by_name) : ""}</small></div>
      <div class="ab"><button class="btn lime sm" data-ok="${esc(t.id)}">موافق ✓</button><button class="btn line sm" data-no="${esc(t.id)}">ارفض</button></div></div>`).join("")}</section>`;
  const s = o.sent;
  if (s && Number(s.total)) h += `<section class="dsec"><h3>📤 المهام اللي بعتها</h3>
    <div class="tcs">${cnt(s.total, "بعتت")}${cnt(s.seen, "اتشافت ✓✓", "blue")}${cnt(s.doing, "شغال", "blue")}${cnt(s.done, "خلصت ✅", "green")}
      ${cnt(Number(s.late) + Number(s.blocked), "متأخرة / واقفة", "red")}</div>
    ${Number(s.unseen) ? `<p class="hint" style="margin:6px 0 0">${s.unseen} لسه ما اتشافتش</p>` : ""}${listWithMore(s.rows, false, "sentList")}</section>`;
  const t = o.team;
  if (t && Number(t.total)) h += `<section class="dsec"><h3>👥 كل مهام الفريق</h3>
    <div class="tcs">${cnt(t.open, "مفتوحة")}${cnt(t.unseen, "ما اتشافتش", "amber")}${cnt(t.late, "متأخرة", "red")}${cnt(t.blocked, "واقفة", "amber")}${cnt(t.done, "خلصت ✅", "green")}</div>
    ${listWithMore(t.rows, true, "teamList")}<p class="hint dfoot">المفتوحة + اللي اتقفلت آخر 7 أيام. <a href="#board">لوحة المدير ←</a></p></section>`;
  return h;
}

function activityBlock(a) {
  const R = [["today", "النهارده"], ["week", "الأسبوع"], ["month", "الشهر"]];
  const active = a.people.filter(p => Number(p.total)), idle = a.people.filter(p => !Number(p.total));
  const card = p => { const c = p.counts;
    return `<button class="pcard2" data-act="${esc(p.email)}"><div class="ph"><b>${esc(p.name)}</b><small>${p.last_at ? "آخر حاجة " + esc(whenShort(p.last_at)) : "مفيش نشاط"}</small></div>
      <div class="pc">${[["followup", "متابعة"], ["lead", "عميل جديد"], ["quote", "عرض"], ["task_done", "مهمة اتقفلت"], ["move", "حركة مخزن"]]
        .map(([k, l]) => `<span class="${Number(c[k]) ? "on" : ""}"><b>${c[k]}</b>${l}</span>`).join("")}</div>
      ${p.last.length ? `<ul class="last">${p.last.map(x => `<li><time>${esc(whenShort(x.at))}</time>${esc(x.summary)}</li>`).join("")}</ul>` : ""}</button>`; };
  return `<section class="dsec act"><h3>🧭 نشاط الفريق</h3>
    <div class="chips">${R.map(([k, l]) => `<button class="chip" data-ar="${k}" aria-pressed="${a.range === k}">${l}</button>`).join("")}</div>
    ${active.map(card).join("") || `<p class="hint">محدش عمل حاجة ${a.range === "today" ? "النهارده" : a.range === "week" ? "الأسبوع ده" : "الشهر ده"} لسه.</p>`}
    ${idle.length ? `<details class="idle"><summary>من غير نشاط ${a.range === "today" ? "النهارده" : "في الفترة دي"} (${idle.length})</summary>${idle.map(card).join("")}</details>` : ""}</section>`;
}

function wireTeamTop(o) {
  const top = $("teamTop"); if (!top) return;
  if ($("giveTask")) $("giveTask").onclick = () => openTaskForm(undefined, true);
  top.querySelectorAll("[data-cap]").forEach(b => b.onclick = () => openCapture(b.dataset.cap));
  top.querySelectorAll("[data-task]").forEach(r => r.onclick = () => { location.hash = "#task/" + r.dataset.task; });
  top.querySelectorAll("[data-more]").forEach(b => b.onclick = () => { $(b.dataset.more).querySelector(".more-rows").classList.remove("hidden"); b.remove(); });
  top.querySelectorAll("[data-ok]").forEach(b => b.onclick = async () => { b.disabled = true;
    try { await api.approve(b.dataset.ok, true); toast("اتوافق ✓ — المهمة اتقفلت"); viewDash(); } catch (e) { toast(arErr(e)); b.disabled = false; } });
  top.querySelectorAll("[data-no]").forEach(b => b.onclick = async () => {
    const n = await ask("رافض ليه؟", "اكتب المطلوب يتعمل"); if (!n) return;
    try { await api.approve(b.dataset.no, false, n); toast("رجعت «شغال» للي عليه"); viewDash(); } catch (e) { toast(arErr(e)); } });
  top.querySelectorAll("[data-ar]").forEach(b => b.onclick = () => { actRange = b.dataset.ar; viewDash(); });
  top.querySelectorAll("[data-act]").forEach(b => b.onclick = () => { location.hash = "#activity/" + encodeURIComponent(b.dataset.act); });
}

// ---------------------------------------------------------------- كارت المخزن (inventory = view)
const MV_LBL = { in: ["وارد", "+"], out: ["صادر", "−"], adjust: ["تسوية", "±"], transfer_out: ["تحويل", "⇄"], transfer_in: ["تحويل", "⇄"] };
const mvRef = r => { const [k, x] = String(r || "").split(":"); return k === "purchase" ? "شراء " + x : k === "sale" ? "بيعة " + x : k === "install" ? "تركيب" : k === "count" ? "جرد" : ""; };
const openItem = id => { location.hash = typeof viewItem === "function" ? "#item/" + id : "#stock"; };
function stockBlock(s) {
  const max = Math.max(1, ...s.by_category.map(c => Number(c.qty)));
  return `<section class="dsec stockc" id="stockCard"><h3>📦 المخزن <small>افتح المخزن كله ←</small></h3>
    <div class="tcs">${cnt(s.items, "صنف")}${cnt(money(s.qty), "قطعة")}${cnt(s.zero, "رصيده صفر", "amber")}${cnt(s.low, "تحت الحد الأدنى", "red")}</div>
    <div class="sq"><input type="search" id="stQ" placeholder="🔍 اكتب اسم صنف وشوف رصيده" autocomplete="off"><div id="stQr"></div></div>
    <div class="cats">${s.by_category.map(c => `<div class="cat"><span>${esc(c.category)}<small>${c.items} صنف</small></span>
      <i><b style="width:${Math.max(2, Math.round(Number(c.qty) / max * 100))}%"></b></i><em>${money(c.qty)}</em></div>`).join("")}</div>
    ${s.top.length ? `<div class="sub">أكتر 10 رصيد</div><div class="tops">${s.top.map(t => `<button type="button" data-it="${esc(t.id)}"><span dir="auto">${esc(t.name)}</span><b>${money(t.qty)}</b></button>`).join("")}</div>` : ""}
    <div class="sub">آخر الحركات</div>${s.moves.length ? `<div class="mvs">${s.moves.map(m => { const [l, sg] = MV_LBL[m.kind] || [m.kind, ""];
      return `<button type="button" data-it="${esc(m.item_id)}"><span><b class="${m.kind === "in" ? "in" : m.kind === "out" ? "out" : ""}">${sg}${money(Math.abs(m.qty))}</b> ${esc(l)} «${esc(m.item)}»
        <small>${esc(whenShort(m.at))} · ${esc(m.by_name || "")}${mvRef(m.ref) ? " · " + esc(mvRef(m.ref)) : ""}${m.note ? " · " + esc(m.note) : ""}</small></span></button>`; }).join("")}</div>`
      : `<p class="hint" style="margin:4px 0 0">مفيش حركات لسه غير الرصيد الافتتاحي</p>`}</section>`;
}
function wireStock(co) {
  const card = $("stockCard"); if (!card) return;
  let items = null, asked = null;   // the full list is only fetched when someone searches
  const need = () => asked || (asked = rpc("sys_items_list", { p_company: co, p_warehouse: null }).then(r => { items = r; return r; }).catch(() => { asked = null; return []; }));
  $("stQ").addEventListener("focus", need);
  card.addEventListener("click", e => { if (e.target.closest("input, #stQr, [data-it]")) return; stockQ = ""; location.hash = "#stock"; });
  card.querySelectorAll("[data-it]").forEach(b => b.onclick = () => openItem(b.dataset.it));
  $("stQ").oninput = async () => { const q = $("stQ").value.trim().toLowerCase();
    if (!q) { $("stQr").innerHTML = ""; return; }
    if (!items) { $("stQr").innerHTML = `<p class="hint">بيحمّل…</p>`; await need(); if (q !== $("stQ").value.trim().toLowerCase()) return; }
    const hits = items.filter(i => [i.name, i.code, i.category].some(x => String(x || "").toLowerCase().includes(q))).slice(0, 8);
    $("stQr").innerHTML = hits.map(i => `<button type="button" data-it="${esc(i.id)}"><span dir="auto">${esc(i.name)}<small>${esc(i.category || "")}</small></span>
      <b class="${Number(i.total_qty) ? "" : "zero"}">${money(i.total_qty)} ${esc(i.unit || "")}</b></button>`).join("") || `<p class="hint">مفيش صنف بالاسم ده</p>`;
    $("stQr").querySelectorAll("[data-it]").forEach(b => b.onclick = () => openItem(b.dataset.it)); };
}

// ---------------------------------------------------------------- one person's full activity
const routeBeforeTeam = route;
route = function () {
  const [r, arg] = (location.hash.slice(1) || "dash").split("/");
  if (r !== "dash") endStage();
  if (r !== "activity") return routeBeforeTeam();
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === "dash" ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); $("fab").classList.add("hidden");
  if (!me.is_admin) { $("view").innerHTML = `<div class="empty">الشاشة دي للأدمن بس</div>`; return; }
  return viewActivity(decodeURIComponent(arg || ""));
};
async function viewActivity(email) {
  const v = $("view"), head = `<div class="tabs2"><a href="#dash">← الرئيسية</a></div>`;
  v.innerHTML = head + `<div class="empty">بيحمّل…</div>`;
  let a; try { a = await rpc("sys_person_activity", { p_email: email, p_range: actRange === "today" ? "week" : actRange }); }
  catch (e) { if (here("activity")) v.innerHTML = head + `<div class="empty">${esc(arErr(e))}</div>`; return; }
  if (!here("activity")) return;
  const c = a.counts, days = {};
  a.items.forEach(x => (days[dayKey(x.at)] ||= []).push(x));
  v.innerHTML = head + `<div class="hello"><h2>${esc(a.name)}</h2><p class="ltr" style="text-align:right">${esc(a.email)}</p></div>
    <div class="chips">${[["week", "آخر 7 أيام"], ["month", "آخر 30 يوم"]].map(([k, l]) => `<button class="chip" data-pr="${k}" aria-pressed="${a.range === k}">${l}</button>`).join("")}</div>
    <div class="tcs" style="margin-bottom:12px">${cnt(c.followup, "متابعة")}${cnt(c.lead, "عميل جديد")}${cnt(c.quote, "عرض")}${cnt(c.task_done, "مهمة اتقفلت")}${cnt(c.move, "حركة مخزن")}</div>
    ${Object.keys(days).length ? Object.entries(days).map(([d, list]) => `<div class="sec"><span>${esc(fmt(d + "T12:00:00", { weekday: "long", day: "numeric", month: "short" }))}</span><span>${list.length}</span></div>
      <div class="card">${list.map(x => { const [i, l] = ACT_KIND[x.kind] || ["•", ""];
        return `<div class="qline" ${x.route ? `data-go="${esc(x.route)}"` : 'style="cursor:default"'}><span>${i} ${esc(x.summary)}<small>${esc(l)}</small></span><small>${esc(hm(x.at))}</small></div>`; }).join("")}</div>`).join("")
      : `<div class="empty">مفيش نشاط في الفترة دي</div>`}`;
  v.querySelectorAll("[data-pr]").forEach(b => b.onclick = () => { actRange = b.dataset.pr; viewActivity(email); });
  v.querySelectorAll("[data-go]").forEach(r => r.onclick = () => { location.hash = "#" + r.dataset.go; });
}

// ---------------------------------------------------------------- «اتشافت ✓✓» inside the task
let lastTask = null;
const keepTask = a => { if (!a || a._keeps) return a; const g = a.taskGet; a.taskGet = async id => (lastTask = await g(id)); a._keeps = true; return a; };
const realApiBeforeTeam = realApi;
realApi = function () { return keepTask(realApiBeforeTeam()); };
if (api) keepTask(api);
const viewTaskBeforeTeam = viewTask;
viewTask = async function (id) {
  await viewTaskBeforeTeam(id);
  const t = lastTask; if (!t || String(t.id) !== String(id) || !here("task")) return;
  const kv = $("view").querySelector(".kv"); if (!kv || t.assignee === t.assigned_by) return;
  kv.insertAdjacentHTML("beforeend", `<dt>اتشافت</dt><dd>${t.seen_at ? `<span class="seen">✓✓ شافها ${esc(t.assignee_name)} ${esc(whenShort(t.seen_at))}</span>`
    : `<span class="unseen">✓ ${esc(t.assignee_name)} لسه ما فتحهاش</span>`}</dd>`);
};

if (me && api) route();
