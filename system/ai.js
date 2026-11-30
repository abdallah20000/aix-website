// نظام AIX — المرحلة 4: «شراء من صورة» و«سجّل بالصوت» (Gemini من جوه Supabase) + حركات الفلوس.
// The photo / voice note goes to sys_ai_start (migration 122); the page asks sys_ai_result until the answer is there.
// The Gemini key never reaches the browser. Nothing is saved until the user reviews the draft and presses save.
"use strict";

const AI_ERR = [["company daily limit", "الشركة خلّصت طلبات النهارده — بكرة يتجدد"], ["daily limit reached", "خلّصت طلباتك النهارده — بكرة يتجدد"],
  ["ai not configured", "لسه مفيش مفتاح Gemini — عبدالله يحطه في sys_config (gemini_api_key)"], ["ai not available", "pg_net مش متفعّل في Supabase"],
  ["file too big", "الملف كبير قوي — صوّر تاني أو سجّل أقصر"], ["bad file type", "نوع الملف مش مدعوم"], ["empty file", "الملف فاضي"], ["bad file", "الملف بايظ"],
  ["unreadable answer", "Gemini رد بحاجة مش مفهومة — جرّب تاني"],
  ["gemini 400", "Gemini رفض الطلب"], ["gemini 401", "مفتاح Gemini مش شغال"], ["gemini 403", "مفتاح Gemini مش شغال أو مش مسموح له"],
  ["gemini 404", "اسم الموديل غلط أو مش متاح — غيّر gemini_model في sys_config"], ["gemini 429", "وصلنا حد Gemini دلوقتي — استنى دقيقة وجرّب"],
  ["gemini 4", "Gemini رفض الطلب"], ["gemini 5", "Gemini واقع أو زحمة دلوقتي — جرّب كمان شوية"],
  ["network", "Gemini اتأخر ومردّش (حتى بعد الموديل الأسرع) — جرّب تسجيل أقصر أو كمان شوية"], ["timeout", "Gemini اتأخر ومردّش — جرّب تاني"],
  ["account not found", "الحساب مش موجود"]];
// the Arabic line + what Gemini itself said (its error.message), so the reason is visible right away
const aiErr = e => { const m = (e && (e.message || e)) + ""; const k = AI_ERR.find(([x]) => m.includes(x));
  const said = (m.match(/^gemini \d+: (.*?)(?: \[[^\]]*\])?$/s) || [])[1];
  return k ? k[1] + (said ? ` — «${said.slice(0, 160)}»` : "") : opsErr(e); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- the round trip (shared by every photo / voice screen)
// start() sends the files and returns {job, left_today}; then sys_ai_result every 1.5s. The server waits 30s per model and moves
// to the faster model by itself once, so the page gives up after 100s at most. Cancel works at any moment.
let aiCancel = false;
async function aiWait(label, start) {
  aiCancel = false;
  const t0 = Date.now();
  sheet(`<div class="aiwait"><div class="spin"></div><b>${esc(label)}</b><p class="aisec" id="aiSec">بيحلّل… 0 ثانية</p>
    <p class="hint" id="aiNote"></p><button class="btn line" id="aiStop">إلغاء</button></div>`);
  $("aiStop").onclick = () => { aiCancel = true; closeSheet(); };
  const tick = setInterval(() => { const el = $("aiSec"); if (el) el.textContent = `بيحلّل… ${Math.floor((Date.now() - t0) / 1000)} ثانية`; }, 250);
  try {
    const s = await start();
    for (;;) {
      if (aiCancel) throw new Error("cancelled");
      await sleep(1500);
      if (aiCancel) throw new Error("cancelled");
      const r = await rpc("sys_ai_result", { p_job: s.job });
      if (aiCancel) throw new Error("cancelled");
      if (r.status === "done") return { job: s.job, result: r.result || {}, left: s.left_today };
      if (r.status === "error") throw new Error(r.error || "error");
      if (r.attempt > 1 && $("aiNote")) $("aiNote").textContent = r.note === "retry_no_thinking" ? "بيعيد الطلب بإعدادات أبسط…" : "الموديل الأول اتأخر — بجرّب الأسرع…";
      if (Date.now() - t0 > 100000) throw new Error("timeout");
    }
  } finally { clearInterval(tick); }
}
const aiRun = (kind, mime, b64, hint, label) => aiWait(label, () => rpc("sys_ai_start", { p_kind: kind, p_mime: mime, p_data: b64, p_hint: hint || null }));
// errors stay on screen (not a toast that disappears) with Gemini's own message
function aiFail(e) {
  if (e && e.message === "cancelled") return;
  sheet(`<div class="aiwait"><div class="warn red">⚠ ${esc(aiErr(e))}</div><button class="btn line" id="aiX">قفل</button></div>`);
  $("aiX").onclick = closeSheet;
}

// ---------------------------------------------------------------- the mic: mono, low bitrate (opus 24kbps ≈ 3KB a second)
const MIC_TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/mp4"];
async function micOpen() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast("الموبايل ده مش بيدعم التسجيل من المتصفح"); return null; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch { try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast("لازم توافق على المايك من المتصفح"); return null; } }
  const type = MIC_TYPES.find(t => MediaRecorder.isTypeSupported?.(t));
  let rec;
  try { rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 24000 }); }
  catch { rec = new MediaRecorder(stream); }
  return { stream, rec };
}
// webm / ogg opus goes as it is (small). Anything else (iPhone mp4) becomes 16 kHz mono WAV, which Gemini always reads.
async function micPayload(raw) {
  const t = (raw.type || "").split(";")[0];
  if (t === "audio/webm" || t === "audio/ogg") return { mime: t, data: await b64Of(raw) };
  try { return { mime: "audio/wav", data: await b64Of(await toWav16k(raw)) }; }
  catch { return { mime: (t || "audio/webm").replace("audio/mp4", "audio/m4a").replace("audio/x-m4a", "audio/m4a"), data: await b64Of(raw) }; }
}

// nearest name: same words count most (Arabic letters folded, case and punctuation ignored)
const fold = s => String(s || "").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[ًٌٍَُِّْـ]/g, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function matchName(q, names, thr = 0.5) {
  const a = fold(q); if (!a) return null;
  const A = new Set(a.split(" ")); let best = null, bs = 0;
  for (const n of names) {
    const b = fold(n); if (!b) continue;
    if (a === b) return n;
    const B = new Set(b.split(" ")), inter = [...A].filter(x => B.has(x)).length;
    let sc = inter / new Set([...A, ...B]).size;
    if (b.includes(a) || a.includes(b)) sc = Math.max(sc, 0.6 * Math.min(a.length, b.length) / Math.max(a.length, b.length) + 0.3);
    if (sc > bs) { bs = sc; best = n; }
  }
  return bs >= thr ? best : null;
}

// ---------------------------------------------------------------- «شراء من صورة»
let aiDraft = null;   // {src: invoice|voice, job, image, data} — picked up by the purchase form
function shrinkPhoto(file) { return new Promise((res, rej) => {   // invoices need more pixels than the task proof photo
  const img = new Image(); img.onload = () => { const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src); res(c.toDataURL("image/jpeg", 0.8)); };
  img.onerror = () => rej(new Error("الصورة مش مقروءة")); img.src = URL.createObjectURL(file); }); }
function pickInvoice() {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*"; inp.setAttribute("capture", "environment");
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const url = await shrinkPhoto(f);
      const r = await aiRun("invoice", "image/jpeg", url.split(",")[1], null, "📷 بيقرا الفاتورة");
      closeSheet();
      if (!(r.result.items || []).length) toast("مقدرتش أطلّع بنود من الصورة — كمّل بإيدك");
      aiDraft = { src: "invoice", job: r.job, image: url, data: r.result };
      if (location.hash === "#pnew") route(); else location.hash = "#pnew";
    } catch (e) { aiFail(e); }
  };
  inp.click();
}
const editPurchaseBeforeAi = editPurchase;
editPurchase = async function (id) {
  await editPurchaseBeforeAi(id);
  if (id || !aiDraft || !here("pnew") || typeof PO === "undefined" || !PO) return;
  const d = aiDraft, x = d.data || {}; aiDraft = null;
  const items = PO.refs.items.map(i => i.name);
  PO.head.supplier_name = matchName(x.supplier, PO.refs.suppliers.map(s => s.name), 0.55) || String(x.supplier || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(x.date || "")) PO.head.purchase_date = x.date;
  if (x.invoice_ref) PO.head.invoice_ref = String(x.invoice_ref);
  PO.head.shipping = Number(x.shipping) > 0 ? Number(x.shipping) : 0;
  if (Number(x.paid) > 0) PO.head.paid = Number(x.paid);
  PO.lines = (x.items || []).filter(i => i && String(i.name || "").trim()).map(i => { const m = matchName(i.name, items);
    return { name: m || String(i.name).trim(), qty: Number(i.qty) > 0 ? Number(i.qty) : 1, unit_price: Number(i.unit_price) > 0 ? Number(i.unit_price) : 0, src: String(i.name).trim(), isNew: !m }; });
  if (!PO.lines.length) PO.lines = [{ name: "", qty: 1, unit_price: 0 }];
  PO.ai = { from: d.src, image: d.image || null, job: d.job, total: x.total != null && x.total !== "" ? Number(x.total) : null };
  renderPurchaseForm();
};

// the photo(s) kept with a purchase
const viewPurchaseBeforeAi = viewPurchase;
viewPurchase = async function (id) {
  await viewPurchaseBeforeAi(id);
  if (!here("purchase") || !$("view").querySelector(".detail")) return;
  let docs; try { docs = await rpc("sys_purchase_docs", { p_purchase: id }); } catch { return; }
  if (!here("purchase")) return;
  const canAdd = modCos("purchasing", 2).length > 0;
  $("view").querySelector(".detail").insertAdjacentHTML("beforeend", `<div class="sec"><span>صور الفاتورة</span><span>${docs.length}</span></div>
    <div class="card">${docs.length ? `<div class="photos">${docs.map((d, n) => `<figure><img src="${esc(d.image)}" alt="فاتورة" data-doc="${n}"></figure>`).join("")}</div>` : `<div class="hint">مفيش صورة فاتورة</div>`}
      ${canAdd ? `<label class="btn line sm" style="display:inline-block;margin-top:8px">📷 ضيف صورة<input type="file" accept="image/*" capture="environment" id="docIn" hidden></label>` : ""}</div>`);
  document.querySelectorAll("[data-doc]").forEach(im => im.onclick = () => {
    const d = docs[+im.dataset.doc]; sheet(`<img src="${esc(d.image)}" alt="" style="width:100%;border-radius:8px"><p class="hint">${esc(d.by_name || "")} · ${esc(ago(d.at))}${d.from_ai ? " · اتقرت بـ Gemini" : ""}</p>
      <div class="actions"><button class="btn line" id="docX">قفل</button></div>`); $("docX").onclick = closeSheet; });
  if ($("docIn")) $("docIn").onchange = async e => { const f = e.target.files[0]; if (!f) return;
    try { await rpc("sys_purchase_doc_add", { p_purchase: id, p_image: await shrinkPhoto(f), p_ai_job: null }); toast("الصورة اتحفظت ✓"); viewPurchase(id); } catch (err) { toast(aiErr(err)); } };
};

// ---------------------------------------------------------------- «سجّل بالصوت»
// recorded with the phone's own format, then turned into 16 kHz mono WAV (a format every Gemini model takes)
async function toWav16k(blob) {
  const AC = window.AudioContext || window.webkitAudioContext, ctx = new AC();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const n = Math.ceil(buf.duration * 16000), off = new OfflineAudioContext(1, Math.max(1, n), 16000), src = off.createBufferSource();
    src.buffer = buf; src.connect(off.destination); src.start();
    const pcm = (await off.startRendering()).getChannelData(0), out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); out.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
    out.setUint16(22, 1, true); out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    w(36, "data"); out.setUint32(40, pcm.length * 2, true);
    pcm.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
    return new Blob([out], { type: "audio/wav" });
  } finally { ctx.close?.(); }
}
const b64Of = blob => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });

async function openVoice(hint) {
  const mic = await micOpen(); if (!mic) return;
  const { stream, rec } = mic, chunks = []; let t0 = 0, tick, done = false;
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const stopAll = () => { clearInterval(tick); stream.getTracks().forEach(t => t.stop()); };
  sheet(`<div class="aiwait"><button class="mic" id="micBtn" aria-label="ابدأ التسجيل">🎤</button><b id="micT">دوس واتكلم بالمصري</b>
    <p class="hint">${hint === "money" ? "مثلاً: «صرفت ألفين ونص بنزين من حساب AIX»" : "مثلاً: «اشترينا 10 مفاتيح 3 خط من النور بـ 420» أو «كلّمت م. أحمد وعايز معاينة الخميس» أو «يا عمر جرد رف الستاير بكرة»"}</p>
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
    const f = await micPayload(raw);
    try { const r = await aiRun("voice", f.mime, f.data, hint, "🎤 بيسمع ويفهم"); showVoice(r, hint); }
    catch (e) { aiFail(e); }
  };
}

const V_TYPES = [["money", "💵 فلوس"], ["purchase", "🛒 شراء"], ["followup", "📞 متابعة عميل"], ["task", "☑ مهمة"]];
function showVoice(r, hint) {
  const x = r.result || {};
  let type = V_TYPES.some(t => t[0] === x.type) ? x.type : hint || "";
  const draw = () => {
    sheet(`<h2>🎤 سجّلت</h2><blockquote class="said">${esc(x.transcript || "—")}</blockquote>
      <label class="hint">ده إيه؟</label><div class="row">${V_TYPES.map(([k, l]) => `<button type="button" class="chip" data-vt="${k}" aria-pressed="${k === type}">${l}</button>`).join("")}</div>
      <div id="vDraft"></div><p class="hint">مفيش حاجة اتحفظت لسه — راجع وبعدين احفظ.${r.left != null ? ` باقيلك ${r.left} طلب النهارده.` : ""}</p>`);
    document.querySelectorAll("[data-vt]").forEach(b => b.onclick = () => { type = b.dataset.vt; draw(); });
    ({ money: draftMoney, purchase: draftPurchase, followup: draftFollowup, task: draftTask }[type] || (() => { $("vDraft").innerHTML = `<p class="hint">اختار النوع فوق.</p>`; }))(x[type] || {}, r);
  };
  draw();
}
const noPerm = t => { $("vDraft").innerHTML = `<div class="warn">مالكش صلاحية «${t}».</div>`; };

async function draftMoney(m, r) {
  let bal; try { bal = await rpc("sys_balances_get"); } catch { return noPerm("الفلوس"); }
  moneyForm($("vDraft"), bal.accounts, { account: matchName(m.account, bal.accounts.map(a => a.account), 0.4), dir: m.direction === "in" ? 1 : -1,
    amount: Number(m.amount) > 0 ? Number(m.amount) : "", note: m.note || "" }, "voice", r.job);
}
function draftPurchase(p, r) {
  if (!modCos("purchasing", 2).length) return noPerm("المشتريات");
  $("vDraft").innerHTML = `<div class="card"><b>${esc(p.supplier || "مورد مش واضح")}</b>${(p.items || []).map(i => `<div class="act">${esc(i.name)} — ${money(i.qty)} × ${i.unit_price != null ? money(i.unit_price) : "؟"}</div>`).join("")
    || `<div class="hint">مفيش بنود واضحة</div>`}</div><div class="actions"><button class="btn lime" id="vGo">افتح فورم الشراء وراجع</button></div>`;
  $("vGo").onclick = () => { aiDraft = { src: "voice", job: r.job, data: p }; closeSheet(); if (location.hash === "#pnew") route(); else location.hash = "#pnew"; };
}
async function draftFollowup(f, r) {
  if (salesLevel() < 2) return noPerm("المبيعات");
  let lead = null;
  $("vDraft").innerHTML = `<form class="form" id="vfF"><label for="vfQ">العميل</label><input type="search" id="vfQ" value="${esc(f.client || f.phone || "")}" placeholder="اسم أو موبايل">
    <div id="vfR"></div><label for="vfN">اللي حصل *</label><textarea id="vfN" required>${esc(f.note || r.result.transcript || "")}</textarea>
    <label for="vfD">المتابعة الجاية</label><input type="date" id="vfD" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(f.next_date || "") ? f.next_date : "")}">
    <div class="actions"><button class="btn lime" id="vfS">سجّل المتابعة</button></div></form>`;
  const find = async () => { const q = $("vfQ").value.trim(); if (!q) { $("vfR").innerHTML = ""; return; }
    let res; try { res = await rpc("sys_crm_leads", { p_q: q, p_status: null, p_scope: salesLevel() === 9 ? "all" : "mine" }); } catch (e) { $("vfR").textContent = aiErr(e); return; }
    if (!$("vfR")) return;
    $("vfR").innerHTML = res.rows.slice(0, 6).map(l => `<button type="button" class="chip" data-lead="${esc(l.id)}" aria-pressed="${lead?.id === l.id}">${esc(l.name)} <span class="ltr">${esc(l.phone || "")}</span></button>`).join(" ")
      || `<p class="hint">مفيش عميل بالاسم ده — دوّر بالموبايل أو ضيفه الأول</p>`;
    if (res.rows.length === 1 && !lead) lead = res.rows[0];
    $("vfR").querySelectorAll("[data-lead]").forEach(b => b.onclick = () => { lead = res.rows.find(l => l.id === b.dataset.lead);
      $("vfR").querySelectorAll("[data-lead]").forEach(y => y.setAttribute("aria-pressed", y === b)); });
    if (lead) $("vfR").querySelector(`[data-lead="${CSS.escape(lead.id)}"]`)?.setAttribute("aria-pressed", "true"); };
  let t; $("vfQ").oninput = () => { lead = null; clearTimeout(t); t = setTimeout(find, 300); }; find();
  $("vfF").onsubmit = async e => { e.preventDefault(); if (!lead) return toast("اختار العميل من القايمة");
    $("vfS").disabled = true;
    try { await rpc("sys_crm_follow_up", { p_lead: lead.id, p_note: $("vfN").value, p_status: null, p_next: $("vfD").value || null });
      closeSheet(); toast(`المتابعة على «${lead.name}» اتسجّلت ✓`); } catch (err) { toast(crmErr(err)); $("vfS").disabled = false; } };
}
function draftTask(k, r) {
  if (!taskCompanies().length) return noPerm("المهام");
  $("vDraft").innerHTML = `<div class="card"><b>${esc(k.title || r.result.transcript || "")}</b>${k.assignee ? `<div class="act">على: ${esc(k.assignee)}</div>` : ""}
    ${k.due_date ? `<div class="act">الميعاد: ${esc(k.due_date)} ${esc(k.due_time || "")}</div>` : ""}</div><div class="actions"><button class="btn lime" id="vGo">افتح فورم المهمة وراجع</button></div>`;
  $("vGo").onclick = async () => {
    closeSheet(); await openTaskForm(undefined, true);
    $("tTitle").value = (k.title || r.result.transcript || "").slice(0, 200);
    if (k.details) $("tDet").value = k.details;
    if (/^\d{4}-\d{2}-\d{2}$/.test(k.due_date || "")) $("tDue").value = `${k.due_date}T${/^\d{2}:\d{2}$/.test(k.due_time || "") ? k.due_time : "12:00"}`;
    for (let i = 0; i < 40 && $("tWho") && $("tWho").options.length < 2; i++) await sleep(100);
    const opts = [...($("tWho")?.options || [])].filter(o => o.value), hit = matchName(k.assignee, opts.map(o => o.textContent), 0.4);
    if (hit) $("tWho").value = opts.find(o => o.textContent === hit).value;
  };
}

// ---------------------------------------------------------------- money: + / − movement (manual or from the voice note)
function moneyForm(box, accounts, d, source, job) {
  let dir = d.dir || -1;
  box.innerHTML = `<form class="form" id="mvF"><label for="mvA">الحساب</label><select id="mvA">${accounts.map(a => `<option value="${esc(a.id)}" ${a.account === d.account ? "selected" : ""}>${esc(a.account)}${a.amount != null ? " — " + money(a.amount) + " ج" : ""}</option>`).join("")}</select>
    <div class="row" id="mvD" style="margin-top:10px"><button type="button" class="chip in" data-d="1" aria-pressed="${dir > 0}">＋ إيراد</button><button type="button" class="chip out" data-d="-1" aria-pressed="${dir < 0}">− مصروف</button></div>
    <label for="mvM">المبلغ (ج) *</label><input type="number" id="mvM" required min="0.01" step="any" inputmode="decimal" class="ltr" value="${esc(d.amount ?? "")}">
    <label for="mvN">البيان *</label><input type="text" id="mvN" required maxlength="200" value="${esc(d.note || "")}" placeholder="مثلاً: بنزين / تحصيل م. أحمد">
    <p class="hint" id="mvP"></p><div class="actions"><button class="btn lime" id="mvS">سجّل الحركة</button></div></form>`;
  const prev = () => { const a = accounts.find(x => x.id === $("mvA").value), v = Number($("mvM").value) || 0;
    $("mvP").textContent = a ? `المتبقي ${a.amount == null ? "0" : money(a.amount)} ${dir > 0 ? "+" : "−"} ${money(v)} = ${money(Number(a.amount || 0) + dir * v)} ج` : ""; };
  box.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { dir = +b.dataset.d; box.querySelectorAll("[data-d]").forEach(y => y.setAttribute("aria-pressed", y === b)); prev(); });
  $("mvA").onchange = prev; $("mvM").oninput = prev; prev();
  $("mvF").onsubmit = async e => { e.preventDefault(); $("mvS").disabled = true;
    try { const r = await rpc("sys_balance_move_add", { p_balance: $("mvA").value, p_amount: dir * Number($("mvM").value), p_note: $("mvN").value, p_source: source, p_ai_job: job || null });
      closeSheet(); toast(`«${r.account}» بقى ${money(r.after)} ج ✓`); if (here("dash")) loadMoney(); }
    catch (err) { toast(aiErr(err)); $("mvS").disabled = false; } };
}
const loadMoneyBeforeAi = loadMoney;
loadMoney = async function () {
  await loadMoneyBeforeAi();
  const card = $("moneyCard")?.querySelector(".money"); if (!card) return;
  const m = window.lastBal; if (!m) return;
  const acts = card.querySelector(".actions");
  acts?.insertAdjacentHTML("afterbegin", `<button class="btn lime sm" id="mMove">＋/− حركة</button><button class="btn sm" id="mMic" aria-label="سجّل بالصوت">🎤</button>`);
  if (m.moves?.length) acts?.insertAdjacentHTML("beforebegin", `<div class="mmoves"><div class="hint" style="margin:8px 0 2px">آخر الحركات</div>${m.moves.slice(0, 5).map(x =>
    `<div class="mm"><span>${esc(x.note)}<small>${esc(x.account)} · ${esc(x.by_name || "")} · ${esc(fmt(x.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}${x.source === "voice" ? " · 🎤" : ""}</small></span>
      <b class="${Number(x.amount) > 0 ? "in" : "out"}">${Number(x.amount) > 0 ? "+" : "−"}${money(Math.abs(x.amount))}</b></div>`).join("")}</div>`);
  $("mMove").onclick = () => { sheet(`<h2>حركة على حساب</h2><div id="mvBox"></div><div class="actions"><button class="btn line" id="mvX">إلغاء</button></div>`);
    $("mvX").onclick = closeSheet; moneyForm($("mvBox"), m.accounts, { dir: -1 }, "manual", null); };
  $("mMic").onclick = () => typeof openCapture === "function" ? openCapture("voice", "money") : openVoice("money");
  if (typeof saveHome === "function") setTimeout(saveHome, 300);
};

// ---------------------------------------------------------------- «+»
const plusBeforeAi = plusItems;
plusItems = function () {
  const items = plusBeforeAi();
  if (me?.companies?.length || me?.is_admin) items.push(["📷", "صورة", () => openCapture("photo")], ["🎤", "سجّل بالصوت", () => openCapture("voice")]);
  return items;
};
