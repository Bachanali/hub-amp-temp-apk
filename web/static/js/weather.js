/* ===========================================================================
   Weather Station page
   - live cards (irradiance, temp, humidity, wind, direction, pressure)
   - gauges (doughnut based)
   - line charts over the selected range
   - daily summary bars for a month
   =========================================================================== */
const $ = (id) => document.getElementById(id);

/* online-status heartbeat (admin ko sahi status dikhe, chahe page static ho) */
(function(){var p=function(){fetch("/api/ping",{cache:"no-store"}).catch(function(){});};
 p(); setInterval(p,45000);
 document.addEventListener("visibilitychange",function(){if(!document.hidden)p();});
 window.addEventListener("focus",p);})();

/* company branding (name/label/logo) har page par */
(async function(){try{const r=await fetch("/api/branding");const b=await r.json();
  const n=document.getElementById("brandNameSide");if(n)n.textContent=b.name||"HUB Amp-Temp";
  const l=document.getElementById("brandLabelSide");if(l)l.textContent=b.label||"Plant Monitoring";
  const ic=document.getElementById("brandIcon");if(ic&&b.logo)ic.innerHTML=`<img src="${b.logo}" style="width:100%;height:100%;object-fit:cover">`;
  document.title=`${b.name||"HUB Amp-Temp"} · ${document.title.split("·").pop().trim()}`;
}catch(e){}})();

/* Tooltip side position + external HTML tip: tooltip-side.js */
(function(){try{if(window.Chart&&Chart.Tooltip&&Chart.Tooltip.positioners){Chart.Tooltip.positioners.cursorSide=function(items,evt){if(evt&&evt.x!=null&&evt.y!=null){this.__sunLastEvt=evt;return{x:evt.x+2,y:evt.y,xAlign:"left",yAlign:"center"};}if(this.__sunLastEvt&&this.__sunLastEvt.x!=null){return{x:this.__sunLastEvt.x+2,y:this.__sunLastEvt.y,xAlign:"left",yAlign:"center"};}if(items&&items.length&&items[0].element){return{x:items[0].element.x,y:items[0].element.y,xAlign:"left",yAlign:"center"};}return false;};Chart.defaults.plugins=Chart.defaults.plugins||{};Chart.defaults.plugins.tooltip=Chart.defaults.plugins.tooltip||{};Chart.defaults.plugins.tooltip.position="cursorSide";Chart.defaults.plugins.tooltip.xAlign="left";Chart.defaults.plugins.tooltip.yAlign="center";Chart.defaults.plugins.tooltip.caretPadding=8;Chart.defaults.plugins.tooltip.animation=false;Chart.defaults.plugins.tooltip.titleColor="#111827";Chart.defaults.plugins.tooltip.bodyColor="#374151";Chart.defaults.plugins.tooltip.backgroundColor="#ffffff";if(window.__sunExternalTooltip){Chart.defaults.plugins.tooltip.enabled=false;Chart.defaults.plugins.tooltip.external=window.__sunExternalTooltip;}}}catch(e){}})();

/* Sidebar: role-based link visibility, user badge, logout, build stamp,
   mode badge — bilkul waisi hi jaisi Dashboard/Departments (index.html) ki
   sidebar me hoti hai, taake ye page dusre pages jaisa hi dikhe/chale. */
const UI_BUILD="20261116a";
let currentUser = null;
async function loadMe(){
  try{
    currentUser = await fetch("/api/me").then(r=>r.ok?r.json():null);
    if(currentUser && currentUser.username){
      if($("userBadge")) $("userBadge").textContent = `${currentUser.username} · ${currentUser.role}`;
      const isAdmin = currentUser.role === "admin";
      const canConfig = currentUser.role === "admin" || currentUser.role === "operator";
      const perms = currentUser.perms || [];
      const canDataEditor = isAdmin || perms.includes("data_editor");
      const canUserMgmt = isAdmin || perms.includes("user_mgmt");
      const canConnectivity = isAdmin || perms.includes("connectivity");
      if($("navUsers")) $("navUsers").style.display = canUserMgmt ? "" : "none";
      if($("navDataEditor")) $("navDataEditor").style.display = canDataEditor ? "" : "none";
      if($("navConnectivity")) $("navConnectivity").style.display = canConnectivity ? "" : "none";
      ["navSetup","navModels","navLogging"].forEach(id=>{ if($(id)) $(id).style.display = canConfig ? "" : "none"; });
      if($("roleNote")) $("roleNote").textContent = canConfig ? "" : "Viewer access: Dashboard, Departments & Reports";
    }
  }catch(e){}
}
function wireNavToggle(){
  const t=$("navToggle"); if(!t) return;
  if(localStorage.getItem("sg_nav")==="collapsed") document.body.classList.add("nav-collapsed");
  const sync=()=>{ t.textContent=document.body.classList.contains("nav-collapsed")?"▶":"◀"; };
  sync();
  t.addEventListener("click",()=>{
    document.body.classList.toggle("nav-collapsed");
    localStorage.setItem("sg_nav", document.body.classList.contains("nav-collapsed")?"collapsed":"open");
    sync(); setTimeout(()=>window.dispatchEvent(new Event("resize")),60);
  });
}
async function doLogout(){
  try{ await fetch("/api/logout",{method:"POST"}); }catch(e){}
  window.location.href = "/login";
}
async function loadModeBadge(){
  try{
    const s = await fetch("/api/settings").then(r=>r.ok?r.json():null);
    if(s && $("modeBadge")) $("modeBadge").textContent = "Mode: "+(s.simulation_mode?"SIMULATION":"REAL");
  }catch(e){}
}
function markLive(t){
  if($("liveDot")) $("liveDot").style.background=cv("--ok");
  if($("liveText")) $("liveText").textContent="Live · connected";
  if($("lastUpdate")) $("lastUpdate").textContent="updated "+new Date(t).toLocaleTimeString();
}
function markOffline(){
  if($("liveDot")) $("liveDot").style.background=cv("--offline");
  if($("liveText")) $("liveText").textContent="Disconnected";
}

/* Webfont-ready chart fix: IBM Plex local hai lekin font-display:swap ki
   wajah se Chart.js pehli render font-swap se pehle kar sakta hai, jis se
   legends/axis-labels ka spacing ghalat font se measure ho ke "tuta hua"
   dikhta hai — dheeme/flaky network (jaise internet band hone par OS/DNS
   latency) me ye race zyada khulti hai. Fix: fonts ready hote hi redraw. */
if (window.document && document.fonts && document.fonts.ready) {
  document.fonts.ready.then(function () {
    try {
      var insts = (window.Chart && Chart.instances) ? Object.values(Chart.instances) : [];
      insts.forEach(function (c) { try { c.update("none"); } catch (e) {} });
    } catch (e) {}
  });
}
const cv = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const fmt = (v, d = 1) => (v === null || v === undefined || isNaN(v))
  ? "—" : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });

const COL = { irr: "#d97706", tmp: "#dc2626", hum: "#2563eb",
              wnd: "#16a34a", dir: "#9333ea", prs: "#0284c7" };

/* 🎨 patch22 — index ke Appearance modal se save hue colours yahan bhi lagao
   (Irradiance / Amb Temp / Humidity / Wind Speed / Wind Direction / Pressure).
   init() me gauges aur charts banne se PEHLE await kiya jata hai. */
async function applyThemeColors(){
  try{
    const r = await fetch("/api/theme", {cache:"no-store"});
    if(!r.ok) return;
    const m = ((await r.json())||{}).dept_colors || {};
    const map = {"Irradiance":"irr","Amb Temp":"tmp","Humidity":"hum",
                 "Wind Speed":"wnd","Wind Direction":"dir","Pressure":"prs"};
    Object.keys(map).forEach(k=>{ if(m[k]) COL[map[k]] = m[k]; });
    // GAUGE_DEFS ne COL ke values module load par COPY kar liye the — unhe
    // bhi naye colour se update karo (gIrr->irr, gTmp->tmp ... g.slice(1)).
    Object.keys(GAUGE_DEFS).forEach(g=>{
      const k = g.slice(1).toLowerCase();
      if(COL[k]) GAUGE_DEFS[g].color = COL[k];
    });
  }catch(e){}
}

/* 🏭 Plant selection — header wale dropdown ki tarah yahan bhi har API call
   par ?plant= lagta hai, is liye sirf usi plant ka weather station dikhta hai. */
let W_PLANT = "";
function withWPlant(u) {
  if (!W_PLANT || u.indexOf("/api/") < 0 || /[?&]plant=/.test(u)) return u;
  return u + (u.indexOf("?") >= 0 ? "&" : "?") + "plant=" + encodeURIComponent(W_PLANT);
}
async function getJSON(u) {
  const r = await fetch(withWPlant(u), { cache: "no-store" });
  if (r.status === 401) { window.location.href = "/login"; throw new Error("auth"); }
  if (!r.ok) throw new Error(u + " -> " + r.status);
  return r.json();
}
function fmtTime(iso) {
  try { return new Date(iso).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
}
function compass(deg) {
  if (deg === null || deg === undefined || isNaN(deg)) return "—";
  const pts = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
               "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return pts[Math.round(((deg % 360) / 22.5)) % 16];
}

/* ---------------- professional chart defaults ---------------- */
function proTooltip() {
  const o = { backgroundColor: "#ffffff", titleColor: "#111827", bodyColor: "#374151",
           borderColor: cv("--border"), borderWidth: 1, cornerRadius: 8, padding: 10,
           usePointStyle: true, titleFont: { weight: "600", size: 12 },
           bodyFont: { family: "'IBM Plex Mono',monospace", size: 11 },
           position: "cursorSide", xAlign: "left", yAlign: "center",
           caretPadding: 8, animation: false };
  if (window.__sunExternalTooltip) {
    o.enabled = false;
    o.external = window.__sunExternalTooltip;
  }
  return o;
}
function proLegend(display = true) {
  return { display, labels: { color: cv("--text"), usePointStyle: true, pointStyle: "circle",
           boxWidth: 8, boxHeight: 8, padding: 14, font: { size: 11 } } };
}
function proScales(unit, extra) {
  const tc = cv("--text-dim"), grid = cv("--grid") || "#e4e9f0";
  const s = {
    x: { ticks: { color: tc, maxTicksLimit: 8, padding: 8 }, grid: { display: false }, border: { display: false } },
    y: { ticks: { color: tc, maxTicksLimit: 6, padding: 10 }, grid: { color: grid, drawTicks: false },
         border: { display: false }, beginAtZero: true,
         title: { display: !!unit, text: unit || "", color: tc, font: { size: 11 } } }
  };
  return Object.assign(s, extra || {});
}
function fillGradient(color) {
  return (ctx) => {
    const ch = ctx.chart, a = ch.chartArea;
    if (!a) return color + "22";
    const g = ch.ctx.createLinearGradient(0, a.top, 0, a.bottom);
    g.addColorStop(0, color + "3a"); g.addColorStop(1, color + "00");
    return g;
  };
}

/* ---------------- interactive gauges (SVG needle dials) ---------------- */
// zones ascending by `to`; last zone should reach the gauge max.
const GAUGE_DEFS = {
  gIrr: { label: "Irradiance", unit: "W/m²", min: 0, max: 1200, decimals: 0, color: COL.irr,
          zones: [ { to: 200, color: "#94a3b8", name: "Low" },
                   { to: 600, color: "#22c55e", name: "Moderate" },
                   { to: 1000, color: "#f59e0b", name: "High" },
                   { to: 1200, color: "#dc2626", name: "Peak" } ] },
  gTmp: { label: "Temperature", unit: "°C", min: 0, max: 60, decimals: 1, color: COL.tmp,
          zones: [ { to: 15, color: "#38bdf8", name: "Cool" },
                   { to: 30, color: "#22c55e", name: "Comfortable" },
                   { to: 42, color: "#f59e0b", name: "Warm" },
                   { to: 60, color: "#dc2626", name: "Hot" } ] },
  gHum: { label: "Humidity", unit: "%", min: 0, max: 100, decimals: 0, color: COL.hum,
          zones: [ { to: 30, color: "#f59e0b", name: "Dry" },
                   { to: 65, color: "#22c55e", name: "Ideal" },
                   { to: 100, color: "#2563eb", name: "Humid" } ] },
  gWnd: { label: "Wind Speed", unit: "m/s", min: 0, max: 25, decimals: 1, color: COL.wnd,
          zones: [ { to: 5, color: "#22c55e", name: "Calm" },
                   { to: 12, color: "#f59e0b", name: "Breezy" },
                   { to: 25, color: "#dc2626", name: "Strong" } ] },
  gPrs: { label: "Pressure", unit: "hPa", min: 950, max: 1050, decimals: 0, color: COL.prs,
          zones: [ { to: 1000, color: "#38bdf8", name: "Low" },
                   { to: 1020, color: "#22c55e", name: "Normal" },
                   { to: 1050, color: "#f59e0b", name: "High" } ] },
  gDir: { label: "Wind Direction", color: COL.dir, compass: true }
};
const gauges = {};
function initGauges() {
  if (!window.HubGauge) return;
  for (const id in GAUGE_DEFS) {
    if (document.getElementById(id)) gauges[id] = HubGauge.create(id, GAUGE_DEFS[id]);
  }
}

/* ---------------- conditions headline (human summary) ---------------- */
function updateHeadline(v) {
  const el = $("wHeadline"); if (!el) return;
  const parts = [];
  const irr = v.irradiance, t = v.amb_temp, w = v.wind_speed, dir = v.wind_direction;
  if (typeof irr === "number")
    parts.push(irr < 50 ? "Overcast / night" : irr < 300 ? "Cloudy"
             : irr < 700 ? "Partly sunny" : "Clear & sunny");
  if (typeof t === "number") parts.push(`${fmt(t, 1)}°C`);
  if (typeof w === "number") {
    const label = w < 1 ? "Still air" : w < 5 ? "Light breeze"
                : w < 12 ? "Breezy" : "Strong wind";
    parts.push(typeof dir === "number" ? `${label} from ${compass(dir)}` : label);
  }
  el.textContent = parts.length ? parts.join(" · ") : "Awaiting station data…";
}

/* ---------------- live values ---------------- */
let todayPeaks = { irr: null, tMin: null, tMax: null, wMax: null };
async function loadLive() {
  try {
    const d = await getJSON("/api/weather/live");
    const v = d.values || {};
    $("wIrr").textContent = fmt(v.irradiance, 0);
    $("wTmp").textContent = fmt(v.amb_temp, 1);
    $("wHum").textContent = fmt(v.humidity, 0);
    $("wWnd").textContent = fmt(v.wind_speed, 1);
    $("wDir").textContent = fmt(v.wind_direction, 0);
    $("wDirName").textContent = compass(v.wind_direction);
    $("wPrs").textContent = fmt(v.pressure, 0);
    $("wStations").textContent = `${d.online}/${d.total} online`;
    if ($("wSyncState")) $("wSyncState").textContent = `${d.online}/${d.total} stations online`;
    $("wUpdated").textContent = new Date().toLocaleTimeString();

    if (gauges.gIrr) gauges.gIrr.set(v.irradiance);
    if (gauges.gTmp) gauges.gTmp.set(v.amb_temp);
    if (gauges.gHum) gauges.gHum.set(v.humidity);
    if (gauges.gWnd) gauges.gWnd.set(v.wind_speed);
    if (gauges.gPrs) gauges.gPrs.set(v.pressure);
    if (gauges.gDir) gauges.gDir.set(v.wind_direction);

    updateHeadline(v);
    markLive(new Date());
  } catch (e) { console.error(e); markOffline(); }
}


/* ---------------- history charts (per-chart range + CSV export) --------- */
const charts = {};
const RANGE_OPTS = [["today","Today"],["24","Last 24h"],["72","Last 3 days"],
                    ["168","Last 7 days"],["720","Last 30 days"],["custom","Custom…"]];
// "custom" range ek synthetic value `custom:FROM:TO` ki tarah cache/state me chalta
// hai (from/to ISO date strings, jaise "2026-08-01") — is se ye ek normal string
// ki tarah har jagah (cache key, dropdown value) use ho jata hai, alag handling
// nahi chahiye.
function rangeToQuery(val) {
  if (!val || val === "today") return "";
  if (val.indexOf("custom:") === 0) {
    const parts = val.split(":");
    const from = parts[1], to = parts[2];
    if (!from || !to) return "";
    return `from=${encodeURIComponent(new Date(from + "T00:00:00").toISOString())}`
         + `&to=${encodeURIComponent(new Date(to + "T23:59:59").toISOString())}`;
  }
  return `hours=${val}`;
}
// Select ka current effective value — "custom" chuna ho to uske paired From/To
// inputs se `custom:FROM:TO` bana ke deta hai (dono bhare jaane tak "today").
function effectiveRangeVal(selId) {
  const sel = $(selId);
  if (!sel) return "today";
  if (sel.value !== "custom") return sel.value;
  const f = $(selId + "From"), t = $(selId + "To");
  const fv = f && f.value, tv = t && t.value;
  return (fv && tv) ? `custom:${fv}:${tv}` : "today";
}
// "custom" chunte hi date inputs dikhao (aur ghair-custom par chhupao).
function toggleCustomDates(selId) {
  const sel = $(selId), f = $(selId + "From"), t = $(selId + "To");
  if (!sel || !f || !t) return;
  const isCustom = sel.value === "custom";
  f.classList.toggle("hidden", !isCustom);
  t.classList.toggle("hidden", !isCustom);
}

// Combined line chart (all parameters in one chart).
const _COMBINED_SPECS = {
  cAll: { sel: "rAll", unit: "W/m²",
    extra: {
      y1: { position: "right", min: 0, max: 100,
        ticks: { color: cv("--text-dim"), padding: 8, maxTicksLimit: 6 },
        grid: { display: false }, border: { display: false },
        title: { display: true, text: "°C / % / m/s", color: cv("--text-dim"), font: { size: 11 } } },
      y2: { position: "right", min: 0, max: 360, display: false,
        ticks: { display: false }, grid: { display: false }, border: { display: false } },
      yP: { position: "right", offset: true,
        ticks: { color: cv("--text-dim"), padding: 8, maxTicksLimit: 6 },
        grid: { display: false }, border: { display: false }, beginAtZero: false,
        title: { display: true, text: "hPa", color: cv("--text-dim"), font: { size: 11 } } }
    },
    series: (get) => [
      { name: "Irradiance (W/m²)", data: get("irradiance"), color: COL.irr, fill: true },
      { name: "Temperature (°C)", data: get("amb_temp"), color: COL.tmp, axis: "y1" },
      { name: "Humidity (%)", data: get("humidity"), color: COL.hum, axis: "y1" },
      { name: "Wind speed (m/s)", data: get("wind_speed"), color: COL.wnd, axis: "y1" },
      { name: "Wind direction (°)", data: get("wind_direction"), color: COL.dir, axis: "y2", dash: [5, 4] },
      { name: "Pressure (hPa)", data: get("pressure"), color: COL.prs, axis: "yP", dash: [3, 3] }
    ] }
};
// Legacy fallback (if browser cached old HTML with separate charts)
const _LEGACY_SPECS = {
  cIrr: { sel: "rIrr", unit: "W/m²",
    series: (get) => [{ name: "Irradiance", data: get("irradiance"), color: COL.irr, fill: true }] },
  cTmpHum: { sel: "rTmpHum", unit: "°C",
    extra: { y1: { position: "right", ticks: { color: cv("--text-dim"), padding: 8 },
      grid: { display: false }, border: { display: false }, beginAtZero: true,
      title: { display: true, text: "%", color: cv("--text-dim"), font: { size: 11 } } } },
    series: (get) => [
      { name: "Temperature", data: get("amb_temp"), color: COL.tmp },
      { name: "Humidity", data: get("humidity"), color: COL.hum, axis: "y1" } ] },
  cWind: { sel: "rWind", unit: "m/s",
    extra: { y1: { position: "right", min: 0, max: 360,
      ticks: { color: cv("--text-dim"), padding: 8, stepSize: 90 },
      grid: { display: false }, border: { display: false },
      title: { display: true, text: "°", color: cv("--text-dim"), font: { size: 11 } } } },
    series: (get) => [
      { name: "Wind speed", data: get("wind_speed"), color: COL.wnd, fill: true },
      { name: "Direction", data: get("wind_direction"), color: COL.dir, axis: "y1", dash: [5, 4] } ] },
  cPrs: { sel: "rPrs", unit: "hPa",
    series: (get) => [{ name: "Pressure", data: get("pressure"), color: COL.prs, fill: true }] }
};
const CHART_SPECS = document.getElementById('cAll') ? _COMBINED_SPECS
                  : (document.getElementById('cIrr') ? _LEGACY_SPECS : _COMBINED_SPECS);
const lastData = {};   // canvasId -> { labels:[iso], series:[{name,data}] } for CSV export

async function fetchTimeseries(val) {
  const q = rangeToQuery(val);
  const d = await getJSON(`/api/weather/timeseries${q ? "?" + q : ""}`);
  const raw = d.labels || [];
  const get = (tag) => {
    const ds = (d.datasets || []).find(x => x.key === tag)
            || (d.datasets || []).find(x => (x.label || "").toLowerCase().replace(/ /g, "_") === tag);
    return ds ? ds.data : [];
  };
  return { raw, labels: raw.map(fmtTime), get };
}
// Chart destroy+recreate har refresh par MEHNGA hai (naya canvas context,
// poora layout/paint dobara) — is se scroll karte waqt page hang/lag hota
// tha. Chart.js ka .update() isi maqsad ke liye hai.
function upsertChart(existing, canvasId, cfg) {
  const canvas = $(canvasId);
  if (!canvas) return existing || null;
  if (existing && existing.canvas === canvas) {
    existing.data = cfg.data;
    existing.options = cfg.options;
    existing.update("none");
    return existing;
  }
  if (existing) { try { existing.destroy(); } catch (e) {} }
  return new Chart(canvas, cfg);
}
function renderChart(id, spec, ts) {
  const series = spec.series(ts.get);
  const datasets = series.map(s => ({
    label: s.name, data: s.data, borderColor: s.color,
    backgroundColor: s.fill ? fillGradient(s.color) : "transparent",
    borderWidth: s.dash ? 1.5 : 2, borderDash: s.dash || [], tension: .35,
    fill: !!s.fill, pointRadius: 0, pointHoverRadius: 4, spanGaps: true,
    yAxisID: s.axis || "y"
  }));
  charts[id] = upsertChart(charts[id], id, {
    type: "line", data: { labels: ts.labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, resizeDelay: 200, animation: false,
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 6, right: 10, bottom: 0, left: 2 } },
      plugins: { legend: proLegend(datasets.length > 1), tooltip: proTooltip() },
      scales: proScales(spec.unit, spec.extra)
    }
  });
  lastData[id] = { labels: ts.raw, series: series.map(s => ({ name: s.name, data: s.data })) };
}
async function loadChart(id, getTS) {
  try {
    const spec = CHART_SPECS[id];
    const val = effectiveRangeVal(spec.sel);
    const ts = await (getTS ? getTS(val) : fetchTimeseries(val));
    renderChart(id, spec, ts);
    return ts;
  } catch (e) { console.error(e); }
}
function updatePeaks(get) {
  const num = a => (a || []).filter(x => typeof x === "number");
  const iv = num(get("irradiance")), tv = num(get("amb_temp")), wv = num(get("wind_speed"));
  $("wIrrPeak").textContent = iv.length ? fmt(Math.max(...iv), 0) + " W/m²" : "—";
  $("wTmpMin").textContent = tv.length ? fmt(Math.min(...tv), 1) + "°" : "—";
  $("wTmpMax").textContent = tv.length ? fmt(Math.max(...tv), 1) + "°" : "—";
  $("wWndMax").textContent = wv.length ? fmt(Math.max(...wv), 1) + " m/s" : "—";
}
async function loadHistory() {
  // Ek hi range ke charts ke liye ek hi fetch (cache) — faltoo requests na jayein.
  const cache = {};
  const getTS = (val) => (cache[val] = cache[val] || fetchTimeseries(val));
  await Promise.all(Object.keys(CHART_SPECS).map(id => loadChart(id, getTS)));
  try { updatePeaks((await getTS("today")).get); } catch (e) { /* peaks optional */ }
}

/* ---------------- CSV export ---------------- */
function csvCell(v) {
  v = (v === null || v === undefined) ? "" : String(v);
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
function exportChart(id) {
  const c = lastData[id];
  if (!c || !c.labels.length) return;
  const header = ["Time", ...c.series.map(s => s.name)];
  const rows = c.labels.map((lab, i) =>
    [lab, ...c.series.map(s => (s.data[i] === null || s.data[i] === undefined ? "" : s.data[i]))]);
  const csv = [header, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const rangeTag = effectiveRangeVal(CHART_SPECS[id].sel).replace(/[:\\/]/g, "-");
  a.download = `weather_${id}_${rangeTag}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* Saare din (01-31) x-axis par dikhao — kWh charts jaisa (zaroori par rotate). */
const WEATHER_ALL_X = { ticks: { color: cv("--text-dim"), padding: 8,
  autoSkip:false, minRotation:0, maxRotation:90, font:{size:9} },
  grid: { display:false }, border: { display:false } };

/* ---------------- daily summary (full month) ---------------- */
async function loadDaily() {
  try {
    const d = await getJSON(`/api/weather/daily?month=${$("wMonth").value}`);
    const labels = d.labels || [];
    if (document.getElementById('bAll')) {
      // Combined STACKED: 1 din = 1 bar, teeno tags ek doosre ke upar segments.
      charts.bAll = upsertChart(charts.bAll, "bAll", {
        type: "bar",
        data: { labels, datasets: [
          { type: "bar", label: "Peak irradiance (W/m²)", data: d.irradiance_peak || [],
            backgroundColor: COL.irr, borderRadius: 2, maxBarThickness: 30, yAxisID: "y", order: 1 },
          { type: "bar", label: "Max temp (°C)", data: d.temp_max || [],
            backgroundColor: COL.tmp, borderRadius: 2, maxBarThickness: 30, yAxisID: "y", order: 2 },
          { type: "bar", label: "Max humidity (%)", data: d.humidity_max || [],
            backgroundColor: COL.hum, borderRadius: 2, maxBarThickness: 30, yAxisID: "y", order: 3 }
        ] },
        options: { responsive: true, maintainAspectRatio: false, resizeDelay: 200, animation: false,
          interaction: { mode: "index", intersect: false },
          layout: { padding: { top: 6, right: 8, bottom: 0, left: 2 } },
          plugins: { legend: proLegend(true),
            tooltip: Object.assign(proTooltip(), { callbacks: {
              title: (items) => items && items[0] && items[0].label != null ? String(items[0].label) : "",
              label: (c) => {
                if (c.dataset.label.indexOf("humidity") >= 0) return `${c.dataset.label}: ${fmt(c.parsed.y, 0)} %`;
                if (c.dataset.label.indexOf("temp") >= 0) return `${c.dataset.label}: ${fmt(c.parsed.y, 1)} °C`;
                return `${c.dataset.label}: ${fmt(c.parsed.y, 0)} W/m²`;
              }
            } }) },
          scales: {
            x: { stacked: true,
                 ticks: { color: cv("--text-dim"), padding: 8,
                   autoSkip:false, minRotation:0, maxRotation:90, font:{size:9} },
                 grid: { display: false }, border: { display: false } },
            y: { stacked: true, beginAtZero: true,
                 ticks: { color: cv("--text-dim"), maxTicksLimit: 6, padding: 10 },
                 grid: { color: cv("--grid") || "#e4e9f0", drawTicks: false },
                 border: { display: false },
                 title: { display: true, text: "irradiance + temp + humidity (stacked)",
                          color: cv("--text-dim"), font: { size: 11 } } }
          } }
      });
    } else {
      // Legacy fallback (old cached HTML with separate bar charts)
      charts.bIrr = upsertChart(charts.bIrr, "bIrr", {
        type: "bar", data: { labels, datasets: [
          { label: "Peak irradiance", data: d.irradiance_peak || [],
            backgroundColor: COL.irr, borderRadius: 3, maxBarThickness: 22 }] },
        options: { responsive: true, maintainAspectRatio: false, resizeDelay: 200, animation: false,
          interaction: { mode: "index", intersect: false },
          layout: { padding: { top: 6, right: 8, bottom: 0, left: 2 } },
          plugins: { legend: proLegend(false),
            tooltip: Object.assign(proTooltip(), { callbacks: {
              title: (items) => items && items[0] && items[0].label != null ? String(items[0].label) : "",
              label: (c) => `${c.dataset.label}: ${fmt(c.parsed.y, 0)} W/m²`
            } }) },
          scales: proScales("W/m²", { x: WEATHER_ALL_X }) }
      });
      charts.bTmp = upsertChart(charts.bTmp, "bTmp", {
        type: "bar",
        data: { labels, datasets: [
          { type: "bar", label: "Max temp", data: d.temp_max || [],
            backgroundColor: COL.tmp, borderRadius: 3, maxBarThickness: 20, order: 2 },
          { type: "line", label: "Max humidity", data: d.humidity_max || [],
            borderColor: COL.hum, backgroundColor: "transparent", yAxisID: "y1",
            borderWidth: 2, tension: .3, pointRadius: 0, pointHoverRadius: 3, spanGaps: false, order: 1 }
        ] },
        options: { responsive: true, maintainAspectRatio: false, resizeDelay: 200, animation: false,
          interaction: { mode: "index", intersect: false },
          layout: { padding: { top: 6, right: 8, bottom: 0, left: 2 } },
          plugins: { legend: proLegend(true),
            tooltip: Object.assign(proTooltip(), { callbacks: {
              title: (items) => items && items[0] && items[0].label != null ? String(items[0].label) : "",
              label: (c) => c.dataset.label === "Max humidity"
                ? `${c.dataset.label}: ${fmt(c.parsed.y, 0)} %`
                : `${c.dataset.label}: ${fmt(c.parsed.y, 1)} °C`
            } }) },
          scales: proScales("°C", {
            x: WEATHER_ALL_X,
            y1: { position: "right", min: 0, max: 100, beginAtZero: true,
                  ticks: { color: cv("--text-dim"), padding: 8, stepSize: 25 },
                  grid: { display: false }, border: { display: false },
                  title: { display: true, text: "%", color: cv("--text-dim"), font: { size: 11 } } }
          }) }
      });
    }
  } catch (e) { console.error(e); }
}

/* ---------------- init ---------------- */
/* 🏭 PLANT dropdown — kaunse plant ka weather station dikhana hai.
   Selection SAME localStorage key par rehti hai jo header wale dropdown
   (index.html) use karta hai — ek jagah badlo, dono jagah yaad rahe. */
async function initPlantSelect() {
  const sel = $("wPlant");
  if (!sel) return;
  let plants = [];
  try {
    const r = await fetch("/api/inverters", { cache: "no-store" });   // bina filter
    const d = r.ok ? await r.json() : null;
    const list = (d && d.inverters) || [];
    plants = [...new Set(list.map(x => (((x && x.plant) || "HUB Plant") + "").trim())
                          .filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
  } catch (e) { plants = []; }
  const key = "selPlant:" + ((currentUser && currentUser.username) || "global");
  let saved = "";
  try { saved = localStorage.getItem(key) || ""; } catch (e) { saved = ""; }
  // 🏭 patch17 — yahan "All plants" option HI nahi: hamesha EK hi plant.
  // Saved selection "" (All plants) ho to pehle plant par fallback —
  // localStorage me jaan-boojh kar write NAHI (header wala "All plants"
  // rehne dete hain; Plant Overview par weather wahi chhupata hai).
  W_PLANT = plants.indexOf(saved) >= 0 ? saved : (plants[0] || "");
  sel.innerHTML = plants.map(p => `<option value="${p}">${p}</option>`).join("");
  sel.value = W_PLANT;
  // Header wala rule: sirf EK plant wale user ko dropdown ki zaroorat nahi.
  sel.style.display = plants.length > 1 ? "" : "none";
  sel.addEventListener("change", () => {
    W_PLANT = sel.value || "";
    try { localStorage.setItem(key, W_PLANT); } catch (e) {}
    loadLive(); loadHistory(); loadDaily();      // foran usi plant ka data
  });
}

(async function init() {
  Chart.defaults.font.family = "'IBM Plex Sans', system-ui, sans-serif";
  Chart.defaults.font.size = 11;
  Chart.defaults.elements.line.borderCapStyle = "round";

  const now = new Date();
  $("wMonth").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  // Har chart ke range-dropdown ko options se bhar do + global wRange bhi.
  const fillOpts = (selEl, def) => {
    selEl.innerHTML = RANGE_OPTS.map(([v, t]) =>
      `<option value="${v}"${v === def ? " selected" : ""}>${t}</option>`).join("");
  };
  Object.values(CHART_SPECS).forEach(sp => { const el = $(sp.sel); if (el) fillOpts(el, "today"); });
  if ($("wRange")) fillOpts($("wRange"), "today");

  if ($("uiBuild")) $("uiBuild").textContent = "build " + UI_BUILD;

  await applyThemeColors();   // 🎨 saved colours — gauges/charts banne se PEHLE
  initGauges();
  wireNavToggle();
  await loadMe();              // pehle user (plant key ke liye)...
  try { await initPlantSelect(); } catch (e) {}   // ...phir 🏭 dropdown, uske BAAD data
  loadModeBadge();
  if ($("logoutBtn")) $("logoutBtn").addEventListener("click", doLogout);
  loadLive(); loadHistory(); loadDaily();

  // Per-chart range change -> date-inputs show/hide, aur (custom na ho to) foran
  // reload. "custom" chunne par dono dates bharne tak reload nahi hota.
  Object.keys(CHART_SPECS).forEach(id => {
    const selId = CHART_SPECS[id].sel;
    const sel = $(selId);
    if (sel) sel.addEventListener("change", () => {
      toggleCustomDates(selId);
      if (sel.value !== "custom") loadChart(id);
    });
    const f = $(selId + "From"), t = $(selId + "To");
    // dono dates set hote hi khud reload ho jaye (Apply button ki zaroorat nahi)
    [f, t].forEach(el => { if (el) el.addEventListener("change", () => {
      if (sel && sel.value === "custom" && f.value && t.value) loadChart(id);
    }); });
    const btn = $("x" + id.slice(1));   // cIrr -> xIrr
    if (btn) btn.addEventListener("click", () => exportChart(id));
  });

  // Global range = master: sab charts ko usi range (aur custom ho to usi date
  // range) par set kar ke reload karta hai.
  function applyMasterRange(val, from, to) {
    Object.values(CHART_SPECS).forEach(sp => {
      const el = $(sp.sel); if (!el) return;
      el.value = val;
      if (val === "custom") {
        if ($(sp.sel + "From")) $(sp.sel + "From").value = from || "";
        if ($(sp.sel + "To")) $(sp.sel + "To").value = to || "";
      }
      toggleCustomDates(sp.sel);
    });
    if (val !== "custom" || (from && to)) loadHistory();
  }
  if ($("wRange")) $("wRange").addEventListener("change", () => {
    const v = $("wRange").value;
    toggleCustomDates("wRange");
    if (v !== "custom") applyMasterRange(v);
    // custom chuna ho to header ki apni dates bharne tak intezar karo
  });
  ["wRangeFrom", "wRangeTo"].forEach(id => {
    const el = $(id); if (el) el.addEventListener("change", () => {
      const f = $("wRangeFrom").value, t = $("wRangeTo").value;
      if ($("wRange").value === "custom" && f && t) applyMasterRange("custom", f, t);
    });
  });

  $("wMonth").addEventListener("change", loadDaily);
  $("wRefresh").addEventListener("click", () => { loadLive(); loadHistory(); loadDaily(); });

  // Live cards = poll_interval par, historical charts = log_interval par
  getJSON("/api/logging").then(d=>{
    setInterval(loadLive, Math.max(5,(d.poll_interval||5))*1000);
    setInterval(loadHistory, Math.max(5,(d.log_interval||d.poll_interval||300))*1000);
  }).catch(()=>{
    setInterval(loadLive, 5000);
    setInterval(loadHistory, 300000);
  });
})();
