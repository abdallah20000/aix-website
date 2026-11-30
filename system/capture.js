// نظام AIX — 🎤 سجّل بالصوت / 📷 صورة لأي حد: «الصورة دي لـ…» (شراء، مصروف/إيراد، عميل، حركة مخزن، تركيب، مهمة، ملحوظة)
// → صوّر دلوقتي أو من صور الموبايل (صور أو PDF، أكتر من ملف) → Gemini يستخرج حسب النوع وينبّه لو الصورة مش منه → مسودة للمراجعة.
// Data: sys_ai_targets / sys_ai_capture / sys_ai_result (migrations 122 + 124). Nothing is saved before the user presses save.
// Reuses ai.js (aiErr, matchName, shrinkPhoto, toWav16k, b64Of, moneyForm, draftTask, aiDraft) and ops.js (openInstForm, coOf, modCos).
"use strict";

const CAP_T = { purchase: ["🛒", "شراء من مورد"], money: ["💵", "مصروف / إيراد"], client: ["👤", "عميل"], stock: ["📦", "حركة مخزن"],
  install: ["🔧", "تركيب"], task: ["☑", "مهمة"], note: ["📝", "ملحوظة"] };
let capTargets = null;
const capT = async () => { if (!capTargets || capTargets.for !== me?.email) { capTargets = await rpc("sys_ai_targets"); capTargets.for = me?.email; } return capTargets; };

// ---------------------------------------------------------------- step 1: what is it for
async function openCapture(mode, target) {
  let t; try { t = await capT(); } catch (e) { return toast(aiErr(e)); }
  if (!t.targets.length) return toast("مالكش صلاحية تسجّل حاجة لسه — كلّم عبدالله");
  if (target && (t.targets.includes(target) || target === "auto")) return capSource(mode, target);
  sheet(`<h2>${mode === "photo" ? "📷 الصورة دي لـ…" : "🎤 الفويس ده عن…"}</h2>
    <div class="capgrid">${mode === "voice" ? `<button type="button" data-t="auto" class="auto"><span>🤖</span><b>افهم من كلامي</b></button>` : ""}
      ${t.targets.map(k => `<button type="button" data-t="${k}"><span>${CAP_T[k][0]}</span><b>${CAP_T[k][1]}</b></button>`).join("")}</div>
    ${t.ready ? "" : `<div class="warn">لسه مفيش مفتاح Gemini على السيرفر — هتقدر تختار، بس القراية مش هتشتغل.</div>`}
    <div class="actions"><button class="btn line" id="capX">إلغاء</button></div>`);
  $("capX").onclick = closeSheet;
  document.querySelectorAll(".capgrid [data-t]").forEach(b => b.onclick = () => capSource(mode, b.dataset.t));
}

// ---------------------------------------------------------------- step 2: camera / gallery, or the recorder
function capSource(mode, target) {
  if (mode === "voice") return capRecord(target);
  sheet(`<h2>${CAP_T[target][0]} ${CAP_T[target][1]}</h2>
    <div class="capsrc"><button type="button" id="capCam"><span>📷</span><b>صوّر دلوقتي</b><small>الكاميرا الخلفية</small></button>
      <button type="button" id="capLib"><span>🖼</span><b>من صور الموبايل</b><small>صور أو PDF — أكتر من ملف (لحد 6)</small></button></div>
    <div class="actions"><button class="btn line" id="capBack">رجوع</button></div>`);
  $("capBack").onclick = () => openCapture("photo");
  $("capCam").onclick = () => capPick(target, true);
  $("capLib").onclick = () => capPick(target, false);
}
// the input lives in the page while the picker is open (iPhone does not always report files of a detached input)
function capPick(target, camera) {
  const inp = document.createElement("input"); inp.type = "file"; inp.hidden = true;
  if (camera) { inp.accept = "image/*"; inp.setAttribute("capture", "environment"); } else { inp.accept = "image/*,application/pdf"; inp.multiple = true; }
  document.body.appendChild(inp);
  inp.onchange = async () => { const fs = [...inp.files]; inp.remove(); if (!fs.length) return;
    if (fs.length > 6) toast("أول 6 ملفات بس");
    try { capPhotos(target, await capRead(fs.slice(0, 6))); } catch (e) { toast(aiErr(e)); } };
  inp.click();
}
async function capRead(files) {
  const out = [];
  for (const f of files) {
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
      if (f.size > 4.5e6) throw new Error("file too big");
      out.push({ mime: "application/pdf", data: await b64Of(f), name: f.name });
    } else { const url = await shrinkPhoto(f); out.push({ mime: "image/jpeg", data: url.split(",")[1], url, name: f.name }); }
  }
  return out;
}

// ---------------------------------------------------------------- the round trip (same polling as ai.js)
async function capRun(mode, target, files, label) {
  aiCancel = false;
  sheet(`<div class="aiwait"><div class="spin"></div><b>${esc(label)}</b><p class="hint">Gemini بيقرا… ده بياخد ثواني</p><button class="btn line" id="aiStop">إلغاء</button></div>`);
  $("aiStop").onclick = () => { aiCancel = true; closeSheet(); };
  const s = await rpc("sys_ai_capture", { p_mode: mode, p_target: target, p_files: files.map(f => ({ mime: f.mime, data: f.data })) });
  const t0 = Date.now();
  for (;;) {
    await sleep(1500);
    if (aiCancel) throw new Error("cancelled");
    const r = await rpc("sys_ai_result", { p_job: s.job });
    if (r.status === "done") return { job: s.job, x: r.result || {}, left: s.left_today };
    if (r.status === "error") throw new Error(r.error || "error");
    if (Date.now() - t0 > 150000) throw new Error("timeout");
  }
}
async function capPhotos(target, files) {
  try { const r = await capRun("photo", target, files, `${CAP_T[target][0]} بيقرا ${files.length > 1 ? files.length + " ملفات" : "الصورة"}`);
    capShow({ mode: "photo", target, files, ...r }); }
  catch (e) { if (e.message !== "cancelled") { closeSheet(); toast(aiErr(e)); } }
}

// ---------------------------------------------------------------- the recorder (any target, or «افهم من كلامي»)
async function capRecord(target) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("الموبايل ده مش بيدعم التسجيل من المتصفح");
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast("لازم توافق على المايك من المتصفح"); }
  const rec = new MediaRecorder(stream), chunks = []; let t0 = 0, tick, done = false;
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const stopAll = () => { clearInterval(tick); stream.getTracks().forEach(t => t.stop()); };
  sheet(`<div class="aiwait"><b>${target === "auto" ? "🤖 قول اللي عايزه" : CAP_T[target][0] + " " + CAP_T[target][1]}</b>
    <button class="mic" id="micBtn" aria-label="ابدأ التسجيل">🎤</button><b id="micT">دوس واتكلم بالمصري</b>
    <p class="hint">${target === "money" ? "مثلاً: «صرفت ألفين ونص بنزين من حساب AIX»" : target === "client" ? "مثلاً: «كلّمت م. أحمد وعايز معاينة الخميس»"
      : target === "stock" ? "مثلاً: «خرّجت 5 مفاتيح 3 خط زيجبي أسود لتركيب التجمع»" : target === "task" ? "مثلاً: «يا عمر جرد رف الستاير بكرة الساعة 10»"
      : "اتكلم عادي — شراء، فلوس، عميل، مخزن، تركيب، مهمة، أو ملحوظة"}</p>
    <button class="btn line" id="micX">إلغاء</button></div>`);
  $("micX").onclick = () => { done = true; if (rec.state === "recording") rec.stop(); stopAll(); closeSheet(); };
  $("micBtn").onclick = () => {
    if (rec.state === "inactive") {
      rec.start(); t0 = Date.now(); $("micBtn").classList.add("on"); $("micBtn").textContent = "⏹";
      tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); $("micT") && ($("micT").textContent = `بيسجّل… ${s} ثانية — دوس تاني لما تخلص`); if (s >= 60) rec.stop(); }, 250);
    } else if (rec.state === "recording") rec.stop();
  };
  rec.onstop = async () => {
    stopAll(); if (done) return; done = true;
    const raw = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
    if (raw.size < 1000) { closeSheet(); return toast("التسجيل قصير قوي"); }
    let blob = raw, mime = "audio/wav";
    try { blob = await toWav16k(raw); } catch { mime = (raw.type.split(";")[0] || "audio/webm").replace("audio/mp4", "audio/m4a").replace("audio/x-m4a", "audio/m4a"); }
    try { const files = [{ mime, data: await b64Of(blob) }]; const r = await capRun("voice", target, files, "🎤 بيسمع ويفهم");
      capShow({ mode: "voice", target, files, ...r }); }
    catch (e) { if (e.message !== "cancelled") { closeSheet(); toast(aiErr(e)); } }
  };
}

// ---------------------------------------------------------------- step 3: the draft
function capShow(c) {
  const x = c.x || {}, allowed = capTargets?.targets || [];
  let type = c.target !== "auto" ? c.target : allowed.includes(x.type) ? x.type : "";
  const draw = () => {
    const img = c.files.find(f => f.url);
    sheet(`<h2>${c.mode === "voice" ? "🎤 سجّلت" : "📷 قريت"}</h2>
      ${x.is_match === false && c.target !== "auto" ? `<div class="warn red">⚠ ${esc(x.mismatch || `الصورة دي مش شكلها «${CAP_T[c.target][1]}»`)}
        <div class="hint">كمّل لو متأكد، أو اختار نوع تاني تحت (هيتقرا تاني).</div></div>` : ""}
      ${img ? `<img class="capimg" src="${esc(img.url)}" alt="">` : ""}${c.files.length > 1 ? `<p class="hint">${c.files.length} ملفات</p>` : ""}
      ${x.transcript ? `<blockquote class="said">${esc(x.transcript)}</blockquote>` : ""}
      <label class="hint">ده إيه؟</label><div class="row">${allowed.map(k => `<button type="button" class="chip" data-ct="${k}" aria-pressed="${k === type}">${CAP_T[k][0]} ${CAP_T[k][1]}</button>`).join("")}</div>
      <div id="vDraft"></div><p class="hint">مفيش حاجة اتحفظت لسه — راجع وبعدين احفظ.${c.left != null ? ` باقيلك ${c.left} طلب النهارده.` : ""}</p>
      <div class="actions"><button class="btn line" id="capClose">قفل</button></div>`);
    $("capClose").onclick = closeSheet;
    document.querySelectorAll("[data-ct]").forEach(b => b.onclick = () => {
      const k = b.dataset.ct; if (k === type) return;
      // a photo read for another type is read again for the new one (the fields differ); a voice note of «auto» just switches
      if (c.mode === "photo" || c.target !== "auto") { if (confirm(`هقرا ${c.mode === "photo" ? "الصورة" : "الفويس"} تاني على إنه «${CAP_T[k][1]}»؟`)) capAgain(c, k); return; }
      type = k; draw(); });
    const d = x.data || {};
    ({ purchase: capPurchase, money: capMoney, client: capClient, stock: capStock, install: capInstall, task: capTask, note: capNote }[type]
      || (() => { $("vDraft").innerHTML = `<p class="hint">اختار النوع فوق.</p>`; }))(d, c);
  };
  draw();
}
async function capAgain(c, k) {
  try { const r = await capRun(c.mode, k, c.files, `${CAP_T[k][0]} بيقرا تاني`); capShow({ ...c, target: k, ...r }); }
  catch (e) { if (e.message !== "cancelled") { closeSheet(); toast(aiErr(e)); } }
}
const firstImg = c => c.files.find(f => f.url)?.url || null;

function capPurchase(d, c) {
  $("vDraft").innerHTML = `<div class="card"><b>${esc(d.supplier || "مورد مش واضح")}</b>${(d.items || []).map(i => `<div class="act">${esc(i.name)} — ${money(i.qty)} × ${i.unit_price != null ? money(i.unit_price) : "؟"}</div>`).join("")
    || `<div class="hint">مفيش بنود واضحة</div>`}${d.total != null ? `<div class="act"><b>الإجمالي ${money(d.total)}</b></div>` : ""}</div>
    <div class="actions"><button class="btn lime" id="cGo">افتح فورم الشراء وراجع</button></div>`;
  $("cGo").onclick = () => { aiDraft = { src: c.mode === "voice" ? "voice" : "invoice", job: c.job, image: firstImg(c), data: d }; closeSheet();
    if (location.hash === "#pnew") route(); else location.hash = "#pnew"; };
}
async function capMoney(d, c) {
  let bal; try { bal = window.lastBal || await rpc("sys_balances_get"); } catch { return noPerm("الفلوس"); }
  moneyForm($("vDraft"), bal.accounts, { account: matchName(d.account, bal.accounts.map(a => a.account), 0.4), dir: d.direction === "in" ? 1 : -1,
    amount: Number(d.amount) > 0 ? Number(d.amount) : "", note: d.note || "" }, c.mode === "photo" ? "photo" : "voice", c.job);
}
async function capClient(d, c) {
  // an existing client (by mobile, then by name) gets a follow-up; otherwise a new client is offered
  let lead = null, rows = [];
  const digits = String(d.phone || "").replace(/\D/g, "");
  try { for (const q of [digits.length >= 7 ? digits.slice(-9) : null, d.name].filter(Boolean)) {
    rows = (await rpc("sys_crm_leads", { p_q: q, p_status: null, p_scope: salesLevel() === 9 ? "all" : "mine" })).rows; if (rows.length) break; } } catch { rows = []; }
  if (rows.length === 1) lead = rows[0];
  const box = $("vDraft"); if (!box) return;
  const today = todayISO(), next = /^\d{4}-\d{2}-\d{2}$/.test(d.next_date || "") ? d.next_date : "";
  box.innerHTML = `<div class="row" id="ccMode"><button type="button" class="chip" data-m="old" aria-pressed="${!!rows.length}">عميل موجود</button><button type="button" class="chip" data-m="new" aria-pressed="${!rows.length}">عميل جديد</button></div>
    <form class="form" id="ccOld" ${rows.length ? "" : "hidden"}><div id="ccR">${rows.slice(0, 6).map(l => `<button type="button" class="chip" data-lead="${esc(l.id)}" aria-pressed="${lead?.id === l.id}">${esc(l.name)} <span class="ltr">${esc(l.phone || "")}</span></button>`).join(" ")}</div>
      <label for="ccN">اللي حصل *</label><textarea id="ccN" required>${esc(d.note || c.x.transcript || "")}</textarea>
      <label for="ccD">المتابعة الجاية</label><input type="date" id="ccD" value="${esc(next)}">
      <div class="actions"><button class="btn lime" id="ccS">سجّل المتابعة</button></div></form>
    <form class="form" id="ccNew" ${rows.length ? "hidden" : ""}><label for="cnName">الاسم *</label><input type="text" id="cnName" required value="${esc(d.name || "")}">
      <label for="cnPhone">الموبايل *</label><input type="tel" id="cnPhone" required class="ltr" value="${esc(d.phone || "")}">
      <label for="cnArea">المنطقة</label><input type="text" id="cnArea" value="${esc(d.area || "")}">
      <label for="cnNote">ملاحظات</label><textarea id="cnNote">${esc(d.note || "")}</textarea>
      <label for="cnNext">المتابعة الجاية</label><input type="date" id="cnNext" value="${esc(next || today)}">
      <div class="actions"><button class="btn lime" id="cnS">ضيف العميل</button></div></form>`;
  box.querySelectorAll("#ccMode [data-m]").forEach(b => b.onclick = () => { box.querySelectorAll("#ccMode .chip").forEach(y => y.setAttribute("aria-pressed", y === b));
    $("ccOld").hidden = b.dataset.m !== "old"; $("ccNew").hidden = b.dataset.m !== "new"; });
  box.querySelectorAll("[data-lead]").forEach(b => b.onclick = () => { lead = rows.find(l => l.id === b.dataset.lead); box.querySelectorAll("[data-lead]").forEach(y => y.setAttribute("aria-pressed", y === b)); });
  $("ccOld").onsubmit = async e => { e.preventDefault(); if (!lead) return toast("اختار العميل");
    $("ccS").disabled = true;
    try { await rpc("sys_crm_follow_up", { p_lead: lead.id, p_note: $("ccN").value, p_status: null, p_next: $("ccD").value || null }); closeSheet(); toast(`المتابعة على «${lead.name}» اتسجّلت ✓`); }
    catch (err) { toast(crmErr(err)); $("ccS").disabled = false; } };
  $("ccNew").onsubmit = async e => { e.preventDefault(); $("cnS").disabled = true;
    try { const id = await rpc("sys_crm_lead_save", { p_id: null, p_data: { name: $("cnName").value, phone: $("cnPhone").value, area: $("cnArea").value,
        notes: $("cnNote").value, next_follow_up: $("cnNext").value || null, source: "other" } });
      closeSheet(); toast("العميل اتضاف ✓"); location.hash = "#lead/" + id; }
    catch (err) { toast(crmErr(err)); $("cnS").disabled = false; } };
}
async function capStock(d, c) {
  const co = coOf("inventory", 2); if (!co) return noPerm("المخزون");
  let items, whs; try { [items, whs] = await Promise.all([rpc("sys_items_list", { p_company: co, p_warehouse: null }), rpc("sys_warehouses_list", { p_company: co })]); }
  catch (e) { $("vDraft").textContent = aiErr(e); return; }
  whs = whs.filter(w => w.active); let dir = d.direction === "in" ? "in" : "out";
  const lines = (d.items || []).filter(i => i && i.name).map(i => ({ src: i.name, name: matchName(i.name, items.map(x => x.name)) || "", qty: Number(i.qty) > 0 ? Number(i.qty) : 1 }));
  if (!lines.length) lines.push({ src: "", name: "", qty: 1 });
  $("vDraft").innerHTML = `<form class="form" id="csF"><div class="row" id="csD"><button type="button" class="chip in" data-d="in" aria-pressed="${dir === "in"}">＋ وارد</button><button type="button" class="chip out" data-d="out" aria-pressed="${dir === "out"}">− صادر</button></div>
    ${whs.length > 1 ? `<label for="csW">المخزن</label><select id="csW">${whs.map(w => `<option value="${esc(w.id)}" ${w.name === "المخزن الرئيسي" ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select>` : ""}
    <datalist id="csItems">${items.map(i => `<option value="${esc(i.name)}">موجود ${money(i.total_qty)}</option>`).join("")}</datalist>
    <div id="csL">${lines.map((l, n) => `<div class="qitem" data-n="${n}"><div class="row" style="flex-wrap:nowrap;gap:6px"><input data-k="name" list="csItems" value="${esc(l.name)}" placeholder="الصنف" style="flex:3">
      <input data-k="qty" type="number" min="0.01" step="any" inputmode="decimal" class="ltr" value="${esc(l.qty)}" style="flex:1"></div>
      ${l.src ? `<small class="aisrc">${c.mode === "voice" ? "من الفويس" : "من الصورة"}: «${esc(l.src)}»${l.name ? "" : " — مالقيتش صنف قريب، اختار من القايمة"}</small>` : ""}</div>`).join("")}</div>
    <label for="csN">البيان *</label><input type="text" id="csN" required value="${esc(d.note || (c.mode === "voice" ? "من الفويس" : "من صورة"))}">
    <div class="actions"><button class="btn lime" id="csS">سجّل الحركة</button></div></form>`;
  document.querySelectorAll("#csD [data-d]").forEach(b => b.onclick = () => { dir = b.dataset.d; document.querySelectorAll("#csD .chip").forEach(y => y.setAttribute("aria-pressed", y === b)); });
  $("csF").onsubmit = async e => {
    e.preventDefault();
    const rows = [...document.querySelectorAll("#csL .qitem")].map(q => ({ name: q.querySelector('[data-k="name"]').value.trim(), qty: Number(q.querySelector('[data-k="qty"]').value) })).filter(r => r.name && r.qty > 0);
    const bad = rows.find(r => !items.some(i => i.name === r.name)); if (bad) return toast(`«${bad.name}» مش في المخزن — اختاره من القايمة`);
    if (!rows.length) return toast("مفيش بنود");
    const wh = $("csW")?.value || (whs.find(w => w.name === "المخزن الرئيسي") || whs[0])?.id; if (!wh) return toast("مفيش مخزن");
    $("csS").disabled = true; let ok = 0;
    try { for (const r of rows) { await rpc("sys_move", { p_company: co, p_item: items.find(i => i.name === r.name).id, p_warehouse: wh, p_kind: dir, p_qty: r.qty, p_ref: null, p_note: $("csN").value }); ok++; }
      closeSheet(); toast(`اتسجّل ${ok} حركة ✓`); }
    catch (err) { toast((ok ? `اتسجّل ${ok} بس — ` : "") + opsErr(err)); $("csS").disabled = false; }
  };
}
async function capInstall(d, c) {
  const img = firstImg(c);
  if (d.kind === "site_photo" && img) {
    // a photo of the site: attach it to an installation as «قبل» or «بعد»
    let list; try { list = (await rpc("sys_inst_list", { p_q: null, p_status: null })).rows.filter(i => i.status !== "cancelled").slice(0, 60); } catch (e) { $("vDraft").textContent = aiErr(e); return; }
    $("vDraft").innerHTML = `<form class="form" id="ciF"><p class="hint">دي صورة موقع — تتحفظ على أنهي تركيب؟</p>
      <select id="ciI">${list.map(i => `<option value="${esc(i.id)}">${esc(i.customer_name)}${i.scheduled_date ? " — " + esc(i.scheduled_date) : ""}</option>`).join("")}</select>
      <div class="row" id="ciK" style="margin-top:8px"><button type="button" class="chip" data-k="before" aria-pressed="false">قبل</button><button type="button" class="chip" data-k="after" aria-pressed="true">بعد</button></div>
      <div class="actions"><button class="btn lime" id="ciS">احفظ الصورة</button><button type="button" class="btn line" id="ciDoc">ده طلب تركيب جديد</button></div></form>`;
    let kind = "after";
    document.querySelectorAll("#ciK [data-k]").forEach(b => b.onclick = () => { kind = b.dataset.k; document.querySelectorAll("#ciK .chip").forEach(y => y.setAttribute("aria-pressed", y === b)); });
    $("ciDoc").onclick = () => capInstall({ ...d, kind: "document" }, c);
    $("ciF").onsubmit = async e => { e.preventDefault(); if (!list.length) return toast("مفيش تركيبات");
      $("ciS").disabled = true; const id = $("ciI").value;
      try { const blob = await dataUrlBlob(img), path = `${id}/${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const up = await sb.storage.from("install-photos").upload(path, blob, { contentType: "image/jpeg" }); if (up.error) throw up.error;
        await rpc("sys_inst_photo_add", { p_inst: id, p_kind: kind, p_path: path }); closeSheet(); toast("الصورة اتحفظت على التركيب ✓"); location.hash = "#install/" + id; }
      catch (err) { toast(aiErr(err)); $("ciS").disabled = false; } };
    return;
  }
  $("vDraft").innerHTML = `<div class="card"><b>${esc(d.customer_name || "عميل مش واضح")}</b>${[d.phone, d.area, d.address, [d.date, d.time].filter(Boolean).join(" "), d.technician && "👷 " + d.technician, d.notes]
    .filter(Boolean).map(v => `<div class="act">${esc(v)}</div>`).join("")}</div><div class="actions"><button class="btn lime" id="cGo">افتح فورم التركيب وراجع</button></div>`;
  $("cGo").onclick = () => { closeSheet(); openInstForm(null, null, { customer_name: d.customer_name || "", phone: d.phone || "", area: d.area || "", address: d.address || "",
    scheduled_date: /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") ? d.date : "", scheduled_time: /^\d{2}:\d{2}$/.test(d.time || "") ? d.time : "", technician: d.technician || "", notes: d.notes || "" }); };
}
function capTask(d, c) { draftTask(d, { result: { transcript: c.x.transcript || "" } }); }
function capNote(d, c) {
  const img = firstImg(c);
  $("vDraft").innerHTML = `<form class="form" id="cnF"><label for="ntT">العنوان</label><input type="text" id="ntT" maxlength="120" value="${esc(d.title || "")}">
    <label for="ntB">الملحوظة *</label><textarea id="ntB" required style="min-height:110px">${esc(d.text || c.x.transcript || "")}</textarea>
    ${img ? `<label class="check"><input type="checkbox" id="ntI" checked> احفظ الصورة مع الملحوظة</label>` : ""}
    <div class="actions"><button class="btn lime" id="ntS">احفظ الملحوظة</button></div></form>`;
  $("cnF").onsubmit = async e => { e.preventDefault(); $("ntS").disabled = true;
    try { await rpc("sys_note_save", { p_title: $("ntT").value, p_body: $("ntB").value, p_image: img && $("ntI")?.checked ? img : null, p_ai_job: c.job });
      closeSheet(); toast("الملحوظة اتحفظت ✓ — من «المزيد» ← ملحوظاتي"); } catch (err) { toast(aiErr(err)); $("ntS").disabled = false; } };
}

// ---------------------------------------------------------------- «ملحوظاتي»
const routeBeforeCap = route;
route = function () {
  const [r] = (location.hash.slice(1) || "dash").split("/");
  if (r !== "notes") return routeBeforeCap();
  if (typeof endStage === "function") endStage();
  document.querySelectorAll("nav.bottom a").forEach(a => a.setAttribute("aria-current", a.dataset.r === "more" ? "page" : "false"));
  closeSheet(); window.scrollTo(0, 0); $("fab").classList.add("hidden");
  return viewNotes();
};
let notesAll = false;
async function viewNotes() {
  const v = $("view"); v.innerHTML = `<div class="empty">بيحمّل…</div>`;
  let rows; try { rows = await rpc("sys_notes_list", { p_all: notesAll }); } catch (e) { v.innerHTML = `<div class="empty">${esc(aiErr(e))}</div>`; return; }
  if ((location.hash.slice(1) || "").split("/")[0] !== "notes") return;
  v.innerHTML = `<div class="hello"><h2>📝 ملحوظاتي</h2><p>من الصورة أو الفويس</p></div>
    <div class="actions" style="margin:0 0 10px"><button class="btn lime" id="ntNew">🎤 ملحوظة بالصوت</button><button class="btn" id="ntPh">📷 من صورة</button></div>
    ${me.is_admin ? `<div class="chips"><button class="chip" data-na="0" aria-pressed="${!notesAll}">بتوعي</button><button class="chip" data-na="1" aria-pressed="${notesAll}">بتوع الكل</button></div>` : ""}
    ${rows.map(n => `<article class="card"><b>${esc(n.title || "")}</b><p style="white-space:pre-wrap;margin:4px 0">${esc(n.body)}</p>
      ${n.image ? `<img src="${esc(n.image)}" alt="" style="max-width:100%;border-radius:8px">` : ""}<small class="hint">${esc(n.by_name)} · ${esc(ago(n.at))}</small></article>`).join("")
      || `<div class="empty">لسه مفيش ملحوظات</div>`}`;
  $("ntNew").onclick = () => openCapture("voice", "note"); $("ntPh").onclick = () => openCapture("photo", "note");
  v.querySelectorAll("[data-na]").forEach(b => b.onclick = () => { notesAll = b.dataset.na === "1"; viewNotes(); });
}
const moreBeforeCap = moreItems;
moreItems = function () { const it = moreBeforeCap(); it.push(["📝", "ملحوظاتي", "notes", "من الصورة أو الفويس"]); return it; };

if (me && api) route();
