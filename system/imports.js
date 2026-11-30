// نظام AIX — «الاستيراد» (الأدمن + قايمة الفلوس): المورد الأجنبي، العملة، البنود، شحن المورد، الدفعات (بالعملة + المصري = سعر الصرف
// الفعلي)، المتبقي، المراحل، شحن وجمارك مصر، التكلفة الواصلة، و«استلام للمخزن». ومعاه: تكلفة الصنف (للمسموح بس) وملخص كارت الفلوس.
// Data: sys_imports_* / sys_item_costs / sys_item_cost_set / sys_money_overview (migration 125).
"use strict";

const IM_STAGES = [["ordered", "اتطلب"], ["partly_paid", "اتدفع جزء"], ["shipped", "اتشحن"], ["customs", "جمارك"], ["arrived", "وصل"], ["received", "اتستلم ✓"], ["cancelled", "اتلغى"]];
const imCan = () => !!(me?.is_admin || window.lastBal || (() => { try { return localStorage.getItem("aix.fin." + me?.email); } catch { return null; } })());
const fx = (n, cur) => n == null ? "مش موجود" : `${money(n)} ${cur || ""}`.trim();
const egp = n => n == null ? "مش موجود" : money(n) + " ج";
Object.assign(OPS_ERR, { "import not found": "الاستيراد مش موجود", "import is cancelled": "الاستيراد ده ملغي", "bad stage": "مرحلة مش معروفة",
  "amount must be zero or more": "المبلغ لازم يكون صفر أو أكتر" });

// ---------------------------------------------------------------- router + «المزيد»
const routeBeforeIm = route;
route = function () {
  const [r, arg] = (location.hash.slice(1) || "dash").split("/");
  if (!["imports", "import", "imnew", "imedit"].includes(r)) return routeBeforeIm();
  if (typeof endStage === "function") endStage();
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === "more" ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); $("fab").classList.add("hidden");
  if (r === "import" && arg) return viewImport(arg);
  if (r === "imnew") return editImport(null);
  if (r === "imedit" && arg) return editImport(arg);
  return viewImports();
};
const moreBeforeIm = moreItems;
moreItems = function () { const it = moreBeforeIm(); if (imCan()) it.splice(Math.min(3, it.length), 0, ["🚢", "الاستيراد", "imports", "الصين وغيرها — التكلفة الواصلة"]); return it; };
const imHere = r => (location.hash.slice(1) || "").split("/")[0] === r;

// ---------------------------------------------------------------- list
let imFilter = "open";
async function viewImports() {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let rows; try { rows = await rpc("sys_imports_list", { p_filter: imFilter }); } catch (e) { if (imHere("imports")) v.innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; return; }
  if (!imHere("imports")) return;
  v.innerHTML = `<div class="hello"><h2>🚢 الاستيراد</h2><p>المبالغ بالعملة، والمصري من الدفعات الفعلية</p></div>
    <div class="actions" style="margin:0 0 10px"><button class="btn lime" id="imNew">+ استيراد جديد</button></div>
    <div class="chips">${[["open", "مفتوح"], ["received", "اتستلم"], ["cancelled", "ملغي"], ["all", "الكل"]].map(([k, l]) => `<button class="chip" data-f="${k}" aria-pressed="${imFilter === k}">${l}</button>`).join("")}</div>
    ${rows.length ? `<div class="card">${rows.map(i => `<div class="qline" data-im="${esc(i.id)}"><span><b class="ltr">${esc(i.number)}</b> · ${esc(i.supplier_name || "مورد: مش موجود")}
        <small>${fmtDay(i.order_date)} · ${i.lines} بند${i.ref ? ` · <span class="ltr">${esc(i.ref)}</span>` : ""}</small></span>
      <span style="text-align:left"><span class="money">${fx(i.total_fx, i.currency)}</span><br><span class="pill ${i.stage === "received" ? "q-accepted" : i.stage === "cancelled" ? "q-rejected" : "d-pending"}">${esc(lbl(IM_STAGES, i.stage))}</span>
        ${Number(i.due_fx) > 0 && i.stage !== "cancelled" ? ` <span class="pill d-rejected">باقي ${fx(i.due_fx, i.currency)}</span>` : ""}</span></div>`).join("")}</div>`
      : `<div class="empty">مفيش استيراد هنا</div>`}`;
  $("imNew").onclick = () => { location.hash = "#imnew"; };
  v.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { imFilter = b.dataset.f; viewImports(); });
  v.querySelectorAll("[data-im]").forEach(a => a.onclick = () => { location.hash = "#import/" + a.dataset.im; });
}

// ---------------------------------------------------------------- one import
async function viewImport(id) {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let d; try { d = await rpc("sys_import_get", { p_id: id }); } catch (e) { if (imHere("import")) v.innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; return; }
  if (!imHere("import")) return;
  const i = d.import, cur = i.currency, open = !["received", "cancelled"].includes(i.stage), reload = () => viewImport(id);
  const step = IM_STAGES.slice(0, 5);
  v.innerHTML = `<div class="detail"><div class="tabs2"><a href="#imports">← الاستيراد</a></div>
    <div class="card"><div class="lead"><div class="top"><h2 style="margin:0"><span class="ltr">${esc(i.number)}</span> · ${esc(i.supplier_name || "المورد مش موجود")}</h2>
      <span class="pill ${i.stage === "received" ? "q-accepted" : i.stage === "cancelled" ? "q-rejected" : "d-pending"}">${esc(lbl(IM_STAGES, i.stage))}</span></div></div>
      <dl class="kv"><dt>العملة</dt><dd class="ltr">${esc(cur)}</dd><dt>تاريخ الطلب</dt><dd>${fmtDay(i.order_date)}</dd>${i.ref ? `<dt>المرجع</dt><dd class="ltr">${esc(i.ref)}</dd>` : ""}
        ${i.received_at ? `<dt>اتستلم</dt><dd>${esc(fmt(i.received_at, { day: "numeric", month: "short" }))} · «${esc(i.warehouse_name || "")}»</dd>` : ""}
        ${i.notes ? `<dt>ملاحظات</dt><dd style="white-space:pre-wrap">${esc(i.notes)}</dd>` : ""}</dl>
      ${open ? `<div class="stages">${step.map(([k, l]) => `<button type="button" class="chip" data-st="${k}" aria-pressed="${i.stage === k}">${l}</button>`).join("")}</div>` : ""}</div>
    <div class="sec"><span>البنود</span><span>${d.lines.length}</span></div>
    <div class="card">${d.lines.map(l => `<div class="qline" style="cursor:default"><span dir="auto">${esc(l.name)}
        <small><span class="ltr">${money(l.qty)} × ${money(l.unit_price)} ${esc(cur)}</span> · ${l.item_name ? "🔗 " + esc(l.item_name) : "مش مربوط بصنف"}</small></span>
      <span style="text-align:left"><span class="money">${fx(l.line_fx, cur)}</span><small>الواصل/قطعة ${egp(l.landed_unit_egp)}</small></span></div>`).join("")}</div>
    <div class="totals"><div><span>البنود</span><span class="money">${fx(i.goods_fx, cur)}</span></div>
      <div><span>شحن المورد</span><span class="money">${fx(i.supplier_shipping, cur)}</span></div>
      <div class="t"><b>الإجمالي</b><span class="money">${fx(i.total_fx, cur)}</span></div>
      <div><span>اتدفع</span><span class="money">${fx(i.paid_fx, cur)}${Number(i.paid_egp) ? ` = ${egp(i.paid_egp)}` : ""}</span></div>
      <div><b>الباقي للمورد</b><span class="money" style="color:${Number(i.due_fx) > 0 ? "var(--red)" : "var(--lime-dark)"}">${fx(i.due_fx, cur)}${i.due_egp != null ? ` ≈ ${egp(i.due_egp)}` : ""}</span></div>
      <div><span>سعر الصرف الفعلي</span><span class="money">${i.rate == null ? "مش موجود" : money(i.rate) + " ج / " + esc(cur)}</span></div>
      <div><span>شحن مصر + جمارك + مصاريف</span><span class="money">${egp(i.egypt_costs)}</span></div>
      <div class="t"><b>التكلفة الواصلة</b><span class="money">${egp(i.landed_egp)}</span></div></div>
    ${i.rate == null ? `<div class="warn">التكلفة الواصلة مش موجودة لسه: محتاجة دفعة واحدة على الأقل مكتوب معاها المبلغ بالمصري (عشان سعر الصرف الفعلي).</div>` : ""}
    <div class="sec"><span>الدفعات</span><span>${d.payments.length}</span></div>
    <div class="card">${d.payments.map(p => `<div class="qline" style="cursor:default"><span>${esc(fmtDay(p.paid_on))}${p.note ? " — " + esc(p.note) : ""}<small>${esc(p.by_name || "")}${p.rate ? " · سعر " + money(p.rate) : ""}</small></span>
      <span style="text-align:left"><span class="money">${fx(p.amount_fx, cur)}</span><small>${p.amount_egp == null ? "بالمصري: مش موجود" : egp(p.amount_egp)}</small></span></div>`).join("") || `<div class="hint">لسه مفيش دفعات</div>`}</div>
    ${i.stage !== "cancelled" ? `<div class="actions">${Number(i.due_fx) > 0 ? `<button class="btn" id="imPay">💵 سجّل دفعة</button>` : ""}<button class="btn line" id="imEdit">✎ تعديل${i.received_at ? " (مصاريف مصر)" : ""}</button></div>
      ${open ? `<div class="actions"><button class="btn lime" id="imRecv">📦 استلام للمخزن</button><button class="btn line" id="imCancel" style="color:var(--red)">إلغاء</button></div>
        <p class="hint">الاستلام بيدخّل كل البنود المخزن مرة واحدة. البند المش مربوط بيعمل صنف جديد بنفس الاسم. ولو سعر الصرف معروف، تكلفة الصنف بتبقى متوسط مرجّح مع الموجود.</p>` : ""}` : ""}
  </div>`;
  v.querySelectorAll("[data-st]").forEach(b => b.onclick = async () => { if (b.dataset.st === i.stage) return;
    try { await rpc("sys_import_stage", { p_id: id, p_stage: b.dataset.st }); toast("المرحلة: " + lbl(IM_STAGES, b.dataset.st)); reload(); } catch (e) { toast(opsErr(e)); } });
  if ($("imEdit")) $("imEdit").onclick = () => { location.hash = "#imedit/" + id; };
  if ($("imCancel")) $("imCancel").onclick = async () => { if (!confirm("تلغي الاستيراد ده؟")) return;
    try { await rpc("sys_import_stage", { p_id: id, p_stage: "cancelled" }); toast("اتلغى"); reload(); } catch (e) { toast(opsErr(e)); } };
  if ($("imRecv")) $("imRecv").onclick = async () => {
    if (!confirm(`البضاعة وصلت المخزن؟ ${d.lines.length} بند هيدخلوا المخزن${i.rate == null ? " — والتكلفة مش هتتحسب لأن سعر الصرف مش موجود" : ""}.`)) return;
    try { const r = await rpc("sys_import_receive", { p_id: id, p_warehouse: null }); toast(`اتستلم ✓ — ${r.items} صنف${r.costed ? " والتكلفة اتحدّثت" : ""}`); reload(); } catch (e) { toast(opsErr(e)); } };
  if ($("imPay")) $("imPay").onclick = () => {
    sheet(`<h2>دفعة على ${esc(i.number)}</h2><form class="form" id="ipF">
      <label for="ipFx">المبلغ بالـ ${esc(cur)} * (الباقي ${money(i.due_fx)})</label><input type="number" id="ipFx" required min="0.01" step="any" inputmode="decimal" class="ltr" value="${esc(i.due_fx)}">
      <label for="ipEg">اتدفع كام بالمصري فعلاً؟</label><input type="number" id="ipEg" min="0" step="any" inputmode="decimal" class="ltr" placeholder="لو مش معروف سيبه فاضي">
      <p class="hint" id="ipR"></p>
      <div class="grid2"><div><label for="ipD">التاريخ</label><input type="date" id="ipD" value="${todayISO()}"></div><div><label for="ipN">ملاحظة</label><input type="text" id="ipN"></div></div>
      <div class="actions"><button class="btn lime" id="ipS">سجّل</button><button type="button" class="btn line" id="ipX">إلغاء</button></div></form>`);
    const rate = () => { const a = Number($("ipFx").value), b = Number($("ipEg").value); $("ipR").textContent = a > 0 && b > 0 ? `سعر الصرف = ${money(b / a)} ج لكل ${cur}` : ""; };
    $("ipFx").oninput = rate; $("ipEg").oninput = rate; $("ipX").onclick = closeSheet;
    $("ipF").onsubmit = async e => { e.preventDefault(); $("ipS").disabled = true;
      try { await rpc("sys_import_pay", { p_id: id, p_amount_fx: Number($("ipFx").value), p_amount_egp: $("ipEg").value === "" ? null : Number($("ipEg").value),
          p_date: $("ipD").value || null, p_note: $("ipN").value }); closeSheet(); toast("الدفعة اتسجّلت ✓"); reload(); }
      catch (err) { toast(opsErr(err)); $("ipS").disabled = false; } };
  };
}

// ---------------------------------------------------------------- add / edit
async function editImport(id) {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let d = null, items = [];
  try { if (id) { d = await rpc("sys_import_get", { p_id: id }); items = d.items; } else items = (await rpc("sys_items_list", { p_company: "aix", p_warehouse: null })).map(x => ({ id: x.id, name: x.name })); }
  catch (e) { v.innerHTML = `<div class="empty">${esc(opsErr(e))}</div>`; return; }
  if (!imHere(id ? "imedit" : "imnew")) return;
  const i = d?.import || { currency: "RMB", order_date: todayISO(), supplier_shipping: 0, egypt_shipping: 0, customs: 0, other_costs: 0 }, locked = !!i.received_at;
  let lines = d ? d.lines.map(l => ({ name: l.name, qty: l.qty, unit_price: l.unit_price, item: l.item_name || "" })) : [{ name: "", qty: 1, unit_price: 0, item: "" }];
  const draw = () => {
    v.innerHTML = `<div class="detail"><div class="tabs2"><a href="${id ? "#import/" + esc(id) : "#imports"}">← رجوع</a></div>
      <div class="card"><h2 style="margin:0">${id ? "تعديل " + esc(i.number) : "استيراد جديد"}</h2><div class="form">
        <label for="iS">المورد</label><input type="text" id="iS" value="${esc(i.supplier_name || "")}" placeholder="لو مش معروف سيبه فاضي">
        <div class="grid2"><div><label for="iC">العملة</label><input type="text" id="iC" class="ltr" maxlength="3" value="${esc(i.currency)}" ${locked ? "disabled" : ""}></div>
          <div><label for="iD">تاريخ الطلب</label><input type="date" id="iD" value="${esc(i.order_date || "")}"></div>
          <div><label for="iR">المرجع</label><input type="text" id="iR" class="ltr" value="${esc(i.ref || "")}"></div>
          <div><label for="iSS">شحن المورد (${esc(i.currency)})</label><input type="number" id="iSS" min="0" step="any" class="ltr" value="${esc(i.supplier_shipping)}" ${locked ? "disabled" : ""}></div>
          <div><label for="iES">شحن مصر (ج)</label><input type="number" id="iES" min="0" step="any" class="ltr" value="${esc(i.egypt_shipping)}"></div>
          <div><label for="iCu">جمارك (ج)</label><input type="number" id="iCu" min="0" step="any" class="ltr" value="${esc(i.customs)}"></div>
          <div><label for="iO">مصاريف تانية (ج)</label><input type="number" id="iO" min="0" step="any" class="ltr" value="${esc(i.other_costs)}"></div></div>
        <label for="iN">ملاحظات</label><textarea id="iN">${esc(i.notes || "")}</textarea></div></div>
      <div class="sec"><span>البنود ${locked ? "(اتستلمت — مقفولة)" : ""}</span><span>${lines.length}</span></div>
      <datalist id="iItems">${items.map(x => `<option value="${esc(x.name)}">`).join("")}</datalist>
      <div id="iL">${lines.map((l, n) => `<div class="qitem" data-n="${n}"><div class="r1"><input data-k="name" value="${esc(l.name)}" dir="auto" placeholder="البند كما في الفاتورة" ${locked ? "disabled" : ""}>
          ${locked ? "" : `<button class="x" data-del="${n}" aria-label="شيل">×</button>`}</div>
        <div class="r2" style="grid-template-columns:1fr 1fr 1.4fr"><span><label>العدد</label><input data-k="qty" type="number" min="0.01" step="any" class="ltr" value="${esc(l.qty)}" ${locked ? "disabled" : ""}></span>
          <span><label>السعر (${esc(i.currency)})</label><input data-k="unit_price" type="number" min="0" step="any" class="ltr" value="${esc(l.unit_price)}" ${locked ? "disabled" : ""}></span>
          <span><label>صنف المخزن (اختياري)</label><input data-k="item" list="iItems" value="${esc(l.item)}" placeholder="—" ${locked ? "disabled" : ""}></span></div></div>`).join("")}</div>
      ${locked ? "" : `<div class="actions"><button class="btn line" id="iAdd">+ بند</button></div>`}
      <div class="sticky-actions"><button class="btn lime" id="iSave">حفظ</button></div></div>`;
    const read = () => { lines = [...document.querySelectorAll("#iL .qitem")].map(q => ({ name: q.querySelector('[data-k="name"]').value, qty: q.querySelector('[data-k="qty"]').value,
      unit_price: q.querySelector('[data-k="unit_price"]').value, item: q.querySelector('[data-k="item"]').value })); };
    if ($("iAdd")) $("iAdd").onclick = () => { read(); lines.push({ name: "", qty: 1, unit_price: 0, item: "" }); draw(); };
    document.querySelectorAll("#iL [data-del]").forEach(b => b.onclick = () => { read(); lines.splice(+b.dataset.del, 1); draw(); });
    $("iSave").onclick = async () => {
      read();
      const bad = lines.find(l => l.item.trim() && !items.some(x => x.name === l.item.trim())); if (bad) return toast(`«${bad.item}» مش صنف في المخزن — اختاره من القايمة أو سيبه فاضي`);
      const head = { supplier_name: $("iS").value, currency: $("iC").value, order_date: $("iD").value, ref: $("iR").value, supplier_shipping: $("iSS").value,
        egypt_shipping: $("iES").value, customs: $("iCu").value, other_costs: $("iO").value, notes: $("iN").value };
      $("iSave").disabled = true;
      try { const r = await rpc("sys_import_save", { p_id: id, p_head: head, p_lines: locked ? null : lines.filter(l => l.name.trim()).map(l => ({ name: l.name.trim(), qty: Number(l.qty),
          unit_price: Number(l.unit_price) || 0, item_id: items.find(x => x.name === l.item.trim())?.id || null })) });
        toast(`${r.number} اتحفظ ✓`); location.hash = "#import/" + r.id; }
      catch (e) { toast(opsErr(e)); $("iSave").disabled = false; }
    };
  };
  draw();
}

// ---------------------------------------------------------------- item cost on the item page (allowed people only)
if (typeof viewItem === "function") {
  const viewItemBeforeIm = viewItem;
  viewItem = async function (id) {
    await viewItemBeforeIm(id);
    if (!imCan() || !imHere("item")) return;
    let costs; try { costs = await rpc("sys_item_costs", { p_company: "aix" }); } catch { return; }
    const kv = $("view").querySelector(".kv"); if (!kv || !imHere("item")) return;
    const c = costs[id];
    kv.insertAdjacentHTML("beforeend", `<dt>التكلفة 🔒</dt><dd><b class="money">${c == null ? "مش موجود" : money(c) + " ج"}</b> <button type="button" class="btn line sm" id="cEd">✎</button></dd>`);
    $("cEd").onclick = () => { sheet(`<h2>تكلفة القطعة</h2><form class="form" id="cF"><label for="cV">بالمصري (فاضي = مش معروفة)</label>
      <input type="number" id="cV" min="0" step="any" inputmode="decimal" class="ltr" value="${esc(c ?? "")}"><p class="hint">بتظهر للأدمن وقايمة الفلوس بس.</p>
      <div class="actions"><button class="btn lime" id="cS">حفظ</button><button type="button" class="btn line" id="cX">إلغاء</button></div></form>`);
      $("cX").onclick = closeSheet;
      $("cF").onsubmit = async e => { e.preventDefault(); try { await rpc("sys_item_cost_set", { p_item: id, p_cost: $("cV").value === "" ? null : Number($("cV").value) }); closeSheet(); toast("اتحفظ ✓"); viewItem(id); } catch (err) { toast(opsErr(err)); } }; };
  };
}

// ---------------------------------------------------------------- money card: cash + live stock value + goods on the way − what we owe = total
const loadMoneyBeforeIm = loadMoney;
loadMoney = async function () {
  await loadMoneyBeforeIm();
  const card = $("moneyCard")?.querySelector(".money"); if (!card) return;
  let o; try { o = await rpc("sys_money_overview"); } catch { return; }
  if (!$("moneyCard")) return;
  const owe = Number(o.due_imports_egp) + Number(o.due_local_egp);
  card.querySelector(".dh")?.insertAdjacentHTML("afterend", `<div class="mtot">
    <div><span>💵 الكاش</span><b class="money">${money(o.cash)} ج</b></div>
    <div><span>📦 المخزون (بالتكلفة، لايف)<small>${o.stock_items_no_cost ? `${o.stock_items_no_cost} صنف عنده رصيد ومن غير تكلفة` : "كل الأصناف ليها تكلفة"}</small></span><b class="money">${money(o.stock_value)} ج</b></div>
    <div><span>🚢 بضاعة في الطريق${o.unknown_rate.length ? `<small>+ ${o.unknown_rate.map(u => `${esc(u.number)}: ${money(u.total_fx)} ${esc(u.currency)} (سعر الصرف مش موجود)`).join("، ")}</small>` : ""}</span><b class="money">${money(o.transit_egp)} ج</b></div>
    <div><span>🧾 للموردين علينا<small>استيراد ${money(o.due_imports_egp)} + محلي ${money(o.due_local_egp)}${o.unknown_rate.length ? ` + ${o.unknown_rate.map(u => `${money(u.due_fx)} ${esc(u.currency)}`).join("، ")}` : ""}</small></span><b class="money" style="color:var(--red)">−${money(owe)} ج</b></div>
    <div class="t"><span><b>التوتال</b></span><b class="money">${money(o.total)} ج</b></div>
    ${o.manual_stock_row != null ? `<p class="hint">الصف اليدوي «قيمة المخزون (بالتكلفة)» = ${money(o.manual_stock_row)} ج مش داخل في الكاش ولا التوتال — المخزون بيتحسب لايف من الأرصدة × التكلفة.</p>` : ""}</div>`);
  card.querySelectorAll("[data-acc]").forEach(r => { if (r.textContent.includes("قيمة المخزون (بالتكلفة)")) r.classList.add("manual"); });
  // the old line under the accounts adds up every row (the manual one too): say so, the real figure is «التوتال» above
  const sum = [...card.querySelectorAll(".qline")].find(r => !r.dataset.acc && r.textContent.includes("الإجمالي"));
  if (sum && o.manual_stock_row != null) sum.querySelector("b").textContent = "مجموع الصفوف (شامل الصف اليدوي)";
  if (typeof saveHome === "function") setTimeout(saveHome, 300);
};
