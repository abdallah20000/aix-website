// نظام AIX — المرحلة 2: التركيبات، المشتريات، البيعة والتحصيل، المخزن، المنتجات، وزرار «+» الكامل.
// Loaded after app.js and crm.js (defer) and reuses their globals ($, esc, toast, sheet, closeSheet, ask, fmt, ago, me, sb,
// route, compress, taskCompanies, openTaskForm — rpc, money, fmtDay, todayISO, opts, lbl, waLink, salesLevel, crmErr,
// openLeadForm, pickLeadForQuote, renderQuote, Q, products).
// Data: only through sys_* RPCs of migration 118. Installations / products are the SAME old CRM tables (nothing copied).
"use strict";

const I_ST = [["pending", "مستني"], ["in_progress", "شغالين فيها"], ["done", "خلصت ✓"], ["cancelled", "اتلغت"]];
const PAY = [["cash", "كاش"], ["transfer", "تحويل بنكي"], ["instapay", "إنستاباي"], ["wallet", "محفظة"], ["cheque", "شيك"], ["other", "أخرى"]];
const P_CATS = ["Switches & Sockets", "Curtains", "Sensors", "Screens & Hubs", "Locks", "Intercom", "Cameras", "Network", "Audio",
  "Remotes", "KNX", "Gate", "Electrical", "Voice Assistants", "Installation", "Other"];
const PHOTO_BUCKET = "install-photos", PRODUCT_BUCKET = "product-images";

const OPS_ERR = {
  "old stock function refused": "مخزن الـ CRM القديم رفض العملية — حسابك محتاج صلاحية «installs» في فريق الـ CRM القديم (كلّم عبدالله)",
  "not enough stock": "المخزن مفيهوش العدد ده", "installation not found": "التركيب مش موجود", "item not found in this company": "الصنف مش موجود في مخزن الشركة دي",
  "item not found": "الصنف مش موجود", "line not found": "البند مش موجود", "photo not found": "الصورة مش موجودة", "bad path": "مسار الصورة غلط",
  "price must be zero or more": "السعر لازم يكون صفر أو أكتر", "product not found": "المنتج مش موجود",
  "supplier exists": "المورد ده متسجّل قبل كده", "supplier required": "اكتب اسم المورد", "supplier not found": "المورد مش موجود",
  "purchase not found": "الشراء مش موجود", "purchase is cancelled": "الشراء ده ملغي", "already received": "اتستلم قبل كده",
  "choose a warehouse": "اختار المخزن", "warehouse not found in this company": "المخزن مش موجود في الشركة دي",
  "paid is more than total": "المدفوع مينفعش يبقى أكبر من الإجمالي أو أقل من صفر", "amount required": "اكتب المبلغ",
  "purchase has payments": "فيه فلوس اتدفعت على الشراء ده — مينفعش يتلغي", "shipping must be zero or more": "الشحن لازم يكون صفر أو أكتر",
  "quotation is not accepted": "العرض لازم يبقى «اتقبل» الأول", "sale not found": "البيعة مش موجودة", "sale is cancelled": "البيعة دي ملغية",
  "bad method": "طريقة دفع مش معروفة", "already returned": "ده رجع المخزن قبل كده", "account exists": "الحساب ده موجود قبل كده",
  "account not found": "الحساب مش موجود", "qty must be > 0": "العدد لازم يكون أكبر من صفر", "name required": "اكتب الاسم", "min_qty must be": "الحد الأدنى لازم يكون صفر أو أكتر",
};
const opsErr = e => {
  const m = (e && (e.message || e)) + "", left = m.match(/more than what is left: ([\d.]+)/);
  if (left) return `المبلغ أكبر من الباقي (${money(left[1])} ج)`;
  const short = m.match(/insufficient stock: have ([\d.]+), need ([\d.]+)/);
  if (short) return `المخزن فيه ${money(short[1])} بس — مطلوب ${money(short[2])}`;
  for (const k in OPS_ERR) if (m.includes(k)) return OPS_ERR[k];
  return crmErr(e);
};

// ---------------------------------------------------------------- permissions
const lvlIn = (c, m) => !me ? 0 : me.is_admin ? 9 : ({ view: 1, edit: 2, approve: 3 }[me.perms?.[c]?.[m]] || 0);
const modCos = (m, min = 1) => (me?.companies || []).filter(c => lvlIn(c.id, m) >= min);
const instLevel = () => lvlIn("aix", "installs");
const opsCompany = {}; // module -> the company picked on that screen
const coOf = (m, min = 1) => { const list = modCos(m, min);
  return list.some(c => c.id === opsCompany[m]) ? opsCompany[m] : (list.find(c => c.id === "aix") || list[0])?.id || null; };
const coChips = m => { const list = modCos(m); return list.length < 2 ? "" :
  `<div class="chips">${list.map(c => `<button class="chip" data-oco="${esc(c.id)}" aria-pressed="${c.id === coOf(m)}">${esc(c.name)}</button>`).join("")}</div>`; };
const wireCoChips = (m, redraw) => document.querySelectorAll("[data-oco]").forEach(b => b.onclick = () => { opsCompany[m] = b.dataset.oco; redraw(); });
const num = v => v === "" || v == null ? null : Number(v);
const busy = (v, head = "") => { v.innerHTML = head + `<div class="empty">بيحمّل…</div>`; };
const oops = (v, e, head = "") => { v.innerHTML = head + `<div class="empty">${esc(opsErr(e))}</div>`; };
const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const dataUrlBlob = async u => (await fetch(u)).blob();
// a screen that finished loading after the user moved on must not draw over the new screen
const here = (...rs) => rs.includes((location.hash.slice(1) || "dash").split("/")[0]);

// ---------------------------------------------------------------- router + «المزيد» + «+»
const OPS_ROUTES = ["dash", "more", "installs", "install", "purchases", "purchase", "pnew", "pedit", "suppliers", "sales", "sale", "stock", "products"];
function moreItems() {
  const items = [];
  if (instLevel()) items.push(["🔧", "التركيبات", "installs", "المواعيد، البنود، الصور"]);
  if (salesLevel()) items.push(["💰", "البيعات والتحصيل", "sales", "من عروض «اتقبل»"]);
  if (modCos("purchasing").length) items.push(["🛒", "المشتريات والموردين", "purchases", "الشراء، الدفع، الاستلام"]);
  if (modCos("inventory").length) items.push(["📦", "المخزن", "stock", "الأصناف والأرصدة"]);
  if (me?.is_admin) items.push(["🏷", "المنتجات والأسعار", "products", "الأدمن بس"]);
  if (me?.is_admin || Object.values(me?.perms || {}).some(p => p.tasks === "approve")) items.push(["▦", "لوحة المدير", "board", "مهام الفريق"]);
  items.push(["🔔", "الإشعارات", "notifications", ""]);
  if (me?.is_admin) items.push(["⚙", "الأدمن", "admin", "الناس والصلاحيات"]);
  return items;
}
const routeBeforeOps = route;
route = function () {
  const [r, arg] = (location.hash.slice(1) || "dash").split("/");   // the dashboard is the home screen
  if (!OPS_ROUTES.includes(r)) { routeBeforeOps();
    if (["board", "admin", "notifications"].includes(r)) document.querySelector('[data-r="more"]')?.setAttribute("aria-current", "page");
    return; }
  const cl = document.querySelector('[data-r="clients"]'); if (cl && me) cl.classList.toggle("hidden", !salesLevel());
  const navKey = ["sales", "sale"].includes(r) ? "clients" : r === "dash" ? "dash" : "more";
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === navKey ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); fabSync(r);
  const v = $("view"), no = t => { v.innerHTML = `<div class="empty">مالكش صلاحية «${t}». عبدالله يضيفها من شاشة الأدمن.</div>`; };
  if (r === "dash") return viewDash();
  if (r === "more") return viewMore();
  if (r === "installs" || r === "install") { if (!instLevel()) return no("التركيبات"); return r === "install" && arg ? viewInstall(arg) : viewInstalls(); }
  if (r === "sales" || r === "sale") { if (!salesLevel()) return no("المبيعات"); return r === "sale" && arg ? viewSale(arg) : viewSales(); }
  if (["purchases", "purchase", "pnew", "pedit", "suppliers"].includes(r)) {
    if (!modCos("purchasing").length) return no("المشتريات");
    if (r === "purchase" && arg) return viewPurchase(arg);
    if (r === "pnew") return editPurchase(null);
    if (r === "pedit" && arg) return editPurchase(arg);
    return r === "suppliers" ? viewSuppliers() : viewPurchases();
  }
  if (r === "stock") { if (!modCos("inventory").length) return no("المخزون"); return viewStock(); }
  if (r === "products") { if (!me.is_admin) { v.innerHTML = `<div class="empty">الشاشة دي للأدمن بس</div>`; return; } return viewProducts(); }
};

function viewMore() {
  const items = moreItems();
  $("view").innerHTML = `<div class="hello"><h2>المزيد</h2><p>كل اللي صلاحيتك تسمح بيه</p></div>
    <div class="menu-list">${items.map(([i, l, r, d]) => `<button data-go="${r}"><span>${i}</span>${esc(l)}<small style="color:var(--muted);font-weight:400;margin-inline-start:auto">${esc(d)}</small></button>`).join("")
      || `<div class="empty">لسه مالكش صلاحيات هنا</div>`}</div>`;
  document.querySelectorAll("[data-go]").forEach(b => b.onclick = () => { location.hash = "#" + b.dataset.go; });
}

// one «+» for everything — each line only when my permission allows it (the admin sees them all)
plusItems = function () {
  const items = [];
  if (salesLevel() >= 2) items.push(["👤", "عميل", () => openLeadForm()], ["🧾", "عرض سعر", pickLeadForQuote], ["💰", "بيعة", pickQuoteForSale]);
  if (modCos("purchasing", 2).length) items.push(["🛒", "شراء", () => { location.hash = "#pnew"; }]);
  if (instLevel() >= 2) items.push(["🔧", "تركيب", () => openInstForm()]);
  if (taskCompanies().length) items.push(["☑", "مهمة لشخص", () => openTaskForm(undefined, true)]);
  if (modCos("inventory", 2).length) items.push(["📦", "صنف مخزن", () => openItemForm()]);
  return items;
};
fabSync = function (r) {
  const on = ["dash", "today", "board", "clients", "lead", "quotes", "more", "installs", "purchases", "suppliers", "sales", "stock", "products"].includes(r)
    && me && plusItems().length > 0;
  $("fab").classList.toggle("hidden", !on);
};
$("fab").setAttribute("aria-label", "إضافة");

// ================================================================ الداشبورد (الصفحة الرئيسية) — كل واحد بيشوف أقسام صلاحيته بس
const dcard = (icon, title, go, cells, foot = "") => `<section class="card dcard" data-go="${go}"><div class="dh"><b>${icon} ${title}</b><span>افتح ←</span></div>
  <div class="dnums">${cells.filter(Boolean).map(([n, l, c]) => `<div class="${Number(String(n).replace(/,/g, "")) ? c || "" : ""}"><b>${n}</b><small>${l}</small></div>`).join("")}</div>${foot}</section>`;
async function viewDash() {
  const v = $("view"), hello = `<div class="hello"><h2>أهلاً ${esc((me.name || "").split(" ")[0])} 👋</h2>
    <p>${fmt(Date.now(), { weekday: "long", day: "numeric", month: "long" })}</p></div>`;
  busy(v, hello);
  let d; try { d = await rpc("sys_dashboard"); }
  catch (e) { if (isDemo()) { location.hash = "#today"; return; } if (here("dash")) oops(v, e, hello); return; }
  if (!here("dash")) return;
  const c = d.clients, q = d.quotes, s = d.sales, i = d.installs, p = d.purchases, st = d.stock, t = d.tasks, cards = [];
  if (d.finance) cards.push(`<div id="moneyCard"><section class="card dcard"><div class="dh"><b>💵 الفلوس</b></div><div class="hint">بيحمّل…</div></section></div>`);
  if (t) cards.push(dcard("☑", "مهامي", "today", [[t.late, "متأخرة", "red"], [t.today, "النهارده"], [t.blocked, "واقفة", "amber"], [t.to_approve, "مستنية موافقتي", "blue"]],
    t.team_late ? `<p class="hint dfoot">عند الفريق كله: ${t.team_late} مهمة متأخرة — من «المزيد» ← لوحة المدير</p>` : ""));
  if (c) cards.push(dcard("👥", d.is_admin ? "العملاء" : "عملائي", "clients", [[c.total, "عميل"], [c.followups_today, "متابعة النهارده", "blue"], [c.followups_late, "متابعة متأخرة", "red"],
    c.unassigned != null ? [c.unassigned, "مش متوزّع", "amber"] : [c.won, "اتقفل ✓"]]));
  if (q) cards.push(dcard("🧾", "عروض الأسعار المفتوحة", "quotes", [[q.open, "عرض مفتوح"], [money(q.open_value), "قيمتها (ج)"], [q.accepted_no_sale, "مقبول من غير بيعة", "amber"],
    q.discount_pending != null ? [q.discount_pending, "خصم مستني موافقة", "red"] : [q.draft, "مسودة"]]));
  if (s) cards.push(dcard("💰", "البيعات والتحصيل", "sales", [[money(s.due), "باقي تحصيل (ج)", "red"], [money(s.month_collected), "اتحصّل الشهر ده"], [money(s.month_sales), "بيعات الشهر ده"], [s.count, "بيعة"]]));
  if (i) cards.push(dcard("🔧", "التركيبات", "installs", [[i.in_progress, "جارية", "blue"], [i.pending, "مستنية"], [i.today, "النهارده"], [i.late, "متأخرة", "red"]],
    i.no_technician ? `<p class="hint dfoot">${i.no_technician} تركيب من غير فني</p>` : ""));
  if (p) cards.push(dcard("🛒", "المشتريات", "purchases", [[p.not_received, "مستنية استلام", "amber"], [money(p.due), "باقي للموردين (ج)", "red"], [money(p.month_total), "شراء الشهر ده"]]));
  if (st) cards.push(dcard("📦", "المخزن", "stock", [[st.items, "صنف"], [money(st.qty), "قطعة"], [st.zero, "رصيده صفر", "amber"], [st.low, "تحت الحد الأدنى", "red"]],
    st.low_list.length ? `<p class="hint dfoot">ناقص: ${st.low_list.map(x => `${esc(x.name)} (${money(x.qty)})`).join("، ")}</p>` : ""));
  v.innerHTML = hello + (cards.join("") || `<div class="empty">حسابك لسه مالوش صلاحية على أي قسم — كلّم عبدالله.</div>`);
  document.querySelectorAll(".dcard[data-go]").forEach(a => a.onclick = () => { location.hash = "#" + a.dataset.go; });
  if (d.finance) loadMoney();
}

// كارت الفلوس: السيرفر هو اللي بيقرر مين يشوف (sys_config.finance_viewers) — الأدمن اللي مش في القايمة الدالة بترفضه
async function loadMoney() {
  let m; try { m = await (window.pendingBal || rpc("sys_balances_get")); window.pendingBal = null; if (!m) m = await rpc("sys_balances_get"); }
  catch { window.pendingBal = null; try { localStorage.removeItem("aix.fin." + me.email); } catch {} $("moneyCard")?.remove(); return; }
  window.lastBal = m; try { localStorage.setItem("aix.fin." + me.email, "1"); } catch { /* no storage */ }
  const box = $("moneyCard"); if (!box) return;
  const when = x => x ? fmt(x, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";
  box.innerHTML = `<section class="card dcard money"><div class="dh"><b>💵 الفلوس</b><span>${m.last_updated ? "آخر تحديث " + esc(when(m.last_updated)) : "لسه مفيش أرقام"}</span></div>
    ${m.accounts.map((a, n) => `<div class="qline" data-acc="${n}"><span>${esc(a.account)}<small>${a.amount == null ? "اضغط واكتب المتبقي"
        : `بتاريخ ${fmtDay(a.as_of)}${a.source ? " · " + esc(a.source) : ""}${a.updated_by_name ? " · كتبه " + esc(a.updated_by_name) : ""}`}</small></span>
      <span class="money">${a.amount == null ? "—" : money(a.amount) + " ج"}</span></div>`).join("")}
    <div class="qline" style="cursor:default"><b>الإجمالي${Number(m.missing) && m.total != null ? ` <small style="display:inline">(من غير ${m.missing} حساب لسه فاضي)</small>` : ""}</b>
      <span class="money" style="font-size:18px">${m.total == null ? "—" : money(m.total) + " ج"}</span></div>
    <div class="actions" style="margin-top:8px"><button class="btn line sm" id="mAdd">+ حساب</button><button class="btn line sm" id="mWho">مين يشوف (${m.viewers.length})</button>
      ${m.history.length ? `<button class="btn line sm" id="mHist">السجل</button>` : ""}</div>
    <p class="hint">الكارت ده بيظهر بس لـ: ${m.viewers.map(x => esc(x.name)).join("، ")}.</p></section>`;
  const edit = a => {
    sheet(`<h2>${a ? esc(a.account) : "حساب جديد"}</h2><form class="form" id="mf">
      ${a ? "" : `<label for="mfName">اسم الحساب *</label><input type="text" id="mfName" required maxlength="120">`}
      <label for="mfAmt">المتبقي (ج) *</label><input type="number" id="mfAmt" required step="any" inputmode="decimal" class="ltr" value="${esc(a?.amount ?? "")}">
      <div class="grid2"><div><label for="mfDay">بتاريخ</label><input type="date" id="mfDay" value="${todayISO()}"></div>
        <div><label for="mfSrc">المصدر</label><input type="text" id="mfSrc" placeholder="مثلاً: واتساب أيمن" value="${esc(a?.source || "")}"></div></div>
      <div class="actions"><button class="btn lime" id="mfSave">حفظ</button><button type="button" class="btn line" id="mfCancel">إلغاء</button></div></form>`);
    $("mfCancel").onclick = closeSheet; setTimeout(() => $(a ? "mfAmt" : "mfName").focus(), 50);
    $("mf").onsubmit = async e => { e.preventDefault(); $("mfSave").disabled = true;
      try { await rpc("sys_balance_save", { p_id: a?.id || null, p_account: a ? null : $("mfName").value, p_amount: Number($("mfAmt").value),
          p_as_of: $("mfDay").value || null, p_source: $("mfSrc").value });
        closeSheet(); toast("اتحفظ ✓"); loadMoney(); } catch (err) { toast(opsErr(err)); $("mfSave").disabled = false; } };
  };
  box.querySelectorAll("[data-acc]").forEach(r => r.onclick = () => edit(m.accounts[+r.dataset.acc]));
  $("mAdd").onclick = () => edit(null);
  if ($("mHist")) $("mHist").onclick = () => { sheet(`<h2>سجل تعديلات الفلوس</h2><div>${m.history.map(h => `<div class="act">${esc(h.account)}: <span class="money">${money(h.amount)}</span>
      ${h.source ? " — " + esc(h.source) : ""}<br><small>بتاريخ ${fmtDay(h.as_of)} · كتبه ${esc(h.by_name || "")} · ${esc(when(h.at))}</small></div>`).join("")}</div>
    <div class="actions"><button class="btn line" id="mhClose">قفل</button></div>`); $("mhClose").onclick = closeSheet; };
  $("mWho").onclick = () => {
    sheet(`<h2>مين يشوف كارت الفلوس</h2><p class="hint">اللي في القايمة دي بس — حتى لو حد أدمن ومش فيها مش هيشوف حاجة.</p>
      <div>${m.viewers.map(x => `<div class="qline" style="cursor:default"><span>${esc(x.name)}<small class="ltr">${esc(x.email)}</small></span>
        ${x.email === me.email ? `<small>إنت</small>` : `<button class="btn line sm" data-vrm="${esc(x.email)}">شيله</button>`}</div>`).join("")}</div>
      <form class="form" id="vf"><label for="vfMail">ضيف إيميل</label><div class="row" style="flex-wrap:nowrap"><input type="email" id="vfMail" class="ltr" required placeholder="name@example.com" style="flex:1;min-width:0">
        <button class="btn sm" id="vfAdd">إضافة</button></div></form>
      <div class="actions"><button class="btn line" id="vClose">قفل</button></div>`);
    $("vClose").onclick = closeSheet;
    const set = async (em, on) => { try { await rpc("sys_finance_viewer_set", { p_email: em, p_on: on }); closeSheet(); toast("اتحفظ ✓"); loadMoney(); } catch (e) { toast(opsErr(e)); } };
    document.querySelectorAll("[data-vrm]").forEach(b => b.onclick = () => { if (confirm(`تشيل ${b.dataset.vrm} من كارت الفلوس؟`)) set(b.dataset.vrm, false); });
    $("vf").onsubmit = e => { e.preventDefault(); set($("vfMail").value.trim(), true); };
  };
}

// ================================================================ التركيبات
const instState = { q: "", status: "" };
async function viewInstalls() {
  const v = $("view");
  v.innerHTML = `<div class="hello"><h2>التركيبات</h2><p>نفس تركيبات الـ CRM القديم — أي تعديل هنا بيظهر هناك</p></div>
    <input type="search" class="search" id="iq" placeholder="اسم العميل، الموبايل، المنطقة، الفني" value="${esc(instState.q)}">
    <div class="chips" id="ist"></div><div id="ilist"><div class="empty">بيحمّل…</div></div>`;
  const load = async () => {
    let res; try { res = await rpc("sys_inst_list", { p_q: instState.q || null, p_status: instState.status || null }); }
    catch (e) { if ($("ilist")) $("ilist").innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; return; }
    if (!$("ilist")) return;
    const c = res.counts || {}, t = res.today;
    $("ist").innerHTML = [["", "الكل", res.total], ["today", "النهارده", res.today_count], ...I_ST.map(([s, l]) => [s, l, c[s] || 0])].map(([s, l, n]) =>
      `<button class="chip" data-ist="${s}" aria-pressed="${instState.status === s}">${esc(l)}<b>${n}</b></button>`).join("");
    document.querySelectorAll("[data-ist]").forEach(b => b.onclick = () => { instState.status = b.dataset.ist; load(); });
    $("ilist").innerHTML = res.rows.length ? res.rows.map(i => { const open = !["done", "cancelled"].includes(i.status), d = i.scheduled_date;
      return `<article class="card lead ${open && d && d < t ? "unassigned" : ""}" data-inst="${esc(i.id)}">
        <div class="top"><h3>${esc(i.customer_name)}</h3><span class="pill i-${esc(i.status)}">${esc(lbl(I_ST, i.status))}</span></div>
        <div class="meta"><span class="${open && d && d <= t ? "late" : ""}">${d ? fmtDay(d) + (open && d < t ? " · متأخر" : d === t ? " · النهارده" : "") : "من غير ميعاد"}${i.scheduled_time ? ` · <span class="ltr">${esc(String(i.scheduled_time).slice(0, 5))}</span>` : ""}</span>
          ${i.technician ? `<span>👷 ${esc(i.technician)}</span>` : `<span class="late">من غير فني</span>`}${i.area ? `<span>${esc(i.area)}</span>` : ""}
          ${i.phone ? `<span class="ltr">${esc(i.phone)}</span>` : ""}${i.items ? `<span>🧰 ${i.items}</span>` : ""}${i.photos ? `<span>📷 ${i.photos}</span>` : ""}</div></article>`; }).join("")
      : `<div class="empty">${instState.q || instState.status ? "مفيش نتايج" : "لسه مفيش تركيبات" + (res.can_edit ? " — اضغط + وضيف تركيب" : "")}</div>`;
    document.querySelectorAll("[data-inst]").forEach(a => a.onclick = () => { location.hash = "#install/" + a.dataset.inst; });
  };
  $("iq").oninput = debounce(e => { instState.q = e.target.value; load(); });
  load();
}

async function viewInstall(id) {
  const v = $("view"); busy(v);
  let d; try { d = await rpc("sys_inst_get", { p_id: id }); } catch (e) { if (here("install")) oops(v, e); return; }
  if (!here("install")) return;
  const i = d.installation, ed = d.can_edit, reload = () => viewInstall(id);
  const stockOpts = d.stock.filter(x => Number(x.quantity) > 0).map(x => `<option value="${esc(x.name)}">موجود ${money(x.quantity)} ${esc(x.unit || "")}</option>`).join("");
  v.innerHTML = `<div class="detail">
    <div class="tabs2"><a href="#installs">← التركيبات</a></div>
    <div class="card">
      <div class="lead"><div class="top"><h2 style="margin:0">${esc(i.customer_name)}</h2><span class="pill i-${esc(i.status)}">${esc(lbl(I_ST, i.status))}</span></div></div>
      <div class="quick">${i.phone ? `<a href="tel:${esc(i.phone)}">☎ اتصال</a><a href="${waLink(i.phone)}" target="_blank" rel="noopener">✆ واتساب</a>` : ""}
        ${ed ? `<button id="iEdit">✎ تعديل</button>` : ""}</div>
      <dl class="kv">${i.phone ? `<dt>الموبايل</dt><dd class="ltr">${esc(i.phone)}</dd>` : ""}
        <dt>الميعاد</dt><dd>${i.scheduled_date ? fmtDay(i.scheduled_date) : "من غير ميعاد"}${i.scheduled_time ? ` · <span class="ltr">${esc(String(i.scheduled_time).slice(0, 5))}</span>` : ""}</dd>
        <dt>الفني</dt><dd>${i.technician ? esc(i.technician) : `<span style="color:var(--amber)">لسه متحددش</span>`}</dd>
        ${i.area ? `<dt>المنطقة</dt><dd>${esc(i.area)}</dd>` : ""}${i.address ? `<dt>العنوان</dt><dd>${esc(i.address)}</dd>` : ""}
        ${i.notes ? `<dt>ملاحظات</dt><dd style="white-space:pre-wrap">${esc(i.notes)}</dd>` : ""}</dl>
      ${ed ? `<div class="status-row">${I_ST.map(([s, l]) => `<button class="st ${s === "done" ? "done" : s === "cancelled" ? "blk" : ""}" data-ist="${s}" aria-pressed="${i.status === s}">${l}</button>`).join("")}</div>` : ""}
    </div>
    <div class="sec"><span>البنود اللي خرجت من المخزن</span><span>${d.parts.length + d.items.length}</span></div>
    <div class="card">${d.parts.map(l => `<div class="qline" style="cursor:default"><span><b>${money(l.qty)}</b> ${esc(l.unit || "")} · ${esc(l.name || "صنف")}<small>${esc(l.by_name || "")} · ${esc(ago(l.created_at))}</small></span>
        ${ed ? `<button class="btn line sm" data-pret="${esc(l.id)}">رجّعه للمخزن</button>` : ""}</div>`).join("")}
      ${d.items.map(l => `<div class="qline" style="cursor:default"><span><b>${money(l.qty)}</b> ${esc(l.unit || "")} · ${esc(l.name || "صنف")}<small>من مخزن الـ CRM القديم · ${esc(ago(l.created_at))}</small></span>
        ${ed ? `<button class="btn line sm" data-ret="${esc(l.id)}">رجّعه</button>` : ""}</div>`).join("")}
      ${d.parts.length + d.items.length ? "" : `<div class="hint">لسه ماخرجش حاجة من المخزن للتركيب ده</div>`}
      ${ed ? `<form class="form" id="takeF"><label for="tkItem">خرّج صنف من المخزن</label>
        <div class="row" style="flex-wrap:nowrap"><input type="text" id="tkItem" list="tkItems" required autocomplete="off" placeholder="اكتب اسم الصنف واختاره" style="flex:3;min-width:0">
        <datalist id="tkItems">${stockOpts}</datalist>
        <input type="number" id="tkQty" required min="0.01" step="any" inputmode="decimal" class="ltr" placeholder="العدد" style="flex:1;min-width:0">
        <button class="btn sm" id="tkBtn">خصم</button></div>
        <p class="hint">بيتخصم من مخزن السيستم («المخزن»). الأصناف اللي رصيدها صفر مش في القايمة.</p></form>` : ""}</div>
    ${["before", "after"].map(k => `<div class="sec"><span>صور ${k === "before" ? "قبل" : "بعد"}</span><span>${d.photos.filter(p => p.kind === k).length}</span></div>
      <div class="card"><div class="photos" id="ph-${k}"><div class="hint">بيحمّل…</div></div>
      ${ed ? `<label class="btn line sm" style="display:inline-block;margin-top:8px">📷 ضيف صور ${k === "before" ? "قبل" : "بعد"}
        <input type="file" accept="image/*" multiple data-up="${k}" hidden></label>` : ""}</div>`).join("")}
    <p class="hint">اتسجّل ${esc(ago(i.created_at))}${i.created_by ? " · " + esc(i.created_by) : ""}</p>
  </div>`;
  if ($("iEdit")) $("iEdit").onclick = () => openInstForm(i, d.technicians);
  document.querySelectorAll(".st[data-ist]").forEach(b => b.onclick = async () => {
    if (b.dataset.ist === i.status) return;
    if (b.dataset.ist === "cancelled" && !confirm("تلغي التركيب ده؟")) return;
    try { await rpc("sys_inst_save", { p_id: id, p_data: { status: b.dataset.ist } }); toast("الحالة: " + lbl(I_ST, b.dataset.ist)); reload(); } catch (e) { toast(opsErr(e)); } });
  document.querySelectorAll("[data-ret]").forEach(b => b.onclick = async () => {
    if (!confirm("ترجّع ده للمخزن؟")) return; b.disabled = true;
    try { await rpc("sys_inst_item_return", { p_inst: id, p_line: b.dataset.ret }); toast("رجع للمخزن ✓"); reload(); } catch (e) { toast(opsErr(e)); b.disabled = false; } });
  document.querySelectorAll("[data-pret]").forEach(b => b.onclick = async () => {
    if (!confirm("ترجّع ده للمخزن؟")) return; b.disabled = true;
    try { await rpc("sys_inst_part_return", { p_part: b.dataset.pret }); toast("رجع للمخزن ✓"); reload(); } catch (e) { toast(opsErr(e)); b.disabled = false; } });
  if ($("takeF")) $("takeF").onsubmit = async e => {
    e.preventDefault(); $("tkBtn").disabled = true;
    const it = d.stock.find(x => x.name.trim().toLowerCase() === $("tkItem").value.trim().toLowerCase());
    if (!it) { toast("اختار الصنف من القايمة"); $("tkBtn").disabled = false; return; }
    try { await rpc("sys_inst_part_take", { p_inst: id, p_item: it.id, p_qty: Number($("tkQty").value), p_warehouse: null }); toast("اتخصم من المخزن ✓"); reload(); }
    catch (err) { toast(opsErr(err)); $("tkBtn").disabled = false; } };
  // photos live in the storage bucket of the old CRM; links are signed for an hour
  let urls = {};
  if (d.photos.length) {
    try { const { data } = await sb.storage.from(PHOTO_BUCKET).createSignedUrls(d.photos.map(p => p.path), 3600);
      (data || []).forEach(s => { if (s.signedUrl) urls[s.path] = s.signedUrl; }); } catch { urls = {}; }
  }
  if (!$("ph-before")) return; // the user left the screen meanwhile
  ["before", "after"].forEach(k => { const list = d.photos.filter(p => p.kind === k);
    $("ph-" + k).innerHTML = list.length ? list.map(p => `<figure>${urls[p.path] ? `<a href="${esc(urls[p.path])}" target="_blank" rel="noopener"><img src="${esc(urls[p.path])}" alt="" loading="lazy"></a>`
        : `<span class="ph">صورة مش ظاهرة</span>`}
        ${ed && (d.is_admin || (p.uploaded_by || "").toLowerCase() === me.email) ? `<button data-pdel="${esc(p.id)}" aria-label="مسح الصورة">×</button>` : ""}</figure>`).join("")
      : `<div class="hint">مفيش صور</div>`; });
  document.querySelectorAll("[data-pdel]").forEach(b => b.onclick = async () => {
    if (!confirm("تمسح الصورة دي؟")) return;
    try { const path = await rpc("sys_inst_photo_delete", { p_id: b.dataset.pdel });
      try { await sb.storage.from(PHOTO_BUCKET).remove([path]); } catch { /* the row is gone; a leftover file is harmless */ }
      reload(); } catch (e) { toast(opsErr(e)); } });
  document.querySelectorAll("[data-up]").forEach(inp => inp.onchange = async () => {
    const kind = inp.dataset.up, files = [...inp.files]; inp.value = ""; if (!files.length) return;
    toast(`بيرفع ${files.length} صورة…`); let ok = 0, why = "";
    for (const f of files) {
      try {
        const blob = await dataUrlBlob(await compress(f));
        const path = `${id}/${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const up = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg" });
        if (up.error) throw up.error;
        try { await rpc("sys_inst_photo_add", { p_inst: id, p_kind: kind, p_path: path }); ok++; }
        catch (e) { await sb.storage.from(PHOTO_BUCKET).remove([path]).catch(() => {}); throw e; }
      } catch (e) { why = (e && e.message) || "" + e; console.error(e); }
    }
    toast(ok === files.length ? "الصور اترفعت ✓" : `اترفع ${ok} من ${files.length}` + (/row-level|policy|Unauthorized|403/i.test(why) ? " — التخزين رفض (صلاحية الرفع)" : " — الباقي فشل"));
    reload();
  });
}

// add / edit — on edit only the fields that really changed are sent (nothing else in the old row is touched)
async function openInstForm(i, techs, preset) {
  if (instLevel() < 2) return toast("صلاحيتك قراية بس");
  if (!techs) { try { techs = (await rpc("sys_inst_list", { p_q: null, p_status: "none" })).technicians; } catch { techs = []; } }
  const o = i || preset || {}, tm = o.scheduled_time ? String(o.scheduled_time) : "", timeOk = !tm || /^\d{2}:\d{2}/.test(tm);
  sheet(`<h2>${i ? "تعديل تركيب" : "تركيب جديد"}</h2>
    <form class="form" id="nf">
      <label for="nfName">اسم العميل *</label><input type="text" id="nfName" required maxlength="160" value="${esc(o.customer_name || "")}">
      <div class="grid2"><div><label for="nfPhone">الموبايل</label><input type="tel" id="nfPhone" class="ltr" inputmode="tel" value="${esc(o.phone || "")}"></div>
        <div><label for="nfArea">المنطقة</label><input type="text" id="nfArea" value="${esc(o.area || "")}"></div></div>
      <label for="nfAddr">العنوان</label><input type="text" id="nfAddr" value="${esc(o.address || "")}">
      <label for="nfTech">الفني</label><input type="text" id="nfTech" list="nfTechs" value="${esc(o.technician || "")}" placeholder="اسم الفني">
      <datalist id="nfTechs">${(techs || []).map(t => `<option value="${esc(t)}">`).join("")}</datalist>
      <div class="grid2"><div><label for="nfDate">اليوم</label><input type="date" id="nfDate" value="${esc(o.scheduled_date || "")}"></div>
        <div><label for="nfTime">الساعة</label><input type="${timeOk ? "time" : "text"}" id="nfTime" class="ltr" value="${esc(timeOk ? tm.slice(0, 5) : tm)}"></div></div>
      ${i ? `<label for="nfSt">الحالة</label><select id="nfSt">${opts(I_ST, i.status)}</select>` : ""}
      <label for="nfNotes">ملاحظات</label><textarea id="nfNotes">${esc(o.notes || "")}</textarea>
      <div class="actions"><button class="btn lime" id="nfSave">${i ? "حفظ" : "إضافة"}</button><button type="button" class="btn line" id="nfCancel">إلغاء</button></div>
    </form>`);
  $("nfCancel").onclick = closeSheet; setTimeout(() => $("nfName").focus(), 50);
  $("nf").onsubmit = async e => {
    e.preventDefault();
    const all = { customer_name: $("nfName").value, phone: $("nfPhone").value, area: $("nfArea").value, address: $("nfAddr").value,
      technician: $("nfTech").value, scheduled_date: $("nfDate").value, scheduled_time: $("nfTime").value, notes: $("nfNotes").value };
    if (i) all.status = $("nfSt").value;
    const same = (k, val) => k === "scheduled_time" && timeOk ? String(i[k] || "").slice(0, 5) === val : String(i[k] ?? "").trim() === String(val).trim();
    const data = i ? Object.fromEntries(Object.entries(all).filter(([k, val]) => !same(k, val))) : all;
    if (i && !Object.keys(data).length) { closeSheet(); return; }
    $("nfSave").disabled = true;
    try { const nid = await rpc("sys_inst_save", { p_id: i?.id || null, p_data: data });
      closeSheet(); toast(i ? "اتعدل ✓" : "التركيب اتضاف ✓");
      if (location.hash === "#install/" + nid) viewInstall(nid); else location.hash = "#install/" + nid;
    } catch (err) { toast(opsErr(err)); $("nfSave").disabled = false; }
  };
}

// ================================================================ المشتريات
const purState = { q: "", filter: "" };
const purTabs = on => `<div class="tabs2"><a href="#purchases" aria-current="${on === "p"}">المشتريات</a><a href="#suppliers" aria-current="${on === "s"}">الموردين</a></div>`;
async function viewPurchases() {
  const v = $("view"), co = coOf("purchasing");
  v.innerHTML = purTabs("p") + coChips("purchasing") + `<div class="counters" id="pct"></div>
    <input type="search" class="search" id="pq2" placeholder="رقم الشراء، المورد، رقم الفاتورة" value="${esc(purState.q)}">
    <div class="chips">${[["", "الكل"], ["due", "عليه فلوس"], ["not_received", "لسه ما اتستلمش"], ["cancelled", "ملغي"]].map(([f, l]) =>
      `<button class="chip" data-pf="${f}" aria-pressed="${purState.filter === f}">${l}</button>`).join("")}</div>
    <div id="plist"><div class="empty">بيحمّل…</div></div>`;
  wireCoChips("purchasing", viewPurchases);
  const load = async () => {
    let res; try { res = await rpc("sys_purchases_list", { p_company: co, p_q: purState.q || null, p_filter: purState.filter || null }); }
    catch (e) { if ($("plist")) $("plist").innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; return; }
    if (!$("plist")) return;
    const t = res.totals;
    $("pct").innerHTML = `<div class="counter"><b>${money(t.total)}</b><small>إجمالي الشراء</small></div><div class="counter"><b>${money(t.paid)}</b><small>اتدفع</small></div>
      <div class="counter red"><b>${money(t.due)}</b><small>الباقي للموردين</small></div><div class="counter amber"><b>${t.not_received}</b><small>لسه ما اتستلمش</small></div>`;
    $("plist").innerHTML = res.rows.length ? `<div class="card">${res.rows.map(p => `<div class="qline" data-pur="${esc(p.id)}">
        <span><b class="ltr">${esc(p.number)}</b> · ${esc(p.supplier_name)}<small>${fmtDay(p.purchase_date)} · ${p.lines} بند</small></span>
        <span style="text-align:left"><span class="money">${money(p.total)}</span><br>${p.status === "cancelled" ? `<span class="pill q-rejected">ملغي</span>`
          : `<span class="pill ${p.received ? "q-accepted" : "d-pending"}">${p.received ? "اتستلم ✓" : "لسه ما اتستلمش"}</span>${Number(p.due) > 0 ? ` <span class="pill d-rejected">باقي ${money(p.due)}</span>` : ""}`}</span></div>`).join("")}</div>`
      : `<div class="empty">${purState.q || purState.filter ? "مفيش نتايج" : "لسه مفيش مشتريات" + (res.can_edit ? " — اضغط + واختار «شراء»" : "")}</div>`;
    document.querySelectorAll("[data-pur]").forEach(a => a.onclick = () => { location.hash = "#purchase/" + a.dataset.pur; });
  };
  $("pq2").oninput = debounce(e => { purState.q = e.target.value; load(); });
  document.querySelectorAll("[data-pf]").forEach(b => b.onclick = () => { purState.filter = b.dataset.pf;
    document.querySelectorAll("[data-pf]").forEach(x => x.setAttribute("aria-pressed", x === b)); load(); });
  load();
}

async function viewSuppliers() {
  const v = $("view"), co = coOf("purchasing"), canEd = lvlIn(co, "purchasing") >= 2, head = purTabs("s") + coChips("purchasing");
  busy(v, head);
  let rows; try { rows = await rpc("sys_suppliers_list", { p_company: co }); } catch (e) { if (here("suppliers")) oops(v, e, head); return; }
  if (!here("suppliers")) return;
  v.innerHTML = head + (canEd ? `<div class="actions" style="margin:0 0 10px"><button class="btn line" id="supNew">+ مورد جديد</button></div>` : "") +
    (rows.length ? `<div class="card">${rows.map((s, n) => `<div class="qline" data-sup="${n}"><span>${esc(s.name)}<small class="ltr">${esc(s.phone || "")}</small></span>
      <span style="text-align:left"><small>${s.purchases} شراء · ${money(s.total)}</small>${Number(s.due) > 0 ? `<span class="pill d-rejected">باقي له ${money(s.due)}</span>` : ""}</span></div>`).join("")}</div>`
      : `<div class="empty">لسه مفيش موردين — المورد بيتضاف لوحده أول ما تسجّل شراء باسمه</div>`);
  wireCoChips("purchasing", viewSuppliers);
  const form = s => {
    if (!canEd) return;
    sheet(`<h2>${s ? "تعديل مورد" : "مورد جديد"}</h2><form class="form" id="sf">
      <label for="sfName">اسم المورد *</label><input type="text" id="sfName" required maxlength="160" value="${esc(s?.name || "")}">
      <label for="sfPhone">الموبايل</label><input type="tel" id="sfPhone" class="ltr" value="${esc(s?.phone || "")}">
      <label for="sfNotes">ملاحظات</label><textarea id="sfNotes">${esc(s?.notes || "")}</textarea>
      <div class="actions"><button class="btn lime" id="sfSave">حفظ</button><button type="button" class="btn line" id="sfCancel">إلغاء</button></div></form>`);
    $("sfCancel").onclick = closeSheet;
    $("sf").onsubmit = async e => { e.preventDefault(); $("sfSave").disabled = true;
      try { await rpc("sys_supplier_save", { p_company: co, p_id: s?.id || null, p_name: $("sfName").value, p_phone: $("sfPhone").value, p_notes: $("sfNotes").value });
        closeSheet(); toast("اتحفظ ✓"); viewSuppliers(); } catch (err) { toast(opsErr(err)); $("sfSave").disabled = false; } };
  };
  if ($("supNew")) $("supNew").onclick = () => form(null);
  document.querySelectorAll("[data-sup]").forEach(a => a.onclick = () => form(rows[+a.dataset.sup]));
}

async function viewPurchase(id) {
  const v = $("view"); busy(v);
  let d; try { d = await rpc("sys_purchase_get", { p_id: id }); } catch (e) { if (here("purchase")) oops(v, e); return; }
  if (!here("purchase")) return;
  const p = d.purchase, due = Number(p.due), reload = () => viewPurchase(id);
  v.innerHTML = `<div class="detail">
    <div class="tabs2"><a href="#purchases">← المشتريات</a></div>
    <div class="card"><div class="lead"><div class="top"><h2 style="margin:0">شراء <span class="ltr">${esc(p.number)}</span></h2>
        ${p.status === "cancelled" ? `<span class="pill q-rejected">ملغي</span>` : `<span class="pill ${p.received ? "q-accepted" : "d-pending"}">${p.received ? "اتستلم ✓" : "لسه ما اتستلمش"}</span>`}</div></div>
      <dl class="kv"><dt>المورد</dt><dd>${esc(p.supplier_name || "")}${p.supplier_phone ? ` · <a class="ltr" href="tel:${esc(p.supplier_phone)}">${esc(p.supplier_phone)}</a>` : ""}</dd>
        <dt>التاريخ</dt><dd>${fmtDay(p.purchase_date)}</dd>${p.invoice_ref ? `<dt>فاتورة المورد</dt><dd class="ltr">${esc(p.invoice_ref)}</dd>` : ""}
        ${p.received ? `<dt>اتستلم</dt><dd>${esc(fmt(p.received_at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))} · ${esc(p.received_by_name || "")} · «${esc(p.warehouse_name || "")}»</dd>` : ""}
        <dt>سجّله</dt><dd>${esc(p.created_by_name || "")}</dd>${p.notes ? `<dt>ملاحظات</dt><dd style="white-space:pre-wrap">${esc(p.notes)}</dd>` : ""}
        ${p.cancel_reason ? `<dt>سبب الإلغاء</dt><dd>${esc(p.cancel_reason)}</dd>` : ""}</dl></div>
    <div class="sec"><span>البنود</span><span>${d.lines.length}</span></div>
    <div class="card">${d.lines.map(l => `<div class="qline" style="cursor:default"><span>${esc(l.name)}<small><span class="ltr">${money(l.qty)}</span> ${esc(l.unit || "")} × <span class="ltr">${money(l.unit_price)}</span></small></span>
      <span class="money">${money(l.line_total)}</span></div>`).join("")}</div>
    <div class="totals"><div><span>البنود</span><span class="money">${money(p.subtotal)}</span></div>
      <div><span>الشحن</span><span class="money">${money(p.shipping)}</span></div>
      <div class="t"><b>الإجمالي</b><span class="money">${money(p.total)} ج</span></div>
      <div><span>اتدفع</span><span class="money">${money(p.paid)}</span></div>
      <div><b>الباقي للمورد</b><span class="money" style="color:${due > 0 ? "var(--red)" : "var(--lime-dark)"}">${money(due)} ج</span></div></div>
    ${d.payments.length ? `<div class="sec"><span>الدفعات</span><span>${d.payments.length}</span></div><div class="card">${d.payments.map(x =>
      `<div class="act"><span class="money">${money(x.amount)}</span>${x.note ? " — " + esc(x.note) : ""}<br><small>${esc(x.by || "")} · ${esc(fmt(x.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}</small></div>`).join("")}</div>` : ""}
    ${d.can_edit ? `<div class="actions">${!p.received ? `<button class="btn lime" id="pRecv">📦 استلمت البضاعة</button>` : ""}
      ${due > 0 ? `<button class="btn" id="pPay">سجّل دفعة</button>` : ""}</div>
      <div class="actions">${d.can_edit_lines ? `<button class="btn line" id="pEdit">تعديل</button>` : ""}
      ${d.can_cancel ? `<button class="btn line" id="pCancel" style="color:var(--red)">إلغاء الشراء</button>` : ""}</div>
      ${!p.received ? `<p class="hint">«استلمت البضاعة» بيدخّل كل البنود المخزن مرة واحدة، وبعدها البنود ما تتعدّلش.</p>` : ""}` : ""}
  </div>`;
  if ($("pEdit")) $("pEdit").onclick = () => { location.hash = "#pedit/" + id; };
  if ($("pRecv")) $("pRecv").onclick = () => receivePurchase(id, p.company, reload);
  if ($("pPay")) $("pPay").onclick = () => {
    sheet(`<h2>دفعة للمورد «${esc(p.supplier_name || "")}»</h2><form class="form" id="ppf">
      <label for="ppAmt">المبلغ (الباقي ${money(due)})</label><input type="number" id="ppAmt" required min="0.01" max="${due}" step="any" inputmode="decimal" class="ltr" value="${due}">
      <label for="ppNote">ملاحظة</label><input type="text" id="ppNote" placeholder="مثلاً: تحويل بنكي">
      <div class="actions"><button class="btn lime" id="ppSave">سجّل</button><button type="button" class="btn line" id="ppCancel">إلغاء</button></div></form>`);
    $("ppCancel").onclick = closeSheet;
    $("ppf").onsubmit = async e => { e.preventDefault(); $("ppSave").disabled = true;
      try { await rpc("sys_purchase_pay", { p_id: id, p_amount: Number($("ppAmt").value), p_note: $("ppNote").value }); closeSheet(); toast("الدفعة اتسجّلت ✓"); reload(); }
      catch (err) { toast(opsErr(err)); $("ppSave").disabled = false; } };
  };
  if ($("pCancel")) $("pCancel").onclick = async () => { const r = await ask("تلغي الشراء ده ليه؟", "مثلاً: اتسجّل غلط"); if (!r) return;
    try { await rpc("sys_purchase_cancel", { p_id: id, p_reason: r }); toast("اتلغى"); reload(); } catch (e) { toast(opsErr(e)); } };
}

// «اتستلم»: with more than one warehouse the user picks; with one (or none yet) it goes straight in
async function receivePurchase(id, co, done) {
  let whs = []; try { whs = (await rpc("sys_purchase_refs", { p_company: co })).warehouses; } catch (e) { return toast(opsErr(e)); }
  const go = async wh => { try { const r = await rpc("sys_purchase_receive", { p_id: id, p_warehouse: wh || null });
    closeSheet(); toast(`اتستلم ✓ — ${r.items} صنف دخلوا «${r.warehouse_name}»`); done(); } catch (e) { toast(opsErr(e)); } };
  if (whs.length < 2) { if (confirm(`البضاعة وصلت؟ البنود هتدخل «${whs[0]?.name || "المخزن الرئيسي"}» ومينفعش ترجع في الخطوة دي.`)) go(whs[0]?.id); return; }
  sheet(`<h2>البضاعة دخلت أنهي مخزن؟</h2><div class="form"><select id="rcWh">${whs.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join("")}</select></div>
    <p class="hint">البنود هتتضاف للرصيد مرة واحدة ومينفعش ترجع في الخطوة دي.</p>
    <div class="actions"><button class="btn lime" id="rcOk">استلمت</button><button class="btn line" id="rcNo">إلغاء</button></div>`);
  $("rcNo").onclick = closeSheet; $("rcOk").onclick = () => { $("rcOk").disabled = true; go($("rcWh").value); };
}

let PO = null;
const poLine = l => Math.round((Number(l.qty) || 0) * (Number(l.unit_price) || 0) * 100) / 100;
const poCalc = () => { const sub = PO.lines.reduce((s, l) => s + poLine(l), 0); return { sub, total: sub + (Number(PO.head.shipping) || 0) }; };
async function editPurchase(id) {
  const v = $("view"); busy(v);
  try {
    if (id) {
      const d = await rpc("sys_purchase_get", { p_id: id }), p = d.purchase;
      if (!d.can_edit_lines) { location.hash = "#purchase/" + id; return; }
      PO = { id, co: p.company, number: p.number, head: { supplier_name: p.supplier_name, purchase_date: p.purchase_date, invoice_ref: p.invoice_ref || "",
        shipping: Number(p.shipping) || 0, notes: p.notes || "" }, lines: d.lines.map(l => ({ name: l.name, qty: Number(l.qty), unit_price: Number(l.unit_price) })) };
    } else {
      const co = coOf("purchasing", 2); if (!co) { v.innerHTML = `<div class="empty">صلاحيتك في المشتريات قراية بس</div>`; return; }
      PO = { id: null, co, head: { supplier_name: "", purchase_date: todayISO(), invoice_ref: "", shipping: 0, paid: 0, notes: "" }, lines: [{ name: "", qty: 1, unit_price: 0 }], received: false };
    }
    PO.refs = await rpc("sys_purchase_refs", { p_company: PO.co });
  } catch (e) { if (here("pnew", "pedit")) oops(v, e); return; }
  if (!here("pnew", "pedit")) return;
  renderPurchaseForm();
}
function renderPurchaseForm() {
  const v = $("view"), h = PO.head, c = poCalc(), cos = modCos("purchasing", 2);
  v.innerHTML = `<div class="detail">
    <div class="tabs2"><a href="${PO.id ? "#purchase/" + esc(PO.id) : "#purchases"}">← ${PO.id ? "رجوع" : "المشتريات"}</a></div>
    ${PO.ai ? `<div class="warn aidraft">${PO.ai.image ? `<img src="${esc(PO.ai.image)}" alt="الفاتورة">` : ""}<div><b>${PO.ai.from === "voice" ? "🎤 مسودة من الفويس" : "📷 مسودة من صورة الفاتورة"}</b>
      — راجع المورد والبنود والأسعار. مفيش حاجة اتحفظت لسه.${PO.ai.total != null && Math.abs(PO.ai.total - c.total) > 1 ? `<br>⚠ إجمالي الفاتورة <b>${money(PO.ai.total)} ج</b> والمحسوب هنا <b>${money(c.total)} ج</b> — شيّك.` : ""}</div></div>` : ""}
    <div class="card"><h2 style="margin:0">${PO.id ? "تعديل شراء <span class='ltr'>" + esc(PO.number) + "</span>" : "شراء جديد"}</h2>
      <div class="form">
        ${!PO.id && cos.length > 1 ? `<label for="poCo">الشركة</label><select id="poCo">${cos.map(x => `<option value="${esc(x.id)}" ${x.id === PO.co ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : ""}
        <label for="poSup">المورد *</label><input type="text" id="poSup" list="poSups" required maxlength="160" value="${esc(h.supplier_name)}" placeholder="اكتب الاسم — لو جديد هيتضاف لوحده">
        <datalist id="poSups">${PO.refs.suppliers.map(s => `<option value="${esc(s.name)}">`).join("")}</datalist>
        <div class="grid2"><div><label for="poDate">التاريخ</label><input type="date" id="poDate" value="${esc(h.purchase_date || "")}"></div>
          <div><label for="poInv">رقم فاتورة المورد</label><input type="text" id="poInv" class="ltr" value="${esc(h.invoice_ref)}"></div></div>
      </div></div>
    <div class="sec"><span>البنود</span><span>${PO.lines.length}</span></div>
    <datalist id="poItems">${PO.refs.items.map(i => `<option value="${esc(i.name)}">`).join("")}</datalist>
    <div id="poLines">${PO.lines.map((l, n) => `<div class="qitem" data-n="${n}">
      <div class="r1"><input data-k="name" list="poItems" value="${esc(l.name)}" dir="auto" placeholder="اسم الصنف — لو جديد هيتضاف للمخزن" aria-label="الصنف">
        <button class="x" data-del="${n}" aria-label="شيل">×</button></div>
      ${l.src ? `<small class="aisrc">${PO.ai?.from === "voice" ? "من الفويس" : "من الفاتورة"}: «${esc(l.src)}»${l.isNew ? " — مالقيتش صنف قريب، هيتضاف صنف جديد للمخزن (أو اختار من القايمة)" : ""}</small>` : ""}
      <div class="r2" style="grid-template-columns:1fr 1fr 1fr"><span><label>العدد</label><input data-k="qty" type="number" min="0.01" step="any" inputmode="decimal" class="ltr" value="${esc(l.qty)}"></span>
        <span><label>سعر الشراء</label><input data-k="unit_price" type="number" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(l.unit_price || "")}" placeholder="0"></span>
        <span style="text-align:left"><label>الإجمالي</label><span class="money" data-lt="${n}">${money(poLine(l))}</span></span></div></div>`).join("")}</div>
    <div class="actions"><button class="btn line" id="poAdd">+ بند</button></div>
    <div class="totals"><div><span>البنود</span><span class="money" id="poSub">${money(c.sub)}</span></div>
      <div><span>الشحن <input type="number" id="poShip" min="0" step="any" inputmode="decimal" class="ltr" value="${h.shipping || ""}" placeholder="0"></span><span class="money" id="poShipV">${money(h.shipping)}</span></div>
      <div class="t"><b>الإجمالي</b><span class="money" id="poTot">${money(c.total)} ج</span></div>
      ${PO.id ? "" : `<div><span>اتدفع دلوقتي <input type="number" id="poPaid" min="0" step="any" inputmode="decimal" class="ltr" value="${h.paid || ""}" placeholder="0"></span><span class="money" id="poDue">باقي ${money(c.total - (Number(h.paid) || 0))}</span></div>`}</div>
    <div class="form card">${PO.id ? "" : `<label class="check" style="margin-top:0"><input type="checkbox" id="poRecv" ${PO.received ? "checked" : ""}> البضاعة اتستلمت — دخّلها المخزن دلوقتي</label>`}
      <label for="poNotes">ملاحظات</label><textarea id="poNotes">${esc(h.notes)}</textarea></div>
    <div class="sticky-actions"><button class="btn lime" id="poSave">حفظ</button></div>
  </div>`;
  const read = () => { Object.assign(h, { supplier_name: $("poSup").value, purchase_date: $("poDate").value, invoice_ref: $("poInv").value,
      shipping: Number($("poShip").value) || 0, notes: $("poNotes").value });
    if (!PO.id) { h.paid = Number($("poPaid").value) || 0; PO.received = $("poRecv").checked; } };
  const upd = () => { read(); const t = poCalc();
    $("poSub").textContent = money(t.sub); $("poShipV").textContent = money(h.shipping); $("poTot").textContent = money(t.total) + " ج";
    if ($("poDue")) $("poDue").textContent = "باقي " + money(t.total - h.paid);
    PO.lines.forEach((l, n) => { const el = document.querySelector(`[data-lt="${n}"]`); if (el) el.textContent = money(poLine(l)); }); };
  document.querySelectorAll("#poLines .qitem").forEach(box => { const l = PO.lines[+box.dataset.n];
    box.querySelectorAll("[data-k]").forEach(inp => inp.addEventListener("input", () => { const k = inp.dataset.k;
      l[k] = k === "name" ? inp.value : inp.value === "" ? 0 : Number(inp.value);
      if (k === "name" && !l.unit_price) { const it = PO.refs.items.find(i => i.name.trim().toLowerCase() === inp.value.trim().toLowerCase());
        if (it && it.last_price != null) { l.unit_price = Number(it.last_price); box.querySelector('[data-k="unit_price"]').value = l.unit_price; } }
      upd(); })); });
  document.querySelectorAll("#poLines [data-del]").forEach(b => b.onclick = () => { read(); PO.lines.splice(+b.dataset.del, 1); renderPurchaseForm(); });
  ["poShip", "poPaid"].forEach(i => { if ($(i)) $(i).oninput = upd; });
  if ($("poCo")) $("poCo").onchange = async () => { read(); PO.co = $("poCo").value;
    try { PO.refs = await rpc("sys_purchase_refs", { p_company: PO.co }); } catch (e) { toast(opsErr(e)); } renderPurchaseForm(); };
  $("poAdd").onclick = () => { read(); PO.lines.push({ name: "", qty: 1, unit_price: 0 }); renderPurchaseForm();
    const all = document.querySelectorAll('#poLines [data-k="name"]'); all[all.length - 1]?.focus(); };
  $("poSave").onclick = async () => {
    read(); const lines = PO.lines.filter(l => String(l.name || "").trim());
    if (!h.supplier_name.trim()) { toast("اكتب اسم المورد"); $("poSup").focus(); return; }
    if (!lines.length) { toast("ضيف بند واحد على الأقل"); return; }
    const b = $("poSave"); b.disabled = true; b.textContent = "بيحفظ…";
    try {
      const r = await rpc("sys_purchase_save", { p_id: PO.id, p_company: PO.co, p_head: h,
        p_lines: lines.map(l => ({ name: l.name.trim(), qty: Number(l.qty), unit_price: Number(l.unit_price) || 0 })) });
      const wantRecv = !PO.id && PO.received, co = PO.co, ai = PO.ai; PO = null;
      if (ai?.image) { try { await rpc("sys_purchase_doc_add", { p_purchase: r.id, p_image: ai.image, p_ai_job: ai.job || null }); }
        catch { toast("الشراء اتحفظ بس صورة الفاتورة ما اتحفظتش"); } }
      history.replaceState(null, "", "#purchase/" + r.id); toast(`الشراء ${r.number} اتحفظ ✓`);
      await viewPurchase(r.id);
      if (wantRecv) receivePurchase(r.id, co, () => viewPurchase(r.id));
    } catch (e) { toast(opsErr(e)); b.disabled = false; b.textContent = "حفظ"; }
  };
}

// ================================================================ البيعة والتحصيل
const saleState = { q: "", filter: "" };
async function viewSales() {
  const v = $("view"), lv = salesLevel();
  v.innerHTML = `<div class="tabs2"><a href="#clients">${lv === 9 ? "عملائي" : "العملاء"}</a><a href="#quotes">العروض</a><a href="#sales" aria-current="true">البيعات</a></div>
    <div class="counters" id="sct"></div>
    <input type="search" class="search" id="sq" placeholder="رقم البيعة، العميل، الموبايل، رقم العرض" value="${esc(saleState.q)}">
    <div class="chips">${[["", "الكل"], ["due", "عليه تحصيل"], ["paid", "اتحصّل"], ["cancelled", "ملغي"]].map(([f, l]) =>
      `<button class="chip" data-sf="${f}" aria-pressed="${saleState.filter === f}">${l}</button>`).join("")}</div>
    <div id="slist"><div class="empty">بيحمّل…</div></div>`;
  const load = async () => {
    let res; try { res = await rpc("sys_sales_list", { p_q: saleState.q || null, p_filter: saleState.filter || null }); }
    catch (e) { if ($("slist")) $("slist").innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; return; }
    if (!$("slist")) return;
    const t = res.totals;
    $("sct").innerHTML = `<div class="counter"><b>${t.count}</b><small>بيعة</small></div><div class="counter"><b>${money(t.total)}</b><small>الإجمالي</small></div>
      <div class="counter"><b>${money(t.paid)}</b><small>اتحصّل</small></div><div class="counter red"><b>${money(t.due)}</b><small>الباقي</small></div>`;
    $("slist").innerHTML = res.rows.length ? `<div class="card">${res.rows.map(s => `<div class="qline" data-sale="${esc(s.id)}">
        <span><b class="ltr">${esc(s.number)}</b> · ${esc(s.client_name || "")}<small>${esc(fmt(s.created_at, { day: "numeric", month: "short" }))} · عرض <span class="ltr">${esc(s.quote_number || "—")}</span>${lv >= 3 ? " · " + esc(s.created_by_name || "") : ""}</small></span>
        <span style="text-align:left"><span class="money">${money(s.total)}</span><br>${s.status === "cancelled" ? `<span class="pill q-rejected">ملغية</span>`
          : Number(s.due) > 0 ? `<span class="pill d-rejected">باقي ${money(s.due)}</span>` : `<span class="pill q-accepted">اتحصّلت ✓</span>`}</span></div>`).join("")}</div>`
      : `<div class="empty">${saleState.q || saleState.filter ? "مفيش نتايج" : "لسه مفيش بيعات — البيعة بتتعمل من عرض سعر «اتقبل» (اضغط + واختار «بيعة»)"}</div>`;
    document.querySelectorAll("[data-sale]").forEach(a => a.onclick = () => { location.hash = "#sale/" + a.dataset.sale; });
  };
  $("sq").oninput = debounce(e => { saleState.q = e.target.value; load(); });
  document.querySelectorAll("[data-sf]").forEach(b => b.onclick = () => { saleState.filter = b.dataset.sf;
    document.querySelectorAll("[data-sf]").forEach(x => x.setAttribute("aria-pressed", x === b)); load(); });
  load();
}

async function makeSale(quoteId, label) {
  if (!confirm(`تحوّل العرض ${label || ""} لبيعة؟ العميل هيبقى «اتقفل ✓» والتحصيل هيتسجّل على البيعة.`)) return;
  try { const r = await rpc("sys_sale_from_quote", { p_quote: quoteId, p_notes: null });
    closeSheet(); toast(r.created ? `البيعة ${r.number} اتسجّلت ✓` : `العرض ده ليه بيعة ${r.number}`); location.hash = "#sale/" + r.id; }
  catch (e) { toast(opsErr(e)); }
}
// «+ بيعة»: a sale only comes out of an accepted quotation
async function pickQuoteForSale() {
  sheet(`<h2>بيعة من أنهي عرض؟</h2><p class="hint">البيعة بتتعمل من عرض سعر «اتقبل» بس — عرض واحد = بيعة واحدة.</p>
    <div id="sql"><div class="empty">بيحمّل…</div></div><div class="actions"><button class="btn line" id="sqClose">إلغاء</button></div>`);
  $("sqClose").onclick = closeSheet;
  try { const rows = await rpc("sys_sale_candidates");
    if (!$("sql")) return;
    $("sql").innerHTML = rows.map(q => `<div class="qline" data-cq="${esc(q.id)}" data-cn="${esc(q.quote_number || "")}"><span><b class="ltr">${esc(q.quote_number || "—")}</b> · ${esc(q.client_name || "")}<small>${fmtDay(q.quote_date)}</small></span>
      <span class="money">${money(q.total)}</span></div>`).join("") || `<div class="empty">مفيش عروض «اتقبل» من غير بيعة.<br>افتح العرض وعلّم «العميل وافق ✓» الأول.</div>`;
    document.querySelectorAll("[data-cq]").forEach(a => a.onclick = () => makeSale(a.dataset.cq, a.dataset.cn));
  } catch (e) { if ($("sql")) $("sql").innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; }
}
// the button on an accepted quotation (crm.js leaves an empty #saleBox there)
const renderQuoteBeforeOps = renderQuote;
renderQuote = function () {
  renderQuoteBeforeOps();
  const box = $("saleBox"), q = Q; if (!box || !q?.id) return;
  rpc("sys_sale_of_quote", { p_quote: q.id }).then(s => {
    if (!$("saleBox") || Q !== q) return;
    $("saleBox").innerHTML = s ? `<div class="actions"><button class="btn" id="qSale">افتح البيعة ${esc(s.number)} — ${s.status === "cancelled" ? "ملغية" : Number(s.total) - Number(s.paid) > 0 ? "باقي " + money(s.total - s.paid) : "اتحصّلت ✓"}</button></div>`
      : salesLevel() >= 2 ? `<div class="actions"><button class="btn lime" id="qSale">💰 حوّله لبيعة وابدأ التحصيل</button></div>` : "";
    if ($("qSale")) $("qSale").onclick = () => s ? (location.hash = "#sale/" + s.id) : makeSale(q.id, q.number);
  }).catch(() => {});
};

async function viewSale(id) {
  const v = $("view"); busy(v);
  let d; try { d = await rpc("sys_sale_get", { p_id: id }); } catch (e) { if (here("sale")) oops(v, e); return; }
  if (!here("sale")) return;
  const o = d.order, due = Number(o.due), reload = () => viewSale(id);
  v.innerHTML = `<div class="detail">
    <div class="tabs2"><a href="#sales">← البيعات</a>${o.lead_id ? `<a href="#lead/${esc(o.lead_id)}">العميل</a>` : ""}<a href="#quote/${esc(o.quotation_id)}">العرض</a></div>
    <div class="card"><div class="lead"><div class="top"><h2 style="margin:0">بيعة <span class="ltr">${esc(o.number)}</span></h2>
        <span class="pill ${o.status === "cancelled" ? "q-rejected" : due > 0 ? "d-pending" : "q-accepted"}">${o.status === "cancelled" ? "ملغية" : due > 0 ? "عليها تحصيل" : "اتحصّلت ✓"}</span></div></div>
      <div class="quick">${o.client_phone ? `<a href="tel:${esc(o.client_phone)}">☎ اتصال</a><a href="${waLink(o.client_phone)}" target="_blank" rel="noopener">✆ واتساب</a>` : ""}</div>
      <dl class="kv"><dt>العميل</dt><dd>${esc(o.client_name || "")}</dd><dt>عرض السعر</dt><dd class="ltr">${esc(o.quote_number || "—")}</dd>
        <dt>اتسجّلت</dt><dd>${esc(fmt(o.created_at, { day: "numeric", month: "short", year: "numeric" }))} · ${esc(o.created_by_name || "")}</dd>
        ${o.cancel_reason ? `<dt>سبب الإلغاء</dt><dd>${esc(o.cancel_reason)}</dd>` : ""}</dl>
      <div class="bar"><i style="width:${Number(o.total) > 0 ? Math.min(100, Math.round(Number(o.paid) / Number(o.total) * 100)) : 0}%"></i></div>
      <div class="totals" style="border:0;padding:0;margin:8px 0 0"><div><span>الإجمالي</span><span class="money">${money(o.total)} ج</span></div>
        <div><span>اتحصّل</span><span class="money">${money(o.paid)}</span></div>
        <div class="t"><b>الباقي</b><span class="money" style="color:${due > 0 ? "var(--red)" : "var(--lime-dark)"}">${money(due)} ج</span></div></div>
      ${d.can_pay && due > 0 ? `<div class="actions"><button class="btn lime" id="sPay">💵 سجّل تحصيل</button></div>` : ""}</div>
    <div class="sec"><span>التحصيلات</span><span>${d.payments.length}</span></div>
    <div class="card">${d.payments.map(p => `<div class="qline" style="cursor:default"><span>${esc(lbl(PAY, p.method))}${p.note ? " — " + esc(p.note) : ""}<small>${fmtDay(p.paid_on)} · ${esc(p.by_name || "")}</small></span>
      <span class="money" style="color:${Number(p.amount) < 0 ? "var(--red)" : "inherit"}">${money(p.amount)}</span></div>`).join("") || `<div class="hint">لسه مفيش تحصيل</div>`}</div>
    <div class="sec"><span>بنود العرض وقت البيع</span><span>${o.items.length}</span></div>
    <div class="card">${o.items.map(i => `<div class="qline" style="cursor:default"><span>${esc(i.name)}<small>${i.room ? esc(i.room) + " · " : ""}<span class="ltr">${money(i.qty)} × ${money(i.unit_price)}</span>${Number(i.discount_pct) ? " · خصم " + money(i.discount_pct) + "%" : ""}</small></span></div>`).join("")}</div>
    <div class="sec"><span>اتصرف من المخزن</span><span>${d.deliveries.length}</span></div>
    <div class="card">${d.deliveries.map(x => `<div class="qline" style="cursor:default"><span><b>${money(x.qty)}</b> ${esc(x.unit || "")} · ${esc(x.name)}<small>${esc(x.by_name || "")} · ${esc(ago(x.created_at))}</small></span>
        ${d.can_deliver ? `<button class="btn line sm" data-dret="${esc(x.id)}">رجّعه للمخزن</button>` : ""}</div>`).join("") || `<div class="hint">لسه ماتصرفش حاجة من المخزن على البيعة دي</div>`}
      ${d.can_deliver ? `<div class="actions"><button class="btn line" id="sDeliver">📦 صرف من المخزن</button></div>` : ""}</div>
    <div class="sec"><span>التركيب (بنفس موبايل العميل)</span><span>${d.installations.length}</span></div>
    <div class="card">${d.installations.map(s => `<div class="qline" data-inst="${esc(s.id)}"><span>${esc(s.customer_name || "")}<small>${fmtDay(s.scheduled_date)}${s.technician ? " · 👷 " + esc(s.technician) : ""}</small></span>
      <span class="pill i-${esc(s.status)}">${esc(lbl(I_ST, s.status))}</span></div>`).join("") || `<div class="hint">لسه مفيش تركيب متسجّل للعميل ده</div>`}
      ${d.can_install && o.status !== "cancelled" ? `<div class="actions"><button class="btn line" id="sInst">🔧 حدّد تركيب</button></div>` : ""}</div>
    ${d.can_fix || d.can_cancel ? `<div class="actions">${d.can_fix && Number(o.paid) > 0 ? `<button class="btn line" id="sFix">تصحيح تحصيل</button>` : ""}
      ${d.can_cancel ? `<button class="btn line" id="sCancel" style="color:var(--red)">إلغاء البيعة</button>` : ""}</div>` : ""}
  </div>`;
  document.querySelectorAll("[data-inst]").forEach(a => a.onclick = () => { location.hash = "#install/" + a.dataset.inst; });
  document.querySelectorAll("[data-dret]").forEach(b => b.onclick = async () => {
    if (!confirm("ترجّع ده للمخزن؟")) return; b.disabled = true;
    try { await rpc("sys_sale_deliver_return", { p_delivery: b.dataset.dret }); toast("رجع للمخزن ✓"); reload(); } catch (e) { toast(opsErr(e)); b.disabled = false; } });
  if ($("sDeliver")) $("sDeliver").onclick = () => {
    // one row per sale line; the stock item is guessed by the catalog link or the same name, the user fixes the rest
    const find = name => d.stock.find(x => x.name.trim().toLowerCase() === String(name || "").trim().toLowerCase());
    const rows = o.items.map(it => ({ label: `${it.name} × ${money(it.qty)}`, item: find(it.name)?.name || "", qty: d.deliveries.length ? "" : Number(it.qty) }));
    const row = (r, n) => `<div class="qitem" data-dn="${n}">${r.label ? `<small style="color:var(--muted)" dir="auto">${esc(r.label)}</small>` : ""}
      <div class="row" style="flex-wrap:nowrap;gap:6px;margin-top:4px"><input data-di list="dlItems" autocomplete="off" value="${esc(r.item)}" placeholder="الصنف في المخزن" style="flex:3">
      <input data-dq type="number" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(r.qty)}" placeholder="العدد" style="flex:1"></div></div>`;
    sheet(`<h2>صرف من المخزن — ${esc(o.number)}</h2><p class="hint">اختار الصنف اللي هيخرج من المخزن قدام كل بند. اللي تسيبه فاضي مش هيتخصم.</p>
      <datalist id="dlItems">${d.stock.filter(x => Number(x.quantity) > 0).map(x => `<option value="${esc(x.name)}">موجود ${money(x.quantity)}</option>`).join("")}</datalist>
      <div id="dlRows">${rows.map(row).join("")}</div>
      <div class="actions"><button class="btn line sm" id="dlMore">+ صنف تاني</button></div>
      <div class="actions"><button class="btn lime" id="dlSave">اخصم من المخزن</button><button class="btn line" id="dlCancel">إلغاء</button></div>`);
    $("dlCancel").onclick = closeSheet;
    $("dlMore").onclick = () => $("dlRows").insertAdjacentHTML("beforeend", row({ label: "", item: "", qty: "" }, "x"));
    $("dlSave").onclick = async () => {
      const lines = [], bad = [];
      document.querySelectorAll("#dlRows .qitem").forEach(b => { const nm = b.querySelector("[data-di]").value.trim(), qv = Number(b.querySelector("[data-dq]").value);
        if (!nm || !qv) return; const it = find(nm); if (it) lines.push({ item_id: it.id, qty: qv }); else bad.push(nm); });
      if (bad.length) return toast(`«${bad[0]}» مش في المخزن — اختاره من القايمة`);
      if (!lines.length) return toast("اختار صنف واحد على الأقل واكتب العدد");
      $("dlSave").disabled = true;
      try { const r = await rpc("sys_sale_deliver", { p_id: id, p_lines: lines, p_warehouse: null }); closeSheet(); toast(`اتخصم ${money(r.qty)} قطعة من المخزن ✓`); reload(); }
      catch (e) { toast(opsErr(e)); $("dlSave").disabled = false; }
    };
  };
  if ($("sInst")) $("sInst").onclick = () => openInstForm(null, null, { customer_name: o.client_name, phone: o.client_phone, notes: "بيعة " + o.number });
  const paySheet = fix => {
    let method = "cash";
    sheet(`<h2>${fix ? "تصحيح تحصيل" : "تحصيل من"} «${esc(o.client_name || "")}»</h2><form class="form" id="spf">
      <label for="spAmt">${fix ? `المبلغ اللي هيتشال من المتحصّل (المتحصّل ${money(o.paid)})` : `المبلغ (الباقي ${money(due)})`}</label>
      <input type="number" id="spAmt" required min="0.01" max="${fix ? o.paid : due}" step="any" inputmode="decimal" class="ltr" value="${fix ? "" : due}">
      ${fix ? "" : `<label>الطريقة</label><div class="row" id="spM">${PAY.map(([m, l]) => `<button type="button" class="chip" data-m="${m}" aria-pressed="${m === method}">${l}</button>`).join("")}</div>
      <label for="spDate">التاريخ</label><input type="date" id="spDate" value="${todayISO()}">`}
      <label for="spNote">ملاحظة${fix ? " (السبب) *" : ""}</label><input type="text" id="spNote" ${fix ? "required" : ""} placeholder="${fix ? "مثلاً: اتسجّل مبلغ غلط" : "مثلاً: مقدم 50%"}">
      <div class="actions"><button class="btn lime" id="spSave">سجّل</button><button type="button" class="btn line" id="spCancel">إلغاء</button></div></form>`);
    $("spCancel").onclick = closeSheet;
    document.querySelectorAll("#spM [data-m]").forEach(b => b.onclick = () => { method = b.dataset.m;
      document.querySelectorAll("#spM .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); });
    $("spf").onsubmit = async e => { e.preventDefault(); $("spSave").disabled = true; const a = Number($("spAmt").value);
      try { const r = await rpc("sys_sale_pay", { p_id: id, p_amount: fix ? -a : a, p_method: method, p_date: fix ? null : $("spDate").value || null, p_note: $("spNote").value });
        closeSheet(); toast(fix ? "اتصحّح ✓" : r.status === "paid" ? "اتحصّلت بالكامل ✓" : `اتسجّل ✓ — الباقي ${money(r.due)}`); reload(); }
      catch (err) { toast(opsErr(err)); $("spSave").disabled = false; } };
  };
  if ($("sPay")) $("sPay").onclick = () => paySheet(false);
  if ($("sFix")) $("sFix").onclick = () => paySheet(true);
  if ($("sCancel")) $("sCancel").onclick = async () => { const r = await ask("تلغي البيعة دي ليه؟", "التحصيلات المتسجّلة بتفضل في السجل"); if (!r) return;
    try { await rpc("sys_sale_cancel", { p_id: id, p_reason: r }); toast("البيعة اتلغت"); reload(); } catch (e) { toast(opsErr(e)); } };
}

// ================================================================ المخزن (أصناف السيستم — sys_items من 114)
let stockQ = "";
async function viewStock() {
  const v = $("view"), co = coOf("inventory"), canEd = lvlIn(co, "inventory") >= 2;
  const head = `<div class="tabs2"><a href="#stock" aria-current="true">الأصناف</a><a href="#counts">الجرد</a><a href="#moves">الحركات</a></div>
    <p class="hint" style="margin-top:0">مخزن واحد: بيزيد من استلام الشراء، وبيقل من بنود التركيب وصرف البيعة</p>` + coChips("inventory");
  busy(v, head);
  let rows; try { rows = await rpc("sys_items_list", { p_company: co, p_warehouse: null }); } catch (e) { if (here("stock")) oops(v, e, head); return; }
  if (!here("stock")) return;
  const low = rows.filter(r => r.low).length;
  v.innerHTML = head + `<div class="counters"><div class="counter"><b>${rows.length}</b><small>صنف</small></div>
      <div class="counter"><b>${money(rows.reduce((a, r) => a + Number(r.total_qty || 0), 0))}</b><small>قطعة</small></div>
      <div class="counter amber"><b>${rows.filter(r => !Number(r.total_qty)).length}</b><small>رصيده صفر</small></div>
      <div class="counter red"><b>${low}</b><small>تحت الحد الأدنى</small></div></div>
    <input type="search" class="search" id="stq" placeholder="دوّر بالاسم أو الكود" value="${esc(stockQ)}"><div id="stl"></div>`;
  wireCoChips("inventory", viewStock);
  const draw = () => { const q = stockQ.trim().toLowerCase();
    const list = rows.filter(r => !q || [r.name, r.code, r.category].some(x => String(x || "").toLowerCase().includes(q)));
    $("stl").innerHTML = list.length ? `<div class="card">${list.map(r => `<div class="qline" data-it="${esc(r.id)}">
        <span>${esc(r.name)}<small>${r.code ? `<span class="ltr">${esc(r.code)}</span> · ` : ""}${esc(r.category || "")}${r.min_qty != null ? ` · الحد الأدنى ${money(r.min_qty)}` : ""}</small></span>
        <span style="text-align:left"><span class="money">${money(r.total_qty)}</span> ${esc(r.unit || "")}${r.low ? `<br><span class="pill d-rejected">ناقص</span>` : ""}</span></div>`).join("")}</div>`
      : `<div class="empty">${q ? "مفيش نتايج" : "لسه مفيش أصناف" + (canEd ? " — اضغط + واختار «صنف مخزن»" : "")}</div>`;
    document.querySelectorAll("[data-it]").forEach(a => a.onclick = () => { location.hash = "#item/" + a.dataset.it; }); };
  $("stq").oninput = e => { stockQ = e.target.value; draw(); };
  draw();
}
function openItemForm(it, co) {
  co = co || coOf("inventory", 2); if (!co || lvlIn(co, "inventory") < 2) return toast("صلاحيتك في المخزون قراية بس");
  const cos = modCos("inventory", 2);
  sheet(`<h2>${it ? "تعديل صنف" : "صنف مخزن جديد"}</h2><form class="form" id="itf">
    ${!it && cos.length > 1 ? `<label for="itCo">الشركة</label><select id="itCo">${cos.map(x => `<option value="${esc(x.id)}" ${x.id === co ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : ""}
    <label for="itName">اسم الصنف *</label><input type="text" id="itName" required maxlength="160" value="${esc(it?.name || "")}">
    <div class="grid2"><div><label for="itCode">الكود</label><input type="text" id="itCode" class="ltr" value="${esc(it?.code || "")}"></div>
      <div><label for="itCat">التصنيف</label><input type="text" id="itCat" value="${esc(it?.category || "")}"></div>
      <div><label for="itUnit">الوحدة</label><input type="text" id="itUnit" value="${esc(it?.unit || "قطعة")}"></div>
      <div><label for="itMin">الحد الأدنى</label><input type="number" id="itMin" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(it?.min_qty ?? "")}"></div></div>
    <div class="actions"><button class="btn lime" id="itSave">${it ? "حفظ" : "إضافة"}</button><button type="button" class="btn line" id="itCancel">إلغاء</button></div></form>
    ${it ? `<div class="sec"><span>حركة يدوية (الرصيد ${money(it.total_qty)} ${esc(it.unit || "")})</span></div>
      <form class="form" id="mvf"><div class="row" id="mvK"><button type="button" class="chip" data-k="in" aria-pressed="true">وارد +</button><button type="button" class="chip" data-k="out" aria-pressed="false">صادر −</button></div>
      <select id="mvWh" class="hidden" style="margin-top:8px"></select>
      <div class="row" style="flex-wrap:nowrap;margin-top:8px"><input type="number" id="mvQty" required min="0.01" step="any" inputmode="decimal" class="ltr" placeholder="العدد" style="flex:1;min-width:0">
        <input type="text" id="mvNote" required placeholder="السبب (مثلاً: تالف / جرد)" style="flex:2;min-width:0"><button class="btn sm" id="mvBtn">سجّل</button></div>
      <p class="hint">الشراء والتركيب والبيعة بيحرّكوا الرصيد لوحدهم — دي للتصحيح بس، وبتتسجّل باسمك.</p></form>` : `<p class="hint">الرصيد بيبدأ صفر وبيزيد من استلام الشراء أو من «حركة يدوية» بعد ما تضيف الصنف.</p>`}`);
  if (it) {
    let kind = "in", whs = [];
    const whsReady = rpc("sys_warehouses_list", { p_company: co }).then(w => { whs = w.filter(x => x.active); if (!$("mvWh")) return;
      $("mvWh").innerHTML = whs.map(x => `<option value="${esc(x.id)}" ${x.name === "المخزن الرئيسي" ? "selected" : ""}>${esc(x.name)}</option>`).join("");
      $("mvWh").classList.toggle("hidden", whs.length < 2); }).catch(() => {});
    document.querySelectorAll("#mvK [data-k]").forEach(b => b.onclick = () => { kind = b.dataset.k; document.querySelectorAll("#mvK .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); });
    $("mvf").onsubmit = async e => { e.preventDefault(); $("mvBtn").disabled = true; await whsReady; // the list may still be on its way
      if (!whs.length) { $("mvBtn").disabled = false; return toast("مفيش مخزن متسجّل للشركة دي"); }
      try { const r = await rpc("sys_move", { p_company: co, p_item: it.id, p_warehouse: $("mvWh").value, p_kind: kind, p_qty: Number($("mvQty").value), p_ref: null, p_note: $("mvNote").value });
        closeSheet(); toast(`اتسجّل ✓ — الرصيد بقى ${money(r.qty_after)}`); route(); } catch (err) { toast(opsErr(err)); $("mvBtn").disabled = false; } };
  }
  $("itCancel").onclick = closeSheet; setTimeout(() => $("itName").focus(), 50);
  $("itf").onsubmit = async e => { e.preventDefault(); $("itSave").disabled = true;
    try { await rpc("sys_item_save", { p_company: $("itCo")?.value || co, p_id: it?.id || null, p_code: $("itCode").value, p_name: $("itName").value,
        p_category: $("itCat").value, p_unit: $("itUnit").value, p_min_qty: num($("itMin").value) });
      closeSheet(); toast(it ? "اتعدل ✓" : "الصنف اتضاف ✓"); if (location.hash === "#stock" || location.hash.startsWith("#item/")) route(); else location.hash = "#stock"; }
    catch (err) { toast(/duplicate key|sys_items_company_code_key/.test(err.message || "") ? "الكود ده مستخدم لصنف تاني" : opsErr(err)); $("itSave").disabled = false; } };
}

// ================================================================ المنتجات وأسعارها (الأدمن بس — نفس جدول products بتاع عروض الأسعار)
const prodState = { q: "", cat: "", off: false };
async function viewProducts() {
  const v = $("view"), head = `<div class="hello"><h2>المنتجات والأسعار</h2><p>الكتالوج اللي عروض الأسعار بتتسعّر منه — أي تعديل بيتسجّل باسمك</p></div>`;
  busy(v, head);
  let rows; try { rows = await rpc("sys_products_admin"); } catch (e) { if (here("products")) oops(v, e, head); return; }
  if (!here("products")) return;
  v.innerHTML = head + `<div class="actions" style="margin:0 0 10px"><button class="btn lime" id="prNew">+ منتج جديد</button></div>
    <input type="search" class="search" id="prq" placeholder="دوّر بالاسم، الكود، البراند" value="${esc(prodState.q)}">
    <div class="chips" id="prc"></div><div id="prl"></div>`;
  const draw = () => { const q = prodState.q.trim().toLowerCase();
    const pool = rows.filter(p => (prodState.off ? !p.active : true) && (!q || [p.name, p.code, p.brand, p.category].some(x => String(x || "").toLowerCase().includes(q))));
    const cats = [...new Set(pool.map(p => p.category || "Other"))].sort(); if (prodState.cat && !cats.includes(prodState.cat)) prodState.cat = "";
    $("prc").innerHTML = `<button class="chip" data-pc="" aria-pressed="${!prodState.cat}">الكل<b>${pool.length}</b></button>` +
      cats.map(c => `<button class="chip" data-pc="${esc(c)}" aria-pressed="${c === prodState.cat}" dir="auto">${esc(c)}</button>`).join("") +
      `<button class="chip" data-poff aria-pressed="${prodState.off}">الموقوفة بس<b>${rows.filter(p => !p.active).length}</b></button>`;
    document.querySelectorAll("[data-pc]").forEach(b => b.onclick = () => { prodState.cat = b.dataset.pc; draw(); });
    document.querySelector("[data-poff]").onclick = () => { prodState.off = !prodState.off; draw(); };
    const list = pool.filter(p => !prodState.cat || (p.category || "Other") === prodState.cat).slice(0, 400);
    $("prl").innerHTML = list.length ? `<div class="card">${list.map(p => `<div class="qline prow ${p.active ? "" : "off"}" data-pr="${esc(p.id)}">
        ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : `<span class="ph">📦</span>`}
        <span class="g" dir="auto">${esc(p.name)}<small>${p.code ? `<span class="ltr">${esc(p.code)}</span> · ` : ""}${esc(p.brand || "")}${p.active ? "" : " · موقوف"}</small></span>
        <span style="text-align:left;white-space:nowrap"><span class="money">${p.end_user_price != null ? money(p.end_user_price) : "—"}</span><small>ديلر <span class="ltr">${p.dealer_price != null ? money(p.dealer_price) : "—"}</span></small></span></div>`).join("")}</div>`
      : `<div class="empty">مفيش نتايج</div>`;
    document.querySelectorAll("[data-pr]").forEach(a => a.onclick = () => openProductForm(rows.find(p => p.id === a.dataset.pr), rows)); };
  $("prq").oninput = e => { prodState.q = e.target.value; draw(); };
  $("prNew").onclick = () => openProductForm(null, rows);
  draw();
}
function openProductForm(p, all) {
  const cats = [...new Set([...P_CATS, ...all.map(x => x.category).filter(Boolean)])], brands = [...new Set(all.map(x => (x.brand || "").trim()).filter(Boolean))].sort();
  let img = null; // a new picture (jpeg data: url) chosen in this form
  sheet(`<h2>${p ? "تعديل منتج" : "منتج جديد"}</h2><form class="form" id="pf">
    <label for="pfName">الاسم *</label><input type="text" id="pfName" required maxlength="200" dir="auto" value="${esc(p?.name || "")}">
    <div class="grid2"><div><label for="pfEu">سعر العميل (ج)</label><input type="number" id="pfEu" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(p?.end_user_price ?? "")}"></div>
      <div><label for="pfDl">سعر الديلر (ج)</label><input type="number" id="pfDl" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(p?.dealer_price ?? "")}"></div>
      <div><label for="pfCode">الكود</label><input type="text" id="pfCode" class="ltr" value="${esc(p?.code || "")}"></div>
      <div><label for="pfBrand">البراند</label><input type="text" id="pfBrand" list="pfBrands" value="${esc(p?.brand || "")}"><datalist id="pfBrands">${brands.map(b => `<option value="${esc(b)}">`).join("")}</datalist></div></div>
    <label for="pfCat">التصنيف</label><select id="pfCat">${cats.map(c => `<option ${c === (p?.category || "Other") ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
    <label for="pfDesc">الوصف</label><textarea id="pfDesc" dir="auto">${esc(p?.description || "")}</textarea>
    <label>الصورة</label><div class="row" style="align-items:center"><span id="pfImg">${p?.image_url ? `<img class="pthumb" src="${esc(p.image_url)}" alt="">` : `<span class="hint">مفيش صورة</span>`}</span>
      <label class="btn line sm">📷 ${p?.image_url ? "غيّر" : "ارفع"}<input type="file" accept="image/*" id="pfFile" hidden></label></div>
    <label class="check"><input type="checkbox" id="pfOn" ${!p || p.active ? "checked" : ""}> ظاهر في عروض الأسعار</label>
    ${p ? `<p class="hint">تغيير السعر بيأثر على العروض الجديدة بس — العروض اللي اتعملت قبل كده أسعارها زي ما هي.</p>` : ""}
    <div class="actions"><button class="btn lime" id="pfSave">${p ? "حفظ" : "إضافة"}</button><button type="button" class="btn line" id="pfCancel">إلغاء</button></div></form>`);
  $("pfCancel").onclick = closeSheet;
  $("pfFile").onchange = async e => { const f = e.target.files[0]; if (!f) return;
    try { img = await compress(f); $("pfImg").innerHTML = `<img class="pthumb" src="${img}" alt="">`; } catch { toast("الصورة دي مش مدعومة"); } };
  $("pf").onsubmit = async e => {
    e.preventDefault();
    const now = { name: $("pfName").value.trim(), end_user_price: num($("pfEu").value), dealer_price: num($("pfDl").value), code: $("pfCode").value.trim() || null,
      brand: $("pfBrand").value.trim() || null, category: $("pfCat").value, description: $("pfDesc").value.trim() || null, active: $("pfOn").checked };
    const eq = (a, b) => (a ?? null) === (b ?? null) || (typeof b === "number" && a != null && Number(a) === b);
    const data = p ? Object.fromEntries(Object.entries(now).filter(([k, val]) => !eq(k === "active" ? !!p.active : p[k], val))) : now;
    if (p && !Object.keys(data).length && !img) { closeSheet(); return; }
    $("pfSave").disabled = true;
    try {
      let id = p?.id;
      if (!p || Object.keys(data).length) id = await rpc("sys_product_save", { p_id: p?.id || null, p_data: data });
      if (img) {
        try { const path = `${id}.jpg`, up = await sb.storage.from(PRODUCT_BUCKET).upload(path, await dataUrlBlob(img), { contentType: "image/jpeg", upsert: true });
          if (up.error) throw up.error;
          await rpc("sys_product_save", { p_id: id, p_data: { image_url: sb.storage.from(PRODUCT_BUCKET).getPublicUrl(path).data.publicUrl + "?v=" + Date.now() } });
        } catch (er) { console.error(er); toast("المنتج اتحفظ بس الصورة ما اترفعتش"); }
      }
      products = null; // crm.js catalog cache: the quote picker reads the new prices
      closeSheet(); toast(p ? "اتعدل ✓" : "المنتج اتضاف ✓"); viewProducts();
    } catch (err) { toast(opsErr(err)); $("pfSave").disabled = false; }
  };
}

// app.js / crm.js may have drawn the screen before this file loaded: draw it again with the new routes
if (me && api) route();
