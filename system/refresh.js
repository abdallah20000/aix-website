// نظام AIX — التحديث: «اسحب لتحت للتحديث»، زرار ⟳ في الهيدر، ورقم النسخة + «حدّث الصفحة» لما يبقى فيه نسخة أحدث على السيرفر.
// The PWA added to the home screen (iPhone especially) has no pull-to-refresh of its own.
"use strict";

const SYS_V = window.SYS_VERSION || "—";
let serverV = null;

// version.json is always fetched from the network (no cache) and compared with the version this page was built with
async function checkVersion() {
  try {
    const r = await fetch("version.json?ts=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return false;
    serverV = String((await r.json()).v || "");
  } catch { return false; }
  const newer = !!serverV && serverV !== SYS_V;
  $("updBar")?.classList.toggle("hidden", !newer);
  return newer;
}
// a fresh address so neither the browser nor the home-screen app can serve the old page
function hardReload() { location.replace(location.pathname + "?r=" + Date.now() + location.hash); }

async function refreshNow() {
  if (await checkVersion()) { hardReload(); return; }
  if (!api || !me) { location.reload(); return; }
  try { me = await api.me(); } catch { /* keep the old one, the screen will show the error */ }
  closeSheet(); route(); refreshBell(); toast("اتحدّث ✓");
}

$("updBtn").onclick = hardReload;
$("refreshBtn").onclick = async () => { const b = $("refreshBtn"); b.classList.add("spin"); await refreshNow(); setTimeout(() => b.classList.remove("spin"), 400); };
checkVersion();
setInterval(checkVersion, 10 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkVersion(); });

// ---------------------------------------------------------------- pull to refresh
(() => {
  const ptr = $("ptr"), LIMIT = 70;
  let y0 = null, dy = 0, busyNow = false;
  const blocked = el => $("sheet").innerHTML !== "" || $("app").classList.contains("hidden") || el.closest("input, textarea, select, .kpis, .chips, .pgrid");
  document.addEventListener("touchstart", e => {
    if (busyNow || window.scrollY > 0 || e.touches.length !== 1 || blocked(e.target)) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  document.addEventListener("touchmove", e => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0 || window.scrollY > 0) { ptr.style.transform = ""; ptr.classList.remove("show", "ready"); return; }
    e.preventDefault();   // keep the page still while pulling (iPhone bounces otherwise)
    const d = Math.min(dy, LIMIT * 1.6);
    ptr.classList.add("show"); ptr.classList.toggle("ready", dy >= LIMIT);
    ptr.style.transform = `translate(-50%, ${d * 0.8}px) rotate(${d * 3}deg)`;
  }, { passive: false });
  document.addEventListener("touchend", async () => {
    if (y0 == null) return;
    const go = dy >= LIMIT; y0 = null;
    if (!go) { ptr.style.transform = ""; ptr.classList.remove("show", "ready"); return; }
    busyNow = true; ptr.classList.add("spin"); ptr.style.transform = `translate(-50%, ${LIMIT * 0.8}px)`;
    try { await refreshNow(); } finally {
      busyNow = false; ptr.classList.remove("spin", "show", "ready"); ptr.style.transform = ""; }
  });
})();

// ---------------------------------------------------------------- «المزيد»: version + account (to tell why two admins see different things)
const viewMoreBeforeRefresh = viewMore;
viewMore = function () {
  viewMoreBeforeRefresh();
  const perms = Object.entries(me?.perms || {}).map(([c, p]) => `${c}: ${Object.entries(p).map(([m, l]) => m + "=" + l).join("، ")}`).join(" | ");
  $("view").insertAdjacentHTML("beforeend", `<div class="verbox">
    <div>نسخة السيستم: <b class="ltr">${esc(SYS_V)}</b>${serverV && serverV !== SYS_V ? ` — <b style="color:var(--red)">فيه أحدث (${esc(serverV)})</b>` : serverV ? " — آخر نسخة ✓" : ""}</div>
    <div>حسابك: <span class="ltr">${esc(me?.email || "")}</span> · ${me?.is_admin ? "أدمن (بيشوف كل حاجة)" : "مش أدمن"}</div>
    ${me?.is_admin ? "" : `<div class="ltr" style="text-align:right">${esc(perms || "مالكش صلاحيات")}</div>`}
    <button class="btn line sm" id="verChk">دوّر على تحديث</button></div>`);
  $("verChk").onclick = async () => { if (await checkVersion()) hardReload(); else { toast("إنت على آخر نسخة ✓"); route(); } };
};
