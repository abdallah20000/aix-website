// نظام AIX — «جدولي» كسكاجول: يوم / أسبوع / شهر. الأيام أعمدة والمواعيد جواها بالساعة، لون لكل نوع واسم المسؤول.
// النهارده متميّز، تقليب لقدام وورا، والدوسة على موعد بتفتحه. على الموبايل الأسبوع بيتسحب بالعرض.
// «حوّل لـ»: بند واحد من الموعد نفسه، أو «اختار كذا بند» من الكالندر أو من «المطلوب مننا» وبعدين «حوّل N لـ…».
// Data: sys_my_agenda(p_who, p_from, p_to) + sys_agenda_assign(p_items, p_to) (migration 128). Uses agenda.js (AG_K, agTime …).
"use strict";

const SCH_DAYS = ["الحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
const SCH_VIEWS = [["day", "يوم"], ["week", "أسبوع"], ["month", "شهر"]];
const SCH_H = 46;   // px per hour
let schView = "week", schAnchor = null, schData = null, schSelMode = false;
const schSel = new Map();   // "k|id" -> item (shared by the calendar and the list)

// ---------------------------------------------------------------- dates as YYYY-MM-DD (Cairo days, no time zone drift)
const sd = s => new Date(s + "T00:00:00Z");
const sAdd = (s, n) => { const d = sd(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sDow = s => sd(s).getUTCDay();                       // 0 = Sunday … 6 = Saturday
const sWeekStart = s => sAdd(s, -((sDow(s) + 1) % 7));      // the Egyptian week starts on Saturday
const sToday = () => dayKey(Date.now());
const sMonthName = s => new Intl.DateTimeFormat("ar-EG", { month: "long", year: "numeric", timeZone: "UTC" }).format(sd(s));
const sDayNum = s => new Intl.DateTimeFormat("ar-EG", { day: "numeric", timeZone: "UTC" }).format(sd(s));
const sShort = s => new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "short", timeZone: "UTC" }).format(sd(s));

function schRange() {
  const a = schAnchor || sToday();
  if (schView === "day") return [a, a];
  if (schView === "week") { const f = sWeekStart(a); return [f, sAdd(f, 6)]; }
  const first = a.slice(0, 8) + "01", f = sWeekStart(first);
  const nextFirst = sAdd(first, 32).slice(0, 8) + "01", last = sAdd(nextFirst, -1);
  return [f, sAdd(sWeekStart(last), 6)];
}
const schWho = () => here("agenda") ? (typeof agWho !== "undefined" ? agWho : "") : (typeof dashWho !== "undefined" ? dashWho : "");
const schLoad = () => { const [f, t] = schRange(); return rpc("sys_my_agenda", { p_who: schWho() || null, p_from: f, p_to: t }); };
const schKey = x => x.k + "|" + x.id;
const schFirst = n => String(n || "").split(" ")[0];
const schLabel = () => { const [f, t] = schRange();
  return schView === "day" ? (f === sToday() ? "النهارده — " : "") + SCH_DAYS[sDow(f)] + " " + sShort(f)
    : schView === "week" ? sShort(f) + " ← " + sShort(t) : sMonthName(schAnchor || sToday()); };

// ---------------------------------------------------------------- the block
function scheduleBlock(d) {
  if (!d) return "";
  schData = d;
  const [f, t] = schRange(), today = sToday(), items = d.items || [];
  const byDay = {}; items.forEach(x => (byDay[x.on] = byDay[x.on] || []).push(x));
  let body;
  if (schView === "month") {
    let cells = "";
    for (let s = f; s <= t; s = sAdd(s, 1)) {
      const list = byDay[s] || [], other = s.slice(0, 7) !== (schAnchor || today).slice(0, 7);
      cells += `<button type="button" class="mcell ${s === today ? "today" : ""} ${other ? "other" : ""}" data-schday="${s}">
        <b>${sDayNum(s)}</b>${list.slice(0, 3).map(x => `<span class="mchip k-${esc(x.k)} ${x.done ? "done" : ""} ${x.late ? "late" : ""}" title="${esc((x.tm ? x.tm + " " : "") + x.title)}">${(AG_K[x.k] || ["•"])[0]}${esc(x.title)}</span>`).join("")}
        ${list.length > 3 ? `<small>+${list.length - 3}</small>` : ""}</button>`;
    }
    body = `<div class="mgrid">${SCH_DAYS.slice(6).concat(SCH_DAYS.slice(0, 6)).map(n => `<div class="mhead">${n}</div>`).join("")}${cells}</div>`;
  } else {
    const days = []; for (let s = f; s <= t; s = sAdd(s, 1)) days.push(s);
    const timed = items.filter(x => x.tm), hrs = timed.map(x => +x.tm.slice(0, 2));
    const h0 = Math.min(8, ...hrs), h1 = Math.max(21, ...hrs.map(h => h + 1));
    const hours = []; for (let h = h0; h < h1; h++) hours.push(h);
    const col = s => {
      const list = (byDay[s] || []).filter(x => x.tm).sort((a, b) => a.tm.localeCompare(b.tm));
      // overlapping events (within an hour of each other) share the width
      const lanes = [], placed = list.map(x => { const st = +x.tm.slice(0, 2) * 60 + +x.tm.slice(3, 5);
        let l = lanes.findIndex(e => e <= st); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = st + 60; return { x, st, l }; });
      const n = Math.max(1, lanes.length);
      return placed.map(({ x, st, l }) => `<button type="button" class="ev k-${esc(x.k)} ${x.done ? "done" : ""} ${x.late ? "late" : ""} ${schSel.has(schKey(x)) ? "sel" : ""}"
          data-schev="${esc(schKey(x))}" style="top:${(st / 60 - h0) * SCH_H + 1}px;height:${SCH_H - 3}px;right:${l * 100 / n}%;width:calc(${100 / n}% - 3px)">
          <b>${esc(x.tm)} ${(AG_K[x.k] || ["•"])[0]} ${esc(x.title)}</b><small>${esc(String(x.who || "").split(" · ")[0])}${x.owner_name ? " · 👤 " + esc(schFirst(x.owner_name)) : ""}</small></button>`).join("");
    };
    const allDay = s => (byDay[s] || []).filter(x => !x.tm).map(x => `<button type="button" class="ev ad k-${esc(x.k)} ${x.done ? "done" : ""} ${x.late ? "late" : ""} ${schSel.has(schKey(x)) ? "sel" : ""}"
        data-schev="${esc(schKey(x))}"><b>${(AG_K[x.k] || ["•"])[0]} ${esc(x.title)}</b><small>${esc(String(x.who || "").split(" · ")[0])}${x.owner_name ? " · 👤 " + esc(schFirst(x.owner_name)) : ""}</small></button>`).join("");
    const nowLine = s => { if (s !== today) return ""; const n = new Date(), m = +fmt(n, { hour: "numeric", hourCycle: "h23" }) * 60 + n.getMinutes();
      return m / 60 >= h0 && m / 60 <= h1 ? `<i class="now" style="top:${(m / 60 - h0) * SCH_H}px"></i>` : ""; };
    body = `<div class="wscroll"><div class="wgrid ${schView}" style="--cols:${days.length}">
      <div class="whd corner"></div>${days.map(s => `<button type="button" class="whd ${s === today ? "today" : ""}" data-schday="${s}">${SCH_DAYS[sDow(s)]}<b>${sDayNum(s)}</b></button>`).join("")}
      <div class="wad-l">طول اليوم</div>${days.map(s => `<div class="wad ${s === today ? "today" : ""}">${allDay(s)}</div>`).join("")}
      <div class="wtimes">${hours.map(h => `<div style="height:${SCH_H}px">${h % 12 || 12}${h < 12 ? "ص" : "م"}</div>`).join("")}</div>
      ${days.map(s => `<div class="wcol ${s === today ? "today" : ""}" style="height:${hours.length * SCH_H}px">${hours.map(() => `<div class="hl" style="height:${SCH_H}px"></div>`).join("")}${col(s)}${nowLine(s)}</div>`).join("")}
    </div></div>`;
  }
  const kinds = [...new Set(items.map(x => x.k))];
  return `<section class="dsec sched" id="sched">
    <h3>🗓️ جدولي${d.who_name ? ` — ${esc(d.who_name)}` : d.is_admin && d.who == null ? " — الكل" : ""}
      ${d.can_assign ? `<button type="button" class="link" id="schSelBtn">${schSelMode ? "خلّصت اختيار" : "☑ اختار كذا بند"}</button>` : ""}</h3>
    <div class="schbar"><div class="chips">${SCH_VIEWS.map(([k, l]) => `<button type="button" class="chip" data-schview="${k}" aria-pressed="${k === schView}">${l}</button>`).join("")}</div>
      <div class="schnav"><button type="button" class="st" data-schgo="-1" aria-label="اللي فات">→</button><button type="button" class="st" data-schgo="0">النهارده</button>
        <button type="button" class="st" data-schgo="1" aria-label="اللي جاي">←</button></div></div>
    <p class="schlbl">${esc(schLabel())} · ${items.length ? items.length + " موعد" : "مفيش مواعيد"}</p>
    ${schSelMode ? `<p class="hint">دوس على المواعيد اللي عايز تحوّلها، وبعدين «حوّل لـ» تحت.</p>` : ""}
    ${body}
    ${kinds.length ? `<div class="schleg">${kinds.map(k => `<span class="k-${esc(k)}">${(AG_K[k] || ["•", k]).join(" ")}</span>`).join("")}</div>` : ""}
  </section>`;
}

async function schRedraw() {
  const box = $("sched"); if (!box) return;
  box.classList.add("loading");
  let d; try { d = await schLoad(); } catch (e) { box.classList.remove("loading"); return toast(typeof arErr === "function" ? arErr(e) : e.message); }
  const cur = $("sched"); if (!cur) return;
  cur.outerHTML = scheduleBlock(d); wireSchedule(cur.parentNode || document);
  schScrollToday();
}
function schScrollToday() {
  const w = document.querySelector("#sched .wscroll"), t = w?.querySelector(".whd.today");
  if (w && t && schView === "week") w.scrollLeft = t.offsetLeft - w.clientWidth + t.offsetWidth + 52;   // RTL: bring today's column into view
  const g = document.querySelector("#sched .wcol"); if (g) { const y = ((+fmt(new Date(), { hour: "numeric", hourCycle: "h23" })) - 8) * SCH_H;
    if (w) w.scrollTop = Math.max(0, y - SCH_H); }
}

function wireSchedule(root) {
  const s = (root.querySelector ? root : document).querySelector("#sched") || $("sched"); if (!s) return;
  s.querySelectorAll("[data-schview]").forEach(b => b.onclick = () => { schView = b.dataset.schview; schRedraw(); });
  s.querySelectorAll("[data-schgo]").forEach(b => b.onclick = () => {
    const n = +b.dataset.schgo, a = schAnchor || sToday();
    schAnchor = n === 0 ? sToday() : schView === "day" ? sAdd(a, n) : schView === "week" ? sAdd(a, 7 * n)
      : sAdd(a.slice(0, 8) + "15", 30 * n).slice(0, 8) + "01";
    schRedraw(); });
  s.querySelectorAll("[data-schday]").forEach(b => b.onclick = () => { if (schSelMode) return; schAnchor = b.dataset.schday; schView = "day"; schRedraw(); });
  s.querySelectorAll("[data-schev]").forEach(b => b.onclick = () => {
    const x = (schData?.items || []).find(i => schKey(i) === b.dataset.schev); if (!x) return;
    if (schSelMode) { if (!x.asg) return toast("البند ده مش من صلاحيتك تحوّله"); schToggle(x); b.classList.toggle("sel", schSel.has(schKey(x))); return; }
    schOpen(x); });
  const sb = s.querySelector("#schSelBtn"); if (sb) sb.onclick = () => { schSelMode = !schSelMode; if (!schSelMode) schSel.clear(); schBar(); schRedrawLocal(); };
  // a horizontal swipe on the day view moves a day
  const w = s.querySelector(".wscroll");
  if (w && schView === "day") { let x0 = null; w.ontouchstart = e => { x0 = e.touches[0].clientX; };
    w.ontouchend = e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 70) { schAnchor = sAdd(schAnchor || sToday(), dx > 0 ? 1 : -1); schRedraw(); } }; }
}
function schRedrawLocal() {
  const cur = $("sched"); if (cur && schData) { cur.outerHTML = scheduleBlock(schData); wireSchedule(document); schScrollToday(); }
  const a = $("agenda"); if (a && typeof agLast !== "undefined" && agLast) { const p = a.parentNode; a.outerHTML = agendaBlock(agLast, { full: here("agenda") }); wireAgenda(p, schReloadAll); }
}

// ---------------------------------------------------------------- one item: details + quick buttons
function schOpen(x) {
  const [ic, kl] = AG_K[x.k] || ["•", x.k];
  sheet(`<h2>${ic} ${esc(x.title)}</h2>
    <p class="hint" style="margin-top:0">${esc(kl)} · ${x.on ? esc(SCH_DAYS[sDow(x.on)] + " " + sShort(x.on)) + " · " + esc(agTime(x)) : "من غير ميعاد"}
      ${x.late ? ` · <b class="late">متأخر</b>` : ""}${x.done ? " · خلص ✓" : ""}</p>
    ${x.who ? `<p>${esc(x.who)}</p>` : ""}${x.owner_name ? `<p>👤 المسؤول: <b>${esc(x.owner_name)}</b></p>` : ""}
    ${x.amount ? `<p>المبلغ: ${money(x.amount)} ج</p>` : ""}
    <div class="actions">
      <button class="btn lime" id="soOpen">افتح ←</button>
      ${x.phone ? `<a class="btn" href="tel:${esc(String(x.phone).replace(/[^\d+]/g, ""))}">📞 اتصل</a>` : ""}
      ${x.act === "task_done" && !x.done ? `<button class="btn" id="soDone">✓ خلصت</button>` : ""}
      ${x.asg && schData?.can_assign ? `<button class="btn" id="soAsg">↪ حوّل لـ</button>` : ""}
      <button class="btn line" id="soX">قفل</button></div>`);
  $("soOpen").onclick = () => { closeSheet(); location.hash = x.open; };
  $("soX").onclick = closeSheet;
  if ($("soDone")) $("soDone").onclick = async () => { try { const s = await rpc("sys_task_set_status", { p_id: x.id, p_status: "done", p_reason: null });
    closeSheet(); toast(s === "review" ? "اتبعتت للي ادّاها عشان يوافق" : "خلصت ✓"); schReloadAll(); } catch (e) { toast(typeof arErr === "function" ? arErr(e) : e.message); } };
  if ($("soAsg")) $("soAsg").onclick = () => schPick([x]);
}

// ---------------------------------------------------------------- «حوّل لـ»: pick a person, then the server moves the real owner
function schToggle(x) { const k = schKey(x); schSel.has(k) ? schSel.delete(k) : schSel.set(k, x); schBar(); }
function schBar() {
  let b = $("asgBar");
  if (!schSelMode && !schSel.size) { b?.remove(); return; }
  if (!b) { b = document.createElement("div"); b.id = "asgBar"; b.className = "asgbar"; document.body.appendChild(b); }
  b.innerHTML = `<b>${schSel.size} بند</b><button class="btn lime sm" id="asgGo" ${schSel.size ? "" : "disabled"}>↪ حوّل لـ…</button><button class="btn line sm" id="asgX">إلغاء</button>`;
  $("asgGo").onclick = () => schPick([...schSel.values()]);
  $("asgX").onclick = () => { schSelMode = false; schSel.clear(); schBar(); schRedrawLocal(); };
}
function schPick(items) {
  const people = schData?.people || (typeof agLast !== "undefined" && agLast?.people) || [];
  if (!people.length) return toast("مفيش ناس في القايمة");
  sheet(`<h2>↪ حوّل ${items.length > 1 ? items.length + " بند" : "«" + esc(items[0].title) + "»"} لـ…</h2>
    <p class="hint" style="margin-top:0">المسؤول هيتغيّر فعلًا (المهمة / العميل / التركيب)، وهيوصله إشعار.</p>
    <div class="pickp">${people.map(p => `<button type="button" class="btn line" data-to="${esc(p.email)}">${esc(p.name)}</button>`).join("")}</div>
    <div class="actions"><button class="btn line" id="pkX">إلغاء</button></div>`);
  $("pkX").onclick = closeSheet;
  document.querySelectorAll(".pickp [data-to]").forEach(b => b.onclick = async () => {
    document.querySelectorAll(".pickp button").forEach(x => x.disabled = true);
    try {
      const r = await rpc("sys_agenda_assign", { p_items: items.map(x => ({ k: x.k, id: String(x.id) })), p_to: b.dataset.to });
      closeSheet();
      const name = b.textContent.trim(), sk = r.skipped || [];
      toast(`اتحوّل ${r.done} لـ ${name}${sk.length ? ` — ${sk.length} ما اتحوّلش (${sk[0].why})` : ""} ✓`);
      schSelMode = false; schSel.clear(); schBar(); schReloadAll();
    } catch (e) { toast(typeof arErr === "function" ? arErr(e) : e.message); document.querySelectorAll(".pickp button").forEach(x => x.disabled = false); }
  });
}
// after a change: the calendar and the list both reload (home or #agenda)
function schReloadAll() { if (here("agenda")) return viewAgenda(); if (here("dash")) return viewDash(); }
