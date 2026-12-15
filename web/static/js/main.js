/* =========================================================================
   main.js - HUB Amp-Temp dashboard client
   - Live data fetch + KPIs/charts/grid/modal
   - Setup: Modbus settings, inverter CRUD, Test Connection, register maps
   - Customizable dashboard (widget show/hide, refresh, theme) via localStorage
   ========================================================================= */
"use strict";

/* -------------------------------------------------------------------------
   Webfont-ready chart fix
   ---------------------------------------------------------------------------
   IBM Plex fonts local hain (koi internet nahi chahiye), lekin `font-display:
   swap` ki wajah se browser text FORAN ek fallback font se dikhata hai aur
   asal font load hote hi swap karta hai. Chart.js legends/axis-labels/ticks
   ka text CANVAS par measure karta hai — agar ye measurement swap se PEHLE ho
   jaye to spacing/alignment us fallback font ke hisaab se reh jati hai, jo
   asal (thodi chaudi/patli) IBM Plex se mismatch kar ke layout "tuta hua"
   dikhata hai. Ye race dheeme/flaky network (misal PC ka internet band hone
   par OS/DNS latency badhna) me zyada khulti hai. Fix: fonts poori tarah
   ready hote hi har mojood chart ko ek dafa redraw karo (sahi metrics se).
   ------------------------------------------------------------------------- */
if (window.document && document.fonts && document.fonts.ready) {
  document.fonts.ready.then(function () {
    try {
      var insts = (window.Chart && Chart.instances) ? Object.values(Chart.instances) : [];
      insts.forEach(function (c) { try { c.update("none"); } catch (e) {} });
    } catch (e) {}
  });
}

/* Build stamp — sidebar me nazar aata hai. Agar ye purana dikhe to browser ne
   purani file cache ki hui hai (Ctrl+Shift+R karein). */
const UI_BUILD="20260901j";

/* Tooltip position + external HTML tip: tooltip-side.js (chart se bahir bhi). */
(function registerSideTooltip(){
  try{
    if(window.Chart && Chart.Tooltip && Chart.Tooltip.positioners){
      Chart.Tooltip.positioners.cursorSide = function(items, evt){
        if(evt && evt.x != null && evt.y != null){
          this.__sunLastEvt = evt;
          return { x: evt.x + 2, y: evt.y, xAlign: "left", yAlign: "center" };
        }
        if(this.__sunLastEvt && this.__sunLastEvt.x != null){
          return { x: this.__sunLastEvt.x + 2, y: this.__sunLastEvt.y, xAlign: "left", yAlign: "center" };
        }
        if(items && items.length && items[0].element){
          return { x: items[0].element.x, y: items[0].element.y, xAlign: "left", yAlign: "center" };
        }
        return false;
      };
      Chart.defaults.plugins = Chart.defaults.plugins || {};
      Chart.defaults.plugins.tooltip = Chart.defaults.plugins.tooltip || {};
      Chart.defaults.plugins.tooltip.position = "cursorSide";
      Chart.defaults.plugins.tooltip.xAlign = "left";
      Chart.defaults.plugins.tooltip.yAlign = "center";
      Chart.defaults.plugins.tooltip.caretPadding = 8;
      Chart.defaults.plugins.tooltip.animation = false;
      Chart.defaults.plugins.tooltip.titleColor = "#111827";
      Chart.defaults.plugins.tooltip.bodyColor = "#374151";
      Chart.defaults.plugins.tooltip.footerColor = "#111827";
      Chart.defaults.plugins.tooltip.backgroundColor = "#ffffff";
      if(window.__sunExternalTooltip){
        Chart.defaults.plugins.tooltip.enabled = false;
        Chart.defaults.plugins.tooltip.external = window.__sunExternalTooltip;
      }
      // ---- professional defaults (mode-independent) ----
      Chart.defaults.font.family = "'IBM Plex Sans', system-ui, -apple-system, sans-serif";
      Chart.defaults.font.size = 11;
      Chart.defaults.plugins.legend.labels.usePointStyle = true;
      Chart.defaults.plugins.legend.labels.pointStyle = "circle";
      Chart.defaults.plugins.legend.labels.boxWidth = 8;
      Chart.defaults.plugins.legend.labels.boxHeight = 8;
      Chart.defaults.plugins.legend.labels.padding = 16;
      Chart.defaults.elements.line.tension = 0.35;
      Chart.defaults.elements.line.borderCapStyle = "round";
      Chart.defaults.elements.point.hoverRadius = 4;
      Chart.defaults.elements.point.hitRadius = 8;
      Chart.defaults.plugins.tooltip.cornerRadius = 8;
      Chart.defaults.plugins.tooltip.padding = 10;
      Chart.defaults.plugins.tooltip.boxPadding = 6;
      Chart.defaults.plugins.tooltip.usePointStyle = true;
      Chart.defaults.plugins.tooltip.borderWidth = 1;
      // Crisp text/values on high-DPI aur Windows scaling (125%/150%): canvas ko
      // asal screen pixel ratio par render karo (min 2) -> chhote values blurry na hon.
      Chart.defaults.devicePixelRatio = Math.max(2, window.devicePixelRatio || 1);
    }
  }catch(e){ /* Chart abhi load nahi -> defaults chalenge */ }
})();

/* Browser zoom ya monitor scaling badle to charts crisp rehne ke liye ratio update */
(function(){
  try{
    let _lastDpr = window.devicePixelRatio || 1;
    window.addEventListener("resize", ()=>{
      const d = window.devicePixelRatio || 1;
      if(Math.abs(d-_lastDpr) > 0.01 && window.Chart){
        _lastDpr = d;
        Chart.defaults.devicePixelRatio = Math.max(2, d);
      }
    });
  }catch(e){}
})();

const STATUS_COLOR = { Normal:cv("--ok"), Warning:cv("--warn"), Offline:cv("--offline"), Unknown:cv("--offline") };

const WIDGETS = [
  { key:"power",       label:"KPI · Active Power",     el:"kpiCard-power" },
  { key:"energy",      label:"KPI · Energy Today",     el:"kpiCard-energy" },
  { key:"online",      label:"KPI · Online Inverters", el:"kpiCard-online" },
  { key:"alarms",      label:"KPI · Active Alarms",    el:"kpiCard-alarms" },
  { key:"chart",       label:"Generation Chart",       el:"widget-chart" },
  { key:"departments", label:"Department Breakdown",   el:"widget-departments" },
  { key:"alarmsList",  label:"Alarms List",            el:"widget-alarms" },
];
const MAP_FIELDS = ["ac_power","ac_voltage","ac_current","frequency","temperature",
  "dc_voltage","total_kwh",
  ...Array.from({length:20},(_,i)=>`string${i+1}_dc_volt`),
  "out_voltage_l1","out_voltage_l2","out_voltage_l3","out_current_l1","out_current_l2","out_current_l3",
  "in_voltage_l1","in_voltage_l2","in_voltage_l3","in_current_l1","in_current_l2","in_current_l3",
  "irradiance","amb_temp","humidity","wind_speed","wind_direction","pressure"];

let detailTag="power_kw", lastDetailData=null;
let genChart=null, effChart=null, wxChart=null, plantDailyChart=null, plantMonthlyChart=null,
    poGenChart=null, poEffChart=null, poWxChart=null, poDailyChart=null, poMonthlyChart=null,
    detailChart=null, dailyChart=null, monthlyChart=null, allInverters=[], modelsCache=[], refreshTimer=null, editingId=null, editingModel=null, editingUser=null, currentUser=null, detailInvId=null;

/* ---------------- helpers ---------------- */
function cv(n){ return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function $(id){ return document.getElementById(id); }
function gotoLogin(){ window.location.href="/login"; }
/* 🏭 Plant selection: header dropdown ki value har GET API call me ?plant=
   ban kar jaati hai — backend scope_cond() use lagata hai, is liye ek hi
   jagah se saare views (dashboard / plant overview / departments / live
   summary / reports / setup) filter ho jaate hain.
   getJSON(u, true) = bina filter (allowed-plant list, assignment UI). */
let selPlant="", plantChoices=[];
function withPlant(u){
  if(!selPlant || !/^\/api\//.test(u) || /[?&]plant=/.test(u)) return u;
  return u + (u.indexOf("?")>=0 ? "&" : "?") + "plant=" + encodeURIComponent(selPlant);
}
function plantQ(){ return selPlant ? "&plant="+encodeURIComponent(selPlant) : ""; }
/* 🏭 patch17 — Plant Overview: "All plants" par weather KPI card + Weather
   Station chart + dono charts ki irradiance line SAB chhup jaati hain.
   Ek plant chuna ho (ya scope me hi 1 plant ho) -> sab dikhta hai. */
function poWeatherVisible(){ return !!selPlant || plantChoices.length<=1; }
function togglePoWeather(show){
  ["pokpiWeatherCard","poWxCard"].forEach(id=>{ const el=$(id); if(el) el.classList.toggle("hidden",!show); });
  const k=$("widget-kpis2");            // 5 KPI -> 4: grid bhi adjust
  if(k){ k.classList.toggle("lg:grid-cols-5",!!show); k.classList.toggle("lg:grid-cols-4",!show); }
  const g=$("poChartGrid");             // 3 charts -> 2
  if(g){ g.classList.toggle("xl:grid-cols-3",!!show); g.classList.toggle("xl:grid-cols-2",!show); }
}
async function getJSON(u, noPlant){ const r=await fetch(noPlant?u:withPlant(u)); if(r.status===401){ gotoLogin(); throw new Error("auth"); } if(!r.ok) throw new Error(u+" -> "+r.status); return r.json(); }
async function send(u,method,body){
  const m=(method||"GET").toUpperCase();
  const r=await fetch(m==="GET"?withPlant(u):u,{method:m,headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):null});
  if(r.status===401){ gotoLogin(); throw new Error("auth"); } const d=await r.json().catch(()=>({})); if(!r.ok) throw new Error(d.error||(u+" "+r.status)); return d; }
function fmt(n,d=1){ return (n??0).toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d}); }
function fmtTime(iso){ try{ return new Date(iso).toLocaleString([], {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}); }catch{ return iso; } }
function fmtDateTime(iso){ try{ return new Date(iso).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}); }catch{ return iso; } }
function prettyTag(t){
  // Raw register-map tag key -> readable label (AC/DC/kWh/L1 special-cases,
  // baaqi title-case). Har lafz alag se handle hota hai — purana substring
  // replace (/dc volt/) "dc_voltage" ko "DC Vage" bana deta tha.
  if (!t) return t;
  return t.replace(/_/g," ").trim().split(/\s+/).map(w=>{
    const up = w.toUpperCase();
    if (up==="DC" || up==="AC") return up;
    if (up==="KWH") return "kWh";
    if (/^l\d+$/i.test(w)) return "L"+w.slice(1);
    return w.charAt(0).toUpperCase()+w.slice(1).toLowerCase();
  }).join(" ");
}
function toast(msg,kind="ok"){
  const bg = kind==="err" ? "#7f1d1d" : (kind==="warn"?"#78350f":"var(--surface-2)");
  const el=document.createElement("div"); el.className="toast-item surface"; el.style.background=bg;
  el.textContent=msg; $("toast").appendChild(el); setTimeout(()=>el.remove(),4200);
}

/* KPI cards: EK delegated click listener MODULE LOAD PAR hi lagta hai (init()
   se pehle), taake init me kisi bhi galti ki wajah se card ka click toota na
   rahe. Card ke data-kpi-href par click -> wahan navigate. Agar kisi card par
   data-kpi-href na ho to data-kpi-kind ke default mapping se. Button/input/
   link ke andar ka click kabhi navigate nahi karta. */
const KPI_FALLBACK={power:"/dashboard2", energy:"/reports", eff:"/dashboard2",
  weather:"/weather", online:"/departments", nominal:"/setup"};
document.addEventListener("click",(e)=>{
  if(adjustMode) return;
  if(e.target.closest && e.target.closest("button,select,input,a")) return;
  const c=e.target.closest && e.target.closest("[data-kpi-href],[data-kpi-kind]");
  if(!c || !c.classList || !c.classList.contains("kpi-click")) return;
  const href=c.dataset.kpiHref || KPI_FALLBACK[c.dataset.kpiKind];
  if(href) window.location.href=href;
});

/* ---------------- nav + view loaders ---------------- */
let activeView="dashboard", adjustMode=false, deptData=[], deptExpanded=new Set();
/* chart layout adjustment (reorder + rename) is ADMIN-only */
function canAdjust(){ return !!(currentUser && currentUser.role==="admin"); }
function applyAdjustPerms(){
  const ok=canAdjust();
  document.querySelectorAll(".d2adjust").forEach(b=>{ b.style.display = ok ? "" : "none"; });
  ["adjustBtn","adjustSave","adjustCancel"].forEach(id=>{ if($(id)) $(id).style.display = ok ? "" : "none"; });
  if(!ok){
    document.querySelectorAll(".d2ord").forEach(p=>{ p.classList.add("hidden"); p.innerHTML=""; });
    document.querySelectorAll(".d2title").forEach(h=>{ h.removeAttribute("contenteditable"); h.style.cursor="default"; });
    if(adjustMode) setAdjust(false);
  }
}
const VIEW_TITLES={
  dashboard:["Department Overview","Department-wise real-time generation across all departments"],
  "plant-overview":["Plant Overview","Whole-plant totals — power, efficiency & energy"],
  dashboard2:["Live Summary","Department & inverter live kW / efficiency"],
  departments:["Departments","Live status & realtime data, grouped by department"],
  setup:["Setup","Inverters & devices"],
  models:["Register Maps","Custom Modbus register maps (saved to Excel)"],
  logging:["Data Logging","Logging configuration (saved to Excel)"],
  alarms:["Alarms","Device events (connect / disconnect / enable / disable) + value limit alarms"],
  reports:["Reports","Professional reports — daily / monthly / yearly, PDF export"],
  connectivity:["Reports Email","Scheduled report delivery by email"],
  users:["User Management","Access control (saved to Excel)"]
};
function viewLoader(v){
  return ({dashboard:loadDashboard, "plant-overview":loadPlantOverview, dashboard2:loadDashboard2, departments:loadDepartments, setup:loadSetup,
           models:loadModelsPage, logging:loadLogging, users:loadUsers, reports:loadReports, connectivity:loadConnectivity,
           alarms:loadAlarms})[v]||(()=>{});
}
function navTo(v){
  activeView=v;
  // sidebar ki "🏠 Dashboard" link ab Plant Overview par jaati hai — department
  // aur live summary pages par bhi wahi sidebar item active dikhna chahiye.
  const navv=(v==="dashboard"||v==="dashboard2")?"plant-overview":v;
  document.querySelectorAll(".navlink").forEach(l=>l.classList.toggle("active",l.dataset.view===navv));
  document.querySelectorAll(".view").forEach(s=>s.classList.remove("active"));
  const sec=$("view-"+v); if(sec) sec.classList.add("active");
  const t=VIEW_TITLES[v]||[v,""];        // title na mile to bhi page na toote
  $("viewTitle").textContent=t[0]; $("viewSub").textContent=t[1];
  syncPlantSelForView(v);   // 🏭 patch17 — is view ke hisaab se dropdown options
  viewLoader(v)();
}
function setupNav(){
  /* Sidebar links are real page URLs now (full navigation) — no in-page switching. */
}

/* ---------------- theme ---------------- */
function applyTheme(){ document.documentElement.setAttribute("data-theme","light"); }  // light mode only
function destroyDashCharts(){ [genChart,effChart,wxChart,plantDailyChart,plantMonthlyChart,poGenChart,poEffChart,poWxChart,poDailyChart,poMonthlyChart].forEach(c=>{try{c&&c.destroy();}catch(e){}}); genChart=effChart=wxChart=plantDailyChart=plantMonthlyChart=null; poGenChart=poEffChart=poWxChart=poDailyChart=poMonthlyChart=null; }
function isModalOpen(id){ return $(id).classList.contains("open"); }
const PALETTE=()=>["#f5a623","#38bdf8","#22c55e","#a855f7","#ef4444","#0ea5e9","#f97316","#10b981","#e879f9","#facc15","#fb7185","#4ade80"];
let COLOR_REG={}, COLOR_I=0;
function colorIdxFor(name){ if(!(name in COLOR_REG)){ COLOR_REG[name]=COLOR_I++; } return COLOR_REG[name]; }
/* user-selected per-department colors (from /api/theme) win over the auto palette */
let DEPT_COLORS={}, THEME_DEPTS=[];
function colorFor(name){ if(DEPT_COLORS[name]) return DEPT_COLORS[name]; const p=PALETTE(); return p[colorIdxFor(name)%p.length]; }

/* ---- accent color: apply live + pick readable ink automatically ---- */
function _hx(h){ h=(h||"").replace("#",""); return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)]; }
function _lum(h){ const [r,g,b]=_hx(h).map(v=>{ v/=255; return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4); }); return .2126*r+.7152*g+.0722*b; }
function _darken(h,amt){ const c=_hx(h).map(v=>Math.max(0,Math.round(v*(1-amt)))); return "#"+c.map(v=>v.toString(16).padStart(2,"0")).join(""); }
function applyAccent(hex){ if(!/^#[0-9a-fA-F]{6}$/.test(hex||"")) return; const s=document.documentElement.style;
  s.setProperty("--accent",hex); s.setProperty("--accent-strong",_darken(hex,.22));
  s.setProperty("--accent-ink", _lum(hex)>.42 ? "#08201d" : "#ffffff"); }
// Chart colours ka CANONICAL order. loadTheme init me charts se PEHLE chalta
// hai (await), isliye "Plant" + weather tags + departments ko hamesha EK HI
// palette slot milta hai. Pehle yeh first-seen counter (COLOR_I++) par tha —
// kaunsa chart pehle colorFor() call kare uski race se slot badalta tha, aur
// Plant Overview ke colours har page-load par khud badal jate the ("auto change").
function seedColorRegistry(){
  const seed=(n)=>{ if(n && !(n in COLOR_REG)) COLOR_REG[n]=COLOR_I++; };
  seed("Plant");   // Plant Overview ki hero series (gen/eff/daily/monthly — 4 charts)
  ["Irradiance","Amb Temp","Humidity","Wind Speed","Wind Direction","Pressure"].forEach(seed);
  THEME_DEPTS.forEach(seed);   // fallback only — DEPT_COLORS (user picks) pehle aate hain
}
async function loadTheme(){
  seedColorRegistry();          // Plant + weather tags API fail ho to bhi stable rahen
  try{ const t=await getJSON("/api/theme");
  DEPT_COLORS=t.dept_colors||{}; THEME_DEPTS=t.departments||[]; if(t.accent) applyAccent(t.accent);
  seedColorRegistry();          // departments bhi add — idempotent
}catch(e){}
  // 🏭 plant-series (Plant Overview ki multi-line + stacked bars) ko bhi ek
  // STABLE palette slot — warna color pehli-nazar par assign hota aur page
  // load ke order se badal jata tha.
  (plantChoices||[]).forEach(n=>{ if(n && !(n in COLOR_REG)) COLOR_REG[n]=COLOR_I++; });
}

/* Light mode only — dark mode removed. currentMode() stays for chart styling. */
function currentMode(){ return "light"; }
function dl(url){ const a=document.createElement("a"); a.href=withPlant(url); a.rel="noopener"; document.body.appendChild(a); a.click(); a.remove(); }
function exportUrl(base,q){ return base+"?"+(q?q+"&":"")+"format=xlsx"; }

/* date-range from a quick/custom control trio (returns query string or "") */
function rangeFromControls(quickId,fromId,toId){
  const q=$(quickId).value;
  if(q==="today"||!q) return "";
  if(q!=="custom") return `hours=${q}`;
  const f=$(fromId).value,t=$(toId).value;
  if(!f||!t) return "";
  return `from=${encodeURIComponent(new Date(f+"T00:00:00").toISOString())}&to=${encodeURIComponent(new Date(t+"T23:59:59").toISOString())}`;
}

/* ============================================================ DASHBOARD */

async function loadDashboard(){
  const now=new Date();
  if(!$("dashMonth").value) $("dashMonth").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  if(!$("dashYear").options.length){ $("dashYear").innerHTML=Array.from({length:10},(_,i)=>2026+i).map(x=>`<option value="${x}" ${x===now.getFullYear()?'selected':''}>${x}</option>`).join(""); }
  await Promise.all([loadDashLive(), refreshCharts()]);
}
async function loadDashLive(pfx=""){
  try{
    const s=await getJSON("/api/dashboard/summary");
    $(pfx+"kpiPower").innerHTML=`${fmt(s.total_power_kw)} <span class="text-base">kW</span>`;
    $(pfx+"kpiUtil").textContent=`${fmt(s.utilisation_pct)}% of ${fmt(s.plant_capacity_kw,0)} kW nominal`;
    $(pfx+"kpiEnergy").innerHTML=`${fmt(s.total_energy_kwh)} <span class="text-base">kWh</span>`;
    $(pfx+"kpiEff").innerHTML=`${fmt(s.plant_efficiency_pct)} <span class="text-base">%</span>`;
    $(pfx+"kpiEffSub").textContent=`today ${fmt(s.total_energy_kwh)} kWh`;
    const w=s.weather;
    if(w){
      $(pfx+"kpiWeather").innerHTML=`${w.irradiance!=null?fmt(w.irradiance,0):"—"} <span class="text-base">W/m²</span>`;
      const bits=[]; if(w.amb_temp!=null)bits.push(`${fmt(w.amb_temp,1)}°C`); if(w.humidity!=null)bits.push(`${fmt(w.humidity,0)}% RH`); if(w.wind_speed!=null)bits.push(`${fmt(w.wind_speed,1)} m/s`);
      $(pfx+"kpiWeatherSub").textContent=bits.join(" · ")||w.name;
    }else{
      $(pfx+"kpiWeather").innerHTML=`— <span class="text-base">W/m²</span>`;
      $(pfx+"kpiWeatherSub").textContent="no weather station";
    }
    $(pfx+"kpiOnline").textContent=s.inverters_online; $(pfx+"kpiTotal").textContent=` / ${s.inverters_total}`;
    $(pfx+"kpiOffline").textContent=`${s.inverters_offline} offline`;
    markLive(s.updated_at);
  }catch(e){ console.error(e); markOffline(); }
}
function renderAlarms(alarms){
  const box=$("alarmList");
  if(!alarms || !alarms.length){ box.innerHTML=`<div class="text-sm" style="color:var(--text-dim)">No active alarms — all systems nominal.</div>`; return; }
  box.innerHTML=alarms.map(a=>`<div class="flex items-center gap-2 px-3 py-2 rounded-lg" style="background:var(--surface-2)">
    <span class="w-2 h-2 rounded-full" style="background:var(--warn)"></span><span class="font-medium">${a.name}</span>
    <span style="color:var(--text-dim)">· ${a.department}</span><span class="ml-auto text-xs" style="color:var(--warn)">${a.fault}</span></div>`).join("");
}
/* ---- professional chart styling (adapts to light/dark via CSS vars) ---- */
function fillGradient(color){
  return (ctx)=>{ const ch=ctx.chart, a=ch.chartArea; if(!a) return color+"22";
    const g=ch.ctx.createLinearGradient(0,a.top,0,a.bottom);
    g.addColorStop(0,color+"3a"); g.addColorStop(1,color+"00"); return g; };
}
function proTooltip(){
  const o = { backgroundColor: "#ffffff",
    titleColor: "#111827", bodyColor: "#374151", borderColor: cv("--border"),
    titleFont:{weight:"600",size:12}, bodyFont:{family:"'IBM Plex Mono',monospace",size:11},
    position:"cursorSide", xAlign:"left", yAlign:"center",
    caretPadding:8, animation:false };
  if(window.__sunExternalTooltip){
    o.enabled = false;
    o.external = window.__sunExternalTooltip;
  }
  return o;
}
function proScales(unit, extra){
  const tc=cv("--text-dim"), grid=cv("--grid");
  // 🔔 patch94 — desktop/landscape EXACT original (label default 50° rotate).
  // Portrait compact ab sirf chart-mobile.js plugin karta hai, aur wapas restore bhi.
  // 🔔 patch95 — narrow line-charts me timestamp label overlap na ho:
  // "Nov 28, 12:01 AM" -> "12:01 AM" (tooltip me poora timestamp rehta hai).
  // Labels jinme date prefix nahi hai (bare/month) waise hi rehte hain.
  const s={ x:{ ticks:{color:tc,maxTicksLimit:6,padding:8,
                        callback:function(v){ const z=String(this.getLabelForValue(v));
                          return z.replace(/^[A-Za-z]{3}\s+\d{1,2},\s*/,""); }},
                 grid:{display:false}, border:{display:false} },
            y:{ ticks:{color:tc,maxTicksLimit:6,padding:10}, grid:{color:grid,drawTicks:false},
                border:{display:false}, beginAtZero:true,
                title:{display:!!unit,text:unit,color:tc,font:{size:11}} } };
  return Object.assign(s, extra||{});
}

// Discrete PERIOD bar charts (daily = har din, monthly = har mahina) ke liye:
// har bucket ka label dikhna chahiye. proScales ka maxTicksLimit:8 ki wajah se
// sirf ~8 labels nikalte the — 30 din me ~8 aur 12 mahino me ~8 ("adhi dates /
// months"). Yahan autoSkip OFF + high limit = POORE labels ek saath.
// 🔔 patch94 — discrete period bars bhi waisi hi rakhi hain jaise pehle thi.
const PERIOD_X_TICKS={autoSkip:false,maxTicksLimit:40,maxRotation:90,minRotation:0,font:{size:9},padding:4};
function periodScales(){
  const s=proScales("");
  s.x.ticks=Object.assign({},s.x.ticks,PERIOD_X_TICKS);
  return s;
}

// Chart ko destroy+recreate karna har refresh par MEHNGA hai (naya canvas
// context, poora layout/paint dobara) — is se scroll karte waqt poori site
// par page hang/lag hota tha (JS thread busy hone ki wajah se). Chart.js ka
// .update() isi maqsad ke liye hai: sirf data/options badlo, chart khud
// efficient tareeqe se dobara draw kar leta hai. Naya chart SIRF pehli baar
// (ya agar canvas khud badal gaya ho) banta hai.
function upsertChart(existing, canvasId, cfg){
  const canvas=$(canvasId);
  if(existing && existing.canvas===canvas){
    existing.data=cfg.data;
    existing.options=cfg.options;
    existing.update("none");
    return existing;
  }
  if(existing){ try{existing.destroy();}catch(e){} }
  return new Chart(canvas, cfg);
}
function lineChart(canvasId,labels,datasets,unit,irradiance,existing){
  const ds=datasets.map(d=>Object.assign({pointHoverRadius:5,pointHitRadius:12,pointHoverBorderWidth:2},d));
  const scales=proScales(unit);
  if(irradiance && irradiance.some(v=>v!=null)){
    ds.push({label:"Irradiance",data:irradiance,yAxisID:"irr",borderColor:cv("--gold"),
      backgroundColor:"transparent",borderWidth:1.5,borderDash:[5,4],tension:.35,fill:false,pointRadius:0,spanGaps:true});
    scales.irr={position:"right",ticks:{color:cv("--gold"),padding:8},grid:{display:false},border:{display:false},
      beginAtZero:true,title:{display:true,text:"W/m²",color:cv("--gold"),font:{size:11}}};
  }
  return upsertChart(existing, canvasId, {type:"line",data:{labels,datasets:ds},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      layout:{padding:{top:6,right:10,bottom:0,left:2}},
      plugins:{legend:{labels:{color:cv("--text")}},
        tooltip:Object.assign(proTooltip(),{callbacks:{label:(c)=> c.dataset.label==="Irradiance"
          ? `Irradiance: ${fmt(c.parsed.y,0)} W/m²`
          : `${c.dataset.label}: ${fmt(c.parsed.y, unit==="%"?1:2)} ${unit}`}})},
      scales}});
}
async function loadGenChart(){
  const q=rangeFromControls("dashKwQuick","dashKwFrom","dashKwTo");
  const ts=await getJSON("/api/departments/timeseries"+(q?`?${q}`:""));
  const labels=ts.labels.map(fmtTime);
  const datasets=ts.datasets.map((d)=>({label:d.label,data:d.data,borderColor:colorFor(d.label),
    backgroundColor:fillGradient(colorFor(d.label)),borderWidth:2,tension:.35,fill:true,pointRadius:0,spanGaps:true}));
  genChart=lineChart("genChart",labels,datasets,"kW",ts.irradiance,genChart);
}
async function loadEffChart(){
  const q=rangeFromControls("dashEffQuick","dashEffFrom","dashEffTo");
  const ts=await getJSON("/api/departments/efficiency"+(q?`?${q}`:""));
  const labels=ts.labels.map(fmtTime);
  // SOLID background (fill:false hai is liye plot par koi asar nahi) — legend ka
  // colour box aur tooltip ka dot bhi isi se banta tha, "22" (13% alpha) se wo
  // lagbhag safed padta tha aur lagta tha "kisi tag par colour hai kisi par nahi".
  const datasets=ts.datasets.map((d)=>({label:d.label,data:d.data,borderColor:colorFor(d.label),
    backgroundColor:colorFor(d.label),borderWidth:2,tension:.35,fill:false,pointRadius:0,spanGaps:true}));
  effChart=lineChart("effChart",labels,datasets,"%",ts.irradiance,effChart);
}
async function loadWxChart(){
  const q=rangeFromControls("dashWxQuick","dashWxFrom","dashWxTo");
  const ts=await getJSON("/api/weather/timeseries"+(q?`?${q}`:""));
  const labels=ts.labels.map(fmtTime);
  const datasets=ts.datasets.map((d)=>({label:d.label,data:d.data,borderColor:colorFor(d.label),
    backgroundColor:colorFor(d.label),borderWidth:2,tension:.35,fill:false,pointRadius:0,spanGaps:true}));
  wxChart=lineChart("wxChart",labels,datasets,"",null,wxChart);
}
function barChart(canvasId,labels,data,color,existing){
  return upsertChart(existing, canvasId, {type:"bar",data:{labels,datasets:[{label:"kWh",data,backgroundColor:color,borderRadius:4,maxBarThickness:34}]},
    options:{responsive:true,maintainAspectRatio:false,layout:{padding:{top:6,right:8,bottom:0,left:2}},
      plugins:{legend:{display:false},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${fmt(c.parsed.y)} kWh`
        }})},
      scales:periodScales()}});
}
function stackedBarChart(canvasId,labels,datasets,existing){
  const ds=datasets.map((s)=>({label:s.label,data:s.data,backgroundColor:colorFor(s.label),stack:"kwh",borderRadius:3,maxBarThickness:34}));
  const sc=proScales("",{x:{stacked:true,ticks:Object.assign({color:cv("--text-dim")},PERIOD_X_TICKS),grid:{display:false},border:{display:false}}});
  sc.y.stacked=true;
  return upsertChart(existing, canvasId, {type:"bar",data:{labels,datasets:ds},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      layout:{padding:{top:6,right:8,bottom:0,left:2}},
      plugins:{legend:{labels:{color:cv("--text")}},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${c.dataset.label}: ${fmt(c.parsed.y)} kWh`
        }})},
      scales:sc}});
}
async function loadPlantDaily(){
  const d=await getJSON(`/api/energy/plant?period=daily&month=${$("dashMonth").value}`);
  $("dashDailyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
  plantDailyChart=stackedBarChart("plantDailyChart", d.labels.map(l=>l.slice(8)), d.datasets, plantDailyChart);
}
async function loadPlantMonthly(){
  const d=await getJSON(`/api/energy/plant?period=monthly&year=${$("dashYear").value}`);
  $("dashMonthlyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
  const MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  plantMonthlyChart=stackedBarChart("plantMonthlyChart", d.labels.map(l=>MN[parseInt(l.slice(5,7))-1]||l), d.datasets, plantMonthlyChart);
}
async function refreshCharts(){
  if(activeView==="dashboard"){
    await Promise.all([loadGenChart(),loadEffChart(),loadWxChart(),loadPlantDaily(),loadPlantMonthly()]).catch(e=>console.error(e));
  }
  if(activeView==="plant-overview"){
    // 🏭 patch17 — All plants -> weather card/chart chhupa, loadPoWx skip;
    // irradiance line loadPoGen/loadPoEff me poWeatherVisible() se null.
    const wx=poWeatherVisible();
    togglePoWeather(wx);
    const jobs=[loadPoGen(),loadPoEff(),loadPoDaily(),loadPoMonthly()];
    if(wx) jobs.push(loadPoWx());
    await Promise.all(jobs).catch(e=>console.error(e));
  }
  if(detailInvId && isModalOpen("modal")){
    // daily/monthly + main detail chart — sab historical, log_interval par
    await Promise.all([loadDetail(),loadDailyChart(),loadMonthlyChart()]).catch(e=>console.error(e));
  }
}


/* ============================================================ PLANT OVERVIEW
   Department Overview ke jaisa hi page, magar single series = poore plant ka
   total (koi department-wise breakdown nahi). */
async function loadPlantOverview(){
  const now=new Date();
  if(!$("poMonth").value) $("poMonth").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  if(!$("poYear").options.length){ $("poYear").innerHTML=Array.from({length:10},(_,i)=>2026+i).map(x=>`<option value="${x}" ${x===now.getFullYear()?'selected':''}>${x}</option>`).join(""); }
  await Promise.all([loadDashLive("po"), refreshCharts()]);
}
async function loadPoGen(){
  const q=rangeFromControls("poKwQuick","poKwFrom","poKwTo");
  // 🏭 "All plants" (aur 1 se zyada plants) -> HAR PLANT apni line, bilkul
  // jaise Department Overview me departments dikhte hain. Ek plant chuna ho
  // -> usi ka total (pehle jaisa).
  const byPlant=!selPlant && plantChoices.length>1;
  const ts=await getJSON("/api/departments/timeseries"+(byPlant?"?by=plant":"?total=1")+(q?`&${q}`:""));
  const labels=ts.labels.map(fmtTime);
  const src=(ts.datasets&&ts.datasets.length)?ts.datasets:[{label:"Plant",data:[]}];
  const ds=src.map(d=>{
    const lab=(d.label==="Plant"&&selPlant)?selPlant:d.label;   // "Plant" -> asal naam
    const c=colorFor(lab);
    return {label:lab,data:d.data,borderColor:c,backgroundColor:fillGradient(c),
            borderWidth:2,tension:.35,fill:true,pointRadius:0,spanGaps:true};
  });
  poGenChart=lineChart("poGenChart",labels,ds,"kW",poWeatherVisible()?ts.irradiance:null,poGenChart);  // 🏭 patch17
}
async function loadPoEff(){
  const q=rangeFromControls("poEffQuick","poEffFrom","poEffTo");
  const byPlant=!selPlant && plantChoices.length>1;   // 🏭 All plants -> har plant
  const ts=await getJSON("/api/departments/efficiency"+(byPlant?"?by=plant":"?total=1")+(q?`&${q}`:""));
  const labels=ts.labels.map(fmtTime);
  const src=(ts.datasets&&ts.datasets.length)?ts.datasets:[{label:"Plant",data:[]}];
  const ds=src.map(d=>{
    const lab=(d.label==="Plant"&&selPlant)?selPlant:d.label;
    const c=colorFor(lab);
    return {label:lab,data:d.data,borderColor:c,backgroundColor:c,
            borderWidth:2,tension:.35,fill:false,pointRadius:0,spanGaps:true};
  });
  poEffChart=lineChart("poEffChart",labels,ds,"%",poWeatherVisible()?ts.irradiance:null,poEffChart);  // 🏭 patch17
}
async function loadPoWx(){
  const q=rangeFromControls("poWxQuick","poWxFrom","poWxTo");
  const ts=await getJSON("/api/weather/timeseries"+(q?`?${q}`:""));
  const labels=ts.labels.map(fmtTime);
  const datasets=ts.datasets.map((d)=>({label:d.label,data:d.data,borderColor:colorFor(d.label),
    backgroundColor:colorFor(d.label),borderWidth:2,tension:.35,fill:false,pointRadius:0,spanGaps:true}));
  poWxChart=lineChart("poWxChart",labels,datasets,"",null,poWxChart);
}
async function loadPoDaily(){
  const byPlant=!selPlant && plantChoices.length>1;   // 🏭 stacked bars per plant
  const d=await getJSON(`/api/energy/plant?period=daily${byPlant?"&by=plant":"&total=1"}&month=${$("poMonth").value}`);
  $("poDailyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
  const labels=d.labels.map(l=>l.slice(8));
  poDailyChart = byPlant
    ? stackedBarChart("poDailyChart", labels, d.datasets, poDailyChart)
    : barChart("poDailyChart", labels, d.data.map(x=>x.kwh), colorFor(selPlant||"Plant"), poDailyChart);
}
async function loadPoMonthly(){
  const byPlant=!selPlant && plantChoices.length>1;
  const d=await getJSON(`/api/energy/plant?period=monthly${byPlant?"&by=plant":"&total=1"}&year=${$("poYear").value}`);
  $("poMonthlyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
  const MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const labels=d.labels.map(l=>MN[parseInt(l.slice(5,7))-1]||l);
  poMonthlyChart = byPlant
    ? stackedBarChart("poMonthlyChart", labels, d.datasets, poMonthlyChart)
    : barChart("poMonthlyChart", labels, d.data.map(x=>x.kwh), colorFor(selPlant||"Plant"), poMonthlyChart);
}
/* ============================================================ DEPARTMENTS (accordion) */
async function loadDepartments(){
  try{ const d=await getJSON("/api/departments/summary"); deptData=d.departments; renderDeptBars(); }
  catch(e){ console.error(e); }
}
function statusDot(online,alarm){ const c=alarm?cv("--warn"):(online?cv("--ok"):cv("--offline")); return `<span class="inline-block w-2.5 h-2.5 rounded-full" style="background:${c}"></span>`; }
const COLS="grid-template-columns:1.8fr 1fr 1fr 1fr 1fr 1fr 1fr 2rem";
/* Bottom "Total Amp-Temp" row — poore plant ka roll-up (search se independent).
   Sirf numbers likhta hai; HTML template index.html me hai (#deptTotalRow). */
function updateDeptTotal(){
  const row=$("deptTotalRow"); if(!row) return;
  if(!deptData.length){ row.classList.add("hidden"); return; }
  row.classList.remove("hidden");
  let nom=0,pw=0,en=0,on=0,tot=0;
  deptData.forEach(d=>{ nom+=d.nominal_kw||0; pw+=d.power_kw||0; en+=d.energy_today_kwh||0; on+=d.online||0; tot+=d.total||0; });
  const eff = nom ? (pw/nom*100) : 0;
  const set=(cls,v)=>{ const e=row.querySelector(cls); if(e) e.textContent=v; };
  set(".c-nom",`${fmt(nom)} kW`);
  set(".c-pw", `${fmt(pw)} kW`);
  set(".c-en", `${fmt(en)} kWh`);
  set(".c-pk", `${fmt(nom ? en/nom : 0, 2)}`);
  set(".c-eff",`${fmt(eff,1)} %`);
  set(".c-on", `${on}/${tot}`);
  const dot=row.querySelector(".c-dot span");
  if(dot) dot.style.background = on>0?cv("--ok"):cv("--offline");
}
// Structure ka signature — sirf tab poora HTML dobara banta hai jab DHAANCHA
// badle (departments, khuli hui rows, adjust mode, search). Sirf values badlein
// to neeche wala updateDeptValues() chalta hai, jo bohot sasta hai (sirf
// textContent likhta hai) — is se list har chand second update ho sakti hai
// bina scroll ko atkaye.
let deptSig="";
function deptStructSig(list,term){
  return JSON.stringify([term, adjustMode,
    list.map(d=>[d.department, d.total,
      deptExpanded.has(d.department) ? d.inverters.map(i=>i.id) : 0])]);
}
function updateDeptValues(list){
  const box=$("deptBars");
  const dmap=new Map(list.map(d=>[d.department,d]));
  box.querySelectorAll(".dept-head").forEach(h=>{
    const d=dmap.get(h.dataset.dept); if(!d) return;
    const set=(cls,v)=>{ const e=h.querySelector(cls); if(e) e.textContent=v; };
    set(".c-nom",`${fmt(d.nominal_kw)} kW`);
    set(".c-pw", `${fmt(d.power_kw)} kW`);
    set(".c-en", `${fmt(d.energy_today_kwh)} kWh`);
    set(".c-pk", `${fmt(d.nominal_kw ? d.energy_today_kwh/d.nominal_kw : 0, 2)}`);
    set(".c-eff",`${fmt(d.efficiency)} %`);
    set(".c-on", `${d.online}/${d.total}`);
    const dot=h.querySelector(".c-dot span");
    if(dot) dot.style.background = d.online>0?cv("--ok"):cv("--offline");
  });
  const imap=new Map();
  list.forEach(d=>d.inverters.forEach(i=>imap.set(String(i.id),i)));
  box.querySelectorAll(".inv-row").forEach(r=>{
    const i=imap.get(r.dataset.invid); if(!i) return;
    const set=(cls,v)=>{ const e=r.querySelector(cls); if(e) e.textContent=v; };
    set(".c-nom",`${fmt(i.nominal_power_kw)} kW`);
    set(".c-pw", `${fmt(i.power_kw)} kW`);
    set(".c-en", `${fmt(i.energy_today_kwh)} kWh`);
    set(".c-pk", `${fmt(i.nominal_power_kw ? i.energy_today_kwh/i.nominal_power_kw : 0, 2)}`);
    set(".c-eff",`${fmt(i.efficiency)} %`);
    set(".c-on", i.online?"online":"offline");
    const dot=r.querySelector(".c-dot span");
    if(dot) dot.style.background = i.online?cv("--ok"):cv("--offline");
  });
}
function renderDeptBars(){
  const term=($("invSearch").value||"").toLowerCase();
  const box=$("deptBars");
  const list=deptData.filter(d=> !term || d.department.toLowerCase().includes(term) || d.inverters.some(i=>i.name.toLowerCase().includes(term)));
  $("deptEmpty").classList.toggle("hidden", deptData.length>0);
  updateDeptTotal();          // bottom Total Amp-Temp row — dono path (rebuild + values-only)
  const sig=deptStructSig(list,term);
  if(sig===deptSig && box.querySelector(".dept-head")){
    updateDeptValues(list);        // dhaancha wahi hai -> sirf numbers badlo
    return;
  }
  deptSig=sig;
  box.innerHTML=list.map((d,di)=>{
    const open=deptExpanded.has(d.department);
    const adj = adjustMode ? `<span class="flex gap-1">
        <button class="btn dbar-arrow" data-dmove="up" data-di="${di}">↑</button>
        <button class="btn dbar-arrow" data-dmove="down" data-di="${di}">↓</button></span>` : statusDot(d.online>0,false);
    const head=`<div class="dept-head surface rounded-lg px-4 py-3 grid items-center gap-2 cursor-pointer" style="${COLS}" data-dept="${d.department}">
      <div class="font-semibold flex items-center gap-2"><span class="dept-caret" data-dept="${d.department}" style="color:var(--text-dim);cursor:pointer;padding:0 .25rem">${open?'▾':'▸'}</span>${d.department}
        <span class="metric text-[11px]" style="color:var(--text-dim)">(${d.total})</span></div>
      <div class="text-center metric c-nom">${fmt(d.nominal_kw)} kW</div>
      <div class="text-center metric c-pw">${fmt(d.power_kw)} kW</div>
      <div class="text-center metric c-en">${fmt(d.energy_today_kwh)} kWh</div>
      <div class="text-center metric c-pk">${fmt(d.nominal_kw ? d.energy_today_kwh/d.nominal_kw : 0, 2)}</div>
      <div class="text-center metric c-eff">${fmt(d.efficiency)} %</div>
      <div class="text-center metric c-on">${d.online}/${d.total}</div>
      <div class="text-right c-dot">${adj}</div>
    </div>`;
    const rows = open ? d.inverters.map((i,ii)=>{
      const adji = adjustMode ? `<span class="flex gap-1 justify-end">
          <button class="btn dbar-arrow" data-imove="up" data-di="${di}" data-ii="${ii}">↑</button>
          <button class="btn dbar-arrow" data-imove="down" data-di="${di}" data-ii="${ii}">↓</button></span>` : statusDot(i.online,false);
      return `<div class="inv-row grid items-center gap-2 px-4 py-2 text-sm" style="${COLS};border-top:1px solid var(--border)" data-invid="${i.id}">
        <div class="pl-6 flex items-center gap-2">${i.name}</div>
        <div class="text-center metric c-nom">${fmt(i.nominal_power_kw)} kW</div>
        <div class="text-center metric c-pw">${fmt(i.power_kw)} kW</div>
        <div class="text-center metric c-en">${fmt(i.energy_today_kwh)} kWh</div>
        <div class="text-center metric c-pk">${fmt(i.nominal_power_kw ? i.energy_today_kwh/i.nominal_power_kw : 0, 2)}</div>
        <div class="text-center metric c-eff">${fmt(i.efficiency)} %</div>
        <div class="text-center metric c-on">${i.online?'online':'offline'}</div>
        <div class="text-right c-dot">${adji}</div>
      </div>`;
    }).join("") : "";
    return `<div class="dept-block" style="border:1px solid var(--border);border-radius:.6rem;overflow:hidden">${head}${rows}</div>`;
  }).join("");

  // caret → accordion (expand/collapse); bar/row click → open department (same tab)
  box.querySelectorAll(".dept-caret").forEach(c=>c.addEventListener("click",e=>{
    e.stopPropagation();
    const dep=c.dataset.dept; if(deptExpanded.has(dep)) deptExpanded.delete(dep); else deptExpanded.add(dep);
    renderDeptBars();
  }));
  box.querySelectorAll(".dept-head").forEach(h=>h.addEventListener("click",()=>{
    if(adjustMode) return;
    window.location.href=`/department?name=${encodeURIComponent(h.dataset.dept)}`+plantQ();
  }));
  if(!adjustMode){
    box.querySelectorAll(".inv-row").forEach(r=>r.addEventListener("click",e=>{
      e.stopPropagation(); window.location.href=`/inverter?id=${r.dataset.invid}`+plantQ();
    }));
  }
  // reorder handlers
  box.querySelectorAll("button[data-dmove]").forEach(b=>b.addEventListener("click",e=>{
    e.stopPropagation(); const di=+b.dataset.di, dir=b.dataset.dmove==="up"?-1:1, j=di+dir;
    if(j<0||j>=deptData.length) return; [deptData[di],deptData[j]]=[deptData[j],deptData[di]]; renderDeptBars();
  }));
  box.querySelectorAll("button[data-imove]").forEach(b=>b.addEventListener("click",e=>{
    e.stopPropagation(); const di=+b.dataset.di, ii=+b.dataset.ii, dir=b.dataset.imove==="up"?-1:1, j=ii+dir;
    const arr=deptData[di].inverters; if(j<0||j>=arr.length) return; [arr[ii],arr[j]]=[arr[j],arr[ii]]; renderDeptBars();
  }));
}
function setAdjust(on){
  adjustMode=on;
  $("adjustBtn").classList.toggle("hidden",on);
  $("adjustSave").classList.toggle("hidden",!on);
  $("adjustCancel").classList.toggle("hidden",!on);
  if(on){ deptData.forEach(d=>deptExpanded.add(d.department)); }
  renderDeptBars();
}
async function saveOrder(){
  const dept_order=deptData.map(d=>d.department);
  const inverters={};
  deptData.forEach(d=>d.inverters.forEach((i,idx)=>{ inverters[i.id]=idx; }));
  try{ await send("/api/order","POST",{dept_order,inverters}); toast("Order saved."); setAdjust(false); loadDepartments(); }
  catch(e){ toast(e.message,"err"); }
}

/* ---------------- detail modal ---------------- */
function toggleCustom(show){
  ["mFrom","mTo","mApply"].forEach(id=>$(id).classList.toggle("hidden", !show));
}
function detailRangeQuery(){
  const q=$("mQuick").value;
  if(q!=="custom") return `hours=${q}`;
  const f=$("mFrom").value, t=$("mTo").value;
  if(!f||!t) return "hours=24";
  const from=new Date(f+"T00:00:00").toISOString();
  const to=new Date(t+"T23:59:59").toISOString();
  return `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
}
async function openDetail(id){
  detailInvId=id; $("mQuick").value="24"; toggleCustom(false);
  const now=new Date();
  $("mMonth").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const ysel=$("mYear"); const yr=now.getFullYear();
  ysel.innerHTML=Array.from({length:10},(_,i)=>2026+i).map(y=>`<option value="${y}" ${y===yr?'selected':''}>${y}</option>`).join("");
  await Promise.all([loadDetail(), loadDailyChart(), loadMonthlyChart()]);
  openModal("modal");
}
// KPI cards + "all tags" grid + meta line -- shared by the full load (which
// also redraws the chart) and the 1-second live refresh (which does NOT).
function renderDetailMetrics(inv){
  $("mName").textContent=inv.name; $("mDept").textContent=inv.department+" · "+(inv.model||"no model");
  const base=inv.nominal_power_kw || inv.capacity_kw || 0;
  const eff=base?Math.min(100,(inv.power_kw/base*100)):0;
  const m=[["Power",`${fmt(inv.power_kw)} kW`],["Energy Today",`${fmt(inv.energy_today_kwh)} kWh`],
    ["Voltage",`${fmt(inv.voltage_v)} V`],["Current",`${fmt(inv.current_a,2)} A`],
    ["Temp",`${fmt(inv.temperature_c)} °C`],["Status",inv.status],
    ["Eff%",`${fmt(eff,1)} %`],["Nominal",`${fmt(base,0)} kW`]];
  $("mMetrics").innerHTML=m.map(([k,v])=>`<div class="surface rounded-lg p-3"><div class="text-[11px] uppercase tracking-wide" style="color:var(--text-dim)">${k}</div><div class="metric font-semibold mt-1">${v}</div></div>`).join("");

  const ex=inv.extra||{};
  const keys=Object.keys(ex);
  if(keys.length){
    $("mExtra").innerHTML=`<div class="text-[11px] uppercase tracking-wide mb-2" style="color:var(--text-dim)">All enabled tags</div>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-2">`+keys.map(k=>`<div class="surface rounded-lg px-3 py-2"><div class="text-[10px]" style="color:var(--text-dim)">${prettyTag(k)}</div><div class="metric">${fmt(ex[k],2)}</div></div>`).join("")+`</div>`;
  } else { $("mExtra").innerHTML=""; }

  $("mMeta").textContent=`${inv.ip_address}:${inv.port} · slave ${inv.slave_id} · last seen ${inv.last_seen?fmtDateTime(inv.last_seen):'—'}`;
  return ex;
}
// Modal khula rehte waqt refreshLive() ye har 1 second bulata hai. Pehle wo
// FULL loadDetail() bulata tha -- yani poori history dobara fetch + poora
// chart dobara draw, HAR SECOND, chahe range 24h ho ya 30 din. Bhaari range ya
// dheemi machine par ye chart ko "hang" karta mehsoos hota tha, aur agar ek
// fetch 1 sec se zyada le le to agla tick usse pehle hi chal parta -- overlapping
// requests jama hote jate. Ab live refresh sirf halka `light=1` KPI snapshot
// leta hai; history + chart sirf tab dobara aate hain jab user waqai range/tag
// badle ya modal naye sire se khole.
async function loadDetailLive(){
  if(!detailInvId) return;
  try{
    const d=await getJSON(`/api/inverter/${detailInvId}?light=1`);
    if(!detailInvId || !isModalOpen("modal")) return;   // is doran modal band ho gaya ho
    renderDetailMetrics(d.inverter);
  }catch(e){ console.error(e); }
}
// Detail-modal ki full history + chart. Yahan se bulaya jata hai: modal
// khulte waqt, quick-range badalne par, "Apply" (custom range) par -- aur ab
// log_interval (5 min) par refreshCharts se bhi (baaki historical charts ki
// tarah). Har second nahi. Ek chhota sequence-guard bhi hai: agar user tezi se range
// badal de aur ek purani (dheemi) request naye se PEHLE poori ho, to us purane
// jawab ko chupke se nazarandaz kar dete hain (warna chart ulta-seedha ho jata).
let _detailReqSeq=0;
async function loadDetail(){
  const mySeq=++_detailReqSeq;
  try{
    const d=await getJSON(`/api/inverter/${detailInvId}?${detailRangeQuery()}`);
    if(mySeq!==_detailReqSeq) return;      // ek naya request beech me shuru ho chuka hai
    const inv=d.inverter;
    const ex=renderDetailMetrics(inv);

    lastDetailData=d;
    // Build tag list: 5 canonical columns (hamesha available) + live extra tags.
    const colTags=[["power_kw","Active Power (kW)"],["voltage_v","Voltage (V)"],["current_a","Current (A)"],
      ["frequency_hz","Frequency (Hz)"],["temp_c","Temperature (°C)"]];
    // Extra tags SIRF live snapshot (inv.extra) se — history se NAHI. Ye hi asal
    // register-map "template" ki hamesha-fresh tasveer hai; history (khaas kar
    // gappy/offline periods wali) purane renamed/hate hue tags hamesha ke liye
    // "available" atka sakti thi (duplicate + ghalat tag jaisa masla).
    const exKeys = Object.keys(ex);   // 'ex' already computed above (inv.extra)
    const opts=colTags.concat(exKeys.sort().map(k=>[k,prettyTag(k)]));
    if(!opts.some(([k])=>k===detailTag)) detailTag = opts[0]?opts[0][0]:"power_kw";
    $("mTag").innerHTML=opts.map(([k,l])=>`<option value="${k}" ${k===detailTag?'selected':''}>${l}</option>`).join("");
    drawDetailChart();
  }catch(e){ console.error(e); }
}
function drawDetailChart(){
  const d=lastDetailData; if(!d) return;
  const colSet=new Set(["power_kw","voltage_v","current_a","frequency_hz","temp_c","energy_kwh"]);
  const getVal=h=> colSet.has(detailTag) ? h[detailTag] : (h.extra||{})[detailTag];
  const labels=d.history.map(h=>fmtDateTime(h.timestamp));
  const irr=d.irradiance||[]; const hasIrr=irr.some(v=>v!=null);
  const tagLabel=($("mTag").selectedOptions[0]||{}).textContent||detailTag;
  const dsets=[{label:tagLabel,data:d.history.map(getVal),
    borderColor:cv("--accent"),backgroundColor:fillGradient(cv("--accent")),borderWidth:2,fill:true,tension:.35,pointRadius:0,pointHoverRadius:4,spanGaps:true}];
  const scales=proScales("");
  if(hasIrr){
    dsets.push({label:"Irradiance",data:irr,yAxisID:"irr",borderColor:cv("--gold"),borderWidth:1.5,borderDash:[5,4],fill:false,tension:.35,pointRadius:0,spanGaps:true});
    scales.irr={position:"right",ticks:{color:cv("--gold"),padding:8},grid:{display:false},border:{display:false},beginAtZero:true,title:{display:true,text:"W/m²",color:cv("--gold"),font:{size:11}}};
  }
  detailChart=upsertChart(detailChart,"detailChart",{type:"line",data:{labels,datasets:dsets},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      layout:{padding:{top:6,right:10,bottom:0,left:2}},
      plugins:{legend:{display:hasIrr,labels:{color:cv("--text")}},        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>c.dataset.label==="Irradiance"?`Irradiance: ${fmt(c.parsed.y,0)} W/m²`:`${c.dataset.label}: ${fmt(c.parsed.y,2)}`
        }})},
      scales}});
}
async function loadDailyChart(){
  try{
    const d=await getJSON(`/api/inverter/${detailInvId}/energy?period=daily&month=${$("mMonth").value}`);
    $("mDailyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
    const labels=d.data.map(x=>x.label.slice(8));  // day-of-month
    dailyChart=upsertChart(dailyChart,"dailyChart",{type:"bar",data:{labels,datasets:[{label:"kWh",data:d.data.map(x=>x.kwh),
      backgroundColor:cv("--accent"),borderRadius:4,maxBarThickness:30}]},
      options:{responsive:true,maintainAspectRatio:false,layout:{padding:{top:6,right:8,bottom:0,left:2}},plugins:{legend:{display:false},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${fmt(c.parsed.y)} kWh`
        }})},
        scales:periodScales()}});
  }catch(e){ console.error(e); }
}
async function loadMonthlyChart(){
  try{
    const d=await getJSON(`/api/inverter/${detailInvId}/energy?period=monthly&year=${$("mYear").value}`);
    $("mMonthlyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
    const MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const labels=d.data.map(x=>MN[parseInt(x.label.slice(5,7))-1]||x.label);
    monthlyChart=upsertChart(monthlyChart,"monthlyChart",{type:"bar",data:{labels,datasets:[{label:"kWh",data:d.data.map(x=>x.kwh),
      backgroundColor:cv("--accent-2"),borderRadius:4,maxBarThickness:30}]},
      options:{responsive:true,maintainAspectRatio:false,layout:{padding:{top:6,right:8,bottom:0,left:2}},      plugins:{legend:{display:false},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${fmt(c.parsed.y)} kWh`
        }})},
        scales:periodScales()}});
  }catch(e){ console.error(e); }
}
function exportEnergy(period,fmtType){
  const q = period==="daily" ? `period=daily&month=${$("mMonth").value}` : `period=monthly&year=${$("mYear").value}`;
  window.open(`/api/inverter/${detailInvId}/energy?${q}&format=${fmtType}`,"_blank");
}
function exportDetail(fmtType){
  const q=detailRangeQuery();
  window.open(`/api/export?inverter=${detailInvId}&${q}&format=${fmtType}`,"_blank");
}

/* ============================================================ SETUP */
async function loadSetup(){
  await Promise.all([loadSettings(), loadModels(), loadSetupTable()]);
}
async function loadModelsPage(){ await loadModels(); }

/* ---------------- logging config ---------------- */
/* ---------------- data editor (admin) ----------------
   Ye poora section AB ALAG PAGE /data-editor par hai (templates/data_editor.html +
   static/js/dataeditor.js). Data Logging page ab sirf logging config dikhata hai —
   is se pooray mahine ka data load karne par logging page hang nahi hota. */

async function loadLogging(){
  try{
    const d=await getJSON("/api/logging");
    $("logEnabled").checked=!!d.logging_enabled;
    // Ye field ab APNI alag setting dikhati hai (pehle poll_interval dikhati
    // thi, jo Setup page ka knob hai). 0 = "har poll par log karo".
    $("logInterval").value = (d.log_interval ?? 0);
    const ph=$("logPollHint");
    if(ph) ph.textContent = `Poll interval abhi ${d.poll_interval}s hai (Setup page se badalta hai).`;
    lgAll=d.inverters||[];              // 🏭 patch27 — filters ki copy
    lgFillAll();                         // dropdowns bharo (purani selection rakhte hue)
    lgRender();                          // sirf filtered rows render
  }catch(e){ console.error(e); }
}
/* ================ 🏭 patch27: Data Logging page filters ================
   Plant -> Department -> Device CASCADING dropdowns (Setup filters jaisa) —
   sab CLIENT-SIDE: rows sirf filtered list se banti hain. Save button sirf
   DIKHAHI hui rows ke toggles bhejta hai (backend sirf aaye hue ids par
   lagata hai — chhupi hui devices ki setting jaisi ki taisi rehti hai). */
let lgAll=[], lgWired=false;
function lgFill(el, items, allLabel, keep){
  if(!el) return;
  el.innerHTML=`<option value="">${allLabel}</option>`+
    items.map(x=>`<option value="${x.v}">${x.t}</option>`).join("");
  el.value=(keep&&items.some(x=>x.v===keep))?keep:"";
}
function lgPlantItems(){
  return [...new Set(lgAll.map(i=>((i.plant||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function lgDeptItems(){
  const p=($("lgPlant")||{}).value||"";
  return [...new Set(lgAll.filter(i=>!p||((i.plant||"HUB Plant")+"").trim()===p)
                     .map(i=>((i.department||"")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function lgDevItems(){
  const p=($("lgPlant")||{}).value||"", dp=($("lgDept")||{}).value||"";
  return lgAll.filter(i=>(!p||((i.plant||"HUB Plant")+"").trim()===p)
                         && (!dp||((i.department||"")+"").trim()===dp))
    .map(i=>({v:String(i.id),t:i.name+(i.device_type==="weather"?" ⛅":"")}));
}
function lgFiltered(){
  const p=($("lgPlant")||{}).value||"", dp=($("lgDept")||{}).value||"",
        dv=($("lgDev")||{}).value||"";
  return lgAll.filter(i=>(!p||((i.plant||"HUB Plant")+"").trim()===p)
                         && (!dp||((i.department||"")+"").trim()===dp)
                         && (!dv||String(i.id)===dv));
}
function lgFillAll(){
  const kp=($("lgPlant")||{}).value||"", kd=($("lgDept")||{}).value||"",
        ki=($("lgDev")||{}).value||"";
  lgFill($("lgPlant"), lgPlantItems(), "All plants", kp);
  lgFill($("lgDept"),   lgDeptItems(),  "All departments", kd);
  lgFill($("lgDev"),    lgDevItems(),   "All devices", ki);
  if(!lgWired){                        // listeners sirf EK baar
    lgWired=true;
    const wire=(id,fn)=>{ const e=$(id); if(e) e.addEventListener("change",fn); };
    wire("lgPlant",()=>{ lgFill($("lgDept"),lgDeptItems(),"All departments");
                         lgFill($("lgDev"),lgDevItems(),"All devices"); lgRender(); });
    wire("lgDept", ()=>{ lgFill($("lgDev"),lgDevItems(),"All devices"); lgRender(); });
    wire("lgDev",  ()=>lgRender());
    const _c=$("lgClear");
    if(_c) _c.addEventListener("click",()=>{
      ["lgPlant","lgDept","lgDev"].forEach(id=>{const e=$(id); if(e) e.value="";});
      lgFillAll(); lgRender();
    });
  }
}
function lgRender(){
  const rows=lgFiltered();
  const _c=$("lgCount"); if(_c) _c.textContent=rows.length+" / "+lgAll.length+" devices";
  $("loggingRows").innerHTML=rows.map(i=>`<tr style="border-top:1px solid var(--border)">
      <td class="py-2 pr-3 font-semibold">${i.name}${i.device_type==="weather"?' <span style="color:var(--accent-2)">⛅</span>':""}</td><td class="pr-3">${i.department}</td>
      <td class="pr-3">${i.status}</td>
      <td><label class="switch"><input type="checkbox" data-logid="${i.id}" ${i.log_enabled?"checked":""}><span class="slider"></span></label>
        <span class="text-xs metric ml-2" data-logstate="${i.id}" style="color:var(--text-dim)">${i.log_enabled?"logging":"off"}</span></td></tr>`).join("")
    || `<tr><td colspan="4" class="py-3" style="color:var(--text-dim)">No devices match these filters — Clear kar ke dekhein.</td></tr>`;
  // each switch applies immediately (stop/start logging for that device)
  $("loggingRows").querySelectorAll("input[data-logid]").forEach(c=>c.addEventListener("change",async()=>{
    const id=c.dataset.logid;
    const rec=lgAll.find(x=>String(x.id)===id); if(rec) rec.log_enabled=c.checked;
    try{
      await send(`/api/inverter/${id}/logging`,"POST",{enabled:c.checked});
      const lbl=$("loggingRows").querySelector(`[data-logstate="${id}"]`);
      if(lbl) lbl.textContent = c.checked?"logging":"off";
      toast(c.checked?"Logging is ON for this device.":"Logging is OFF for this device.");
    }catch(e){ c.checked=!c.checked; if(rec) rec.log_enabled=c.checked; toast(e.message,"err"); }
  }));
}
async function saveLogging(){
  const inverters={};
  $("loggingRows").querySelectorAll("input[data-logid]").forEach(c=>{ inverters[c.dataset.logid]=c.checked; });
  let li=parseInt($("logInterval").value); if(isNaN(li)||li<0) li=0;
  if(li>0) li=Math.max(5,li);
  try{
    await send("/api/logging","POST",{ logging_enabled:$("logEnabled").checked, log_interval:li, inverters });
    // intervals badle -> historical + Live Summary dono timers dobara set
    await initChartInterval();
    toast("Logging config saved (also saved to Excel).");
  }catch(e){ toast(e.message,"err"); }
}

/* ---------------- user management ---------------- */
async function loadUsers(opts){
  const isAdmin=currentUser&&currentUser.role==="admin";
  const canUserMgmt=currentUser&&(currentUser.role==="admin"||(currentUser.perms||[]).includes("user_mgmt"));
  $("userDenied").classList.toggle("hidden", canUserMgmt);
  $("addUserBtn").classList.toggle("hidden", !canUserMgmt);
  // Sirf page khulne par branding form bharo. 10-second wale periodic refresh
  // par NAHI — warna type karte waqt fields beech me reset ho jate hain.
  if(!(opts && opts.periodic)) loadBrandingForm(isAdmin);   // branding card isi page par
  if(!canUserMgmt){ $("userRows").innerHTML=""; return; }
  try{
    const d=await getJSON("/api/users");
    const onlineCount=d.users.filter(u=>u.online).length;
    $("userRows").innerHTML=d.users.map(u=>{
      // Login source: device/browser + IP (kahan se online hua)
      const dl=(u.last_login_device||"").toLowerCase();
      const devIcon=!u.last_login_device?"":((dl.indexOf("android")>=0||dl.indexOf("iphone")>=0||dl.indexOf("ipad")>=0||dl.indexOf("phone")>=0)?"📱":"💻");
      const devCell=u.last_login_device
        ? `<div>${devIcon} ${u.last_login_device}</div>`
        : `<span style="color:var(--text-dim)">—</span>`;
      const dot=u.online
        ? `<span style="color:var(--ok)">●</span> Online`
        : (u.last_active
            ? `<span style="color:var(--text-dim)">○</span> <span style="color:var(--text-dim)">Last seen ${timeAgo(u.last_active)}</span>`
            : `<span style="color:var(--text-dim)">○</span> <span style="color:var(--text-dim)">Never logged in</span>`);
      return `<tr style="border-top:1px solid var(--border)">
      <td class="py-2 pr-3 font-semibold">${u.username}</td><td class="pr-3">${u.full_name||"—"}</td>
      <td class="pr-3">${roleCell(u)}</td><td class="pr-3">${u.enabled?"Yes":"No"}</td>
      <td class="pr-3 text-sm">${dot}</td>
      <td class="pr-3 text-sm">${devCell}</td>
      <td><button class="btn" style="padding:.15rem .5rem" data-uedit="${u.id}">Edit</button>
      <button class="btn btn-danger" style="padding:.15rem .5rem" data-udel="${u.id}" data-uname="${u.username}">Del</button></td></tr>`;
    }).join("");
    if($("userOnlineCount")) $("userOnlineCount").textContent=`${onlineCount} online`;
    $("userRows").querySelectorAll("button[data-uedit]").forEach(b=>b.addEventListener("click",()=>openUserModal(d.users.find(x=>x.id==b.dataset.uedit))));
    $("userRows").querySelectorAll("button[data-udel]").forEach(b=>b.addEventListener("click",()=>deleteUser(b.dataset.udel,b.dataset.uname)));
  }catch(e){ console.error(e); }
}

/* "X min ago" jaisa short relative time */
function timeAgo(iso){
  try{
    const s=Math.max(0,(Date.now()-new Date(iso).getTime())/1000);
    if(s<60) return "just now";
    if(s<3600) return Math.floor(s/60)+"m ago";
    if(s<86400) return Math.floor(s/3600)+"h ago";
    return Math.floor(s/86400)+"d ago";
  }catch(e){ return ""; }
}

/* Role + per-grant feature badges for the users table */
const PERM_LABEL={data_editor:"Data Editor", user_mgmt:"User Mgmt", kwh_rebuild:"kWh Rebuild", connectivity:"Connectivity", setup:"Setup", alarm:"Alarms", alarm_cfg:"Alarm Settings"};
function roleCell(u){
  const extra=(u.perms||[]).filter(p=>PERM_LABEL[p]);
  const chips = extra.map(p=>`<span class="invchip" style="font-size:.62rem">${PERM_LABEL[p]}</span>`).join(" ")||"<span style=\"color:var(--text-dim)\">—</span>";
  // Assignment chips: user ko KIS plant/dept/inverter tak mehdood rakha gaya hai.
  const sc=u.scope||{};
  const P=sc.plants||[], D=sc.departments||[], I=sc.inverters||[];
  const mode = sc.mode || ((P.length||D.length||I.length)?"scoped":"all");
  const bits=[];
  if(P.length) bits.push(`🌱 ${P.length===1?P[0]:P.length+" plants"}`);
  if(D.length) bits.push(`🏢 ${D.length===1?D[0]:D.length+" depts"}`);
  if(I.length) bits.push(`⚙️ ${I.length} inverter${I.length>1?"s":""}`);
  const scopeLine = (mode!=="scoped")
    ? `<div class="mt-1" style="font-size:.62rem;opacity:.55">🌐 all data</div>`
    : bits.length
      ? `<div class="mt-1 flex flex-wrap gap-1" style="font-size:.62rem">${bits.join(" ")}</div>`
      : `<div class="mt-1" style="font-size:.62rem;opacity:.55">🚫 no data</div>`;
  return `<div>${u.role}</div><div class="mt-1 flex flex-wrap gap-1" style="font-size:.62rem">${(u.role==="admin"?"<span style=\"opacity:.5\">all</span>":"")}${chips}</div>${scopeLine}`;
}

/* ---------------- Branding ---------------- */
let brandNewLogo=null;   // null = na badla; "" = default par reset; "data:..." = naya
// User ne branding form me kuch likha/chuna hai aur abhi Save nahi kiya.
// Users page har ~10 sec loadUsers() chalata hai (online status ke liye), aur
// wo loadBrandingForm() ko bulata tha jo fields ko server ki value se DOBARA
// bhar deta tha — is liye admin jo bhi likhta wo thori der baad khud saaf ho
// jata tha (aur chuna hua logo bhi zaya ho jata tha). Ab jab tak form "dirty"
// hai, refresh use haath nahi lagata.
let brandDirty=false;

function renderBrandLogo(logo){
  const box=$("brandIcon"), prev=$("brandLogoPreview");
  const html = logo
    ? `<img src="${logo}" style="width:100%;height:100%;object-fit:cover" alt="logo"/>`
    : `<span class="text-black font-bold">☀</span>`;
  if(box) box.innerHTML = html;
  if(prev) prev.innerHTML = logo
    ? `<img src="${logo}" style="width:100%;height:100%;object-fit:cover" alt="logo"/>`
    : `<span class="text-black font-bold" style="font-size:34px">☀</span>`;
}

async function applyBranding(){
  // sidebar name/label/logo har page par set karo
  try{
    const b=await getJSON("/api/branding");
    if($("brandNameSide")) $("brandNameSide").textContent=b.name||"HUB Amp-Temp";
    if($("brandLabelSide")) $("brandLabelSide").textContent=b.label||"Plant Monitoring";
    renderBrandLogo(b.logo||"");
    document.title=`${b.name||"HUB Amp-Temp"} · ${b.label||"Plant Monitoring"}`;
    return b;
  }catch(e){ return null; }
}

async function loadBrandingForm(isAdmin){
  if(!$("brandName")) return;
  $("brandDenied").classList.toggle("hidden", isAdmin);
  ["brandName","brandLabel","brandSave","brandLogoFile","brandLogoClear"].forEach(id=>{
    const el=$(id); if(el) el.disabled=!isAdmin;
  });
  const b=await applyBranding();          // sidebar ka logo/naam hamesha taza
  if(b && !brandDirty){                    // …magar form sirf tab jab user ne
    $("brandName").value=b.name===("HUB Amp-Temp")?"":b.name||"";   // usay chheRa na ho
    $("brandLabel").value=b.label===("Plant Monitoring")?"":b.label||"";
    brandNewLogo=null;
  }
}

async function saveBranding(){
  const body={name:$("brandName").value, label:$("brandLabel").value};
  if(brandNewLogo!==null) body.logo=brandNewLogo;   // sirf tab bhejo jab badla ho
  try{
    await send("/api/branding","POST",body);
    $("brandMsg").textContent="✅ Saved";
    brandNewLogo=null;
    brandDirty=false;              // save ke baad refresh dobara sambhal le
    await applyBranding();
  }catch(e){ $("brandMsg").textContent="❌ "+e.message; }
}

function initBrandingControls(){
  const f=$("brandLogoFile");
  if(f) f.addEventListener("change",()=>{
    const file=f.files&&f.files[0]; if(!file) return;
    if(file.size>500*1024){ $("brandMsg").textContent="❌ Logo must be smaller than 500KB"; f.value=""; return; }
    const rd=new FileReader();
    rd.onload=()=>{ brandNewLogo=rd.result; brandDirty=true; renderBrandLogo(rd.result); $("brandMsg").textContent="Logo selected — press Save"; };
    rd.readAsDataURL(file);
  });
  // typing/logo select hote hi form ko "dirty" mark karo
  ["brandName","brandLabel"].forEach(id=>{
    const el=$(id);
    if(el) el.addEventListener("input",()=>{ brandDirty=true; });
  });
  const clr=$("brandLogoClear");
  if(clr) clr.addEventListener("click",()=>{ brandNewLogo=""; brandDirty=true; renderBrandLogo(""); $("brandMsg").textContent="Default logo — press Save"; });
  const sv=$("brandSave");
  if(sv) sv.addEventListener("click",saveBranding);
}
function userRoleChanged(){
  const isAdmin=$("u_role").value==="admin";
  document.querySelectorAll("#userModal input[data-perm]").forEach(cb=>{
    cb.disabled=isAdmin; if(isAdmin) cb.checked=false;
  });
  // Admin ko hamesha poora data milta hai — assignment UI us par bekar hai.
  ["u_mode_all","u_mode_scoped"].forEach(id=>{ const el=$(id); if(el) el.disabled=isAdmin; });
  document.querySelectorAll("#u_scopeBoxes input[type=checkbox]").forEach(cb=>{
    cb.disabled=isAdmin; if(isAdmin) cb.checked=false;
  });
  if(isAdmin && $("u_mode_all")){ $("u_mode_all").checked=true; dataModeChanged(); }
  if($("u_permNote")) $("u_permNote").textContent = isAdmin
    ? "Admin gets all features automatically." : "Grant individual features to this user.";
}
async function openUserModal(u){
  editingUser=u?u.id:null;
  $("userModalTitle").textContent=u?`Edit User · ${u.username}`:"Add User";
  $("u_name").value=u?u.username:""; $("u_name").disabled=!!u;
  $("u_full").value=u?(u.full_name||""):"";
  $("u_role").value=u?u.role:"viewer";
  $("u_enabled").value=u?(u.enabled?"1":"0"):"1";
  $("u_pw").value=""; $("u_pwhint").textContent=u?"(blank = no change)":"";
  const perms=u&&u.perms?u.perms:[];
  document.querySelectorAll("#userModal input[data-perm]").forEach(cb=>{ cb.checked=perms.includes(cb.value); });
  await fillScopeSelects(u);     // tick ban jane — warna jaldi Save = wipe
  userRoleChanged();
  $("userMsg").textContent="";
  openModal("userModal");
}

/* Assignment dropdowns: saare plants/departments/inverters (admin = sab). */
async function fillScopeSelects(u){
  let devs=[];
  try{ const d=await getJSON("/api/inverters", true); devs=(d&&d.inverters)||[]; }
  catch(e){ devs=allInverters||[]; }
  const uniq=a=>[...new Set(a.filter(x=>String(x||"").trim()))].sort((x,y)=>String(x).localeCompare(String(y)));
  const plants=uniq(devs.map(d=>d.plant||"HUB Plant"));
  const depts=uniq(devs.map(d=>d.department));
  const sc=(u&&u.scope)||{};
  const P=new Set((sc.plants||[]).map(String));
  const D=new Set((sc.departments||[]).map(String));
  const I=new Set((sc.inverters||[]).map(String));
  // Legacy scope (bina mode) ka wohi matlab jo pehle tha.
  const mode = sc.mode || ((P.size||D.size||I.size) ? "scoped" : "all");
  $("u_mode_all").checked = (mode!=="scoped");
  $("u_mode_scoped").checked = (mode==="scoped");
  // CHECKBOX list — single click se tick/untick (multi-select me ctrl zaroori
  // thi aur click doosre selections bhi hata deta tha — isi se "hat-ta nahi" tha).
  const box=(id,items,selected,labelOf)=>{
    $(id).innerHTML = items.length
      ? items.map(v=>`<label><input type="checkbox" value="${v}"${selected.has(String(v))?" checked":""}> ${labelOf(v)}</label>`).join("")
      : `<span style="opacity:.6">— abhi kuch nahi hai —</span>`;
  };
  box("u_plants", plants, P, v=>v);
  box("u_departments", depts, D, v=>v);
  box("u_inverters", devs.map(d=>d.id), I, v=>{
    const d=devs.find(x=>String(x.id)===String(v));
    return d ? `${d.name} · ${d.department||"—"}` : v;
  });
  dataModeChanged();
}

/* 🌐 All data vs 🔒 Only assigned — tick sab fix (aur lock) karta hai. */
function dataModeChanged(){
  const scoped = $("u_mode_scoped") && $("u_mode_scoped").checked;
  ["u_plants","u_departments","u_inverters"].forEach(id=>{
    const el=$(id); if(el) el.classList.toggle("locked", !scoped); });
  if($("u_scopeNote")) $("u_scopeNote").textContent = scoped
    ? "Sirf neeche ✔ tick kiye hue cheezein ye user dekh/payega. 🌱 Plant tick karne par uske SAARE departments aur inverters khud-ba-khud usi me shamil ho jaate hain — alag se chunne ki zaroorat nahi. Kuch bhi untick karna = wo cheez hat jayegi."
    : "Ye user poora data dekh sakega (jaise pehle). Kisi ko limit karne ke liye “🔒 Only assigned” chunein aur neeche tick karein.";
}
function clearScopeBox(id){
  const el=$(id); if(!el) return;
  el.querySelectorAll("input[type=checkbox]").forEach(c=>{ c.checked=false; });
}
async function saveUser(){
  const perms=[...document.querySelectorAll("#userModal input[data-perm]:checked")].map(cb=>cb.value);
  const picked=id=>[...$(id).querySelectorAll("input[type=checkbox]:checked")].map(c=>c.value);
  const mode=( $("u_mode_scoped") && $("u_mode_scoped").checked ) ? "scoped" : "all";
  const scope={ mode, plants:picked("u_plants"), departments:picked("u_departments"), inverters:picked("u_inverters") };
  if(mode==="scoped" && !(scope.plants.length||scope.departments.length||scope.inverters.length)){
    $("userMsg").textContent="“Only assigned” chuna hai — kam se kam ek plant/department/inverter tick karein, ya “🌐 All data” chunein.";
    return;
  }
  const body={ full_name:$("u_full").value.trim(), role:$("u_role").value, enabled:$("u_enabled").value==="1", perms };
  // Sirf admin assignment badal sakta hai (backend bhi yahi 403 deta hai);
  // non-admin user_mgmt wala warna poora save request 403 kha leta.
  if(!currentUser || currentUser.role==="admin") body.scope=scope;
  const pw=$("u_pw").value;
  try{
    if(editingUser){
      if(pw) body.password=pw;
      await send(`/api/users/${editingUser}`,"PUT",body);
    }else{
      body.username=$("u_name").value.trim(); body.password=pw;
      if(!body.username||!body.password){ $("userMsg").textContent="Username and password are required."; return; }
      await send("/api/users","POST",body);
    }
    toast("User saved."); closeModal("userModal"); loadUsers();
  }catch(e){ $("userMsg").textContent=e.message; }
}
async function deleteUser(id,name){
  if(!confirm(`Delete user "${name}"?`)) return;
  try{ await send(`/api/users/${id}`,"DELETE"); toast("User deleted."); loadUsers(); }
  catch(e){ toast(e.message,"err"); }
}
async function doLogout(){
  try{ await send("/api/logout","POST"); }catch(e){}
  gotoLogin();
}
/* Setup page ke Modbus tuning fields  ->  /api/settings keys */
const MB_FIELDS={mbTimeout:"modbus_timeout", mbRetries:"modbus_retries",
  mbBudget:"modbus_budget", mbReqDelay:"modbus_request_delay_ms",
  mbConnDelay:"modbus_connect_delay_ms", mbMaxBlock:"modbus_max_block",
  mbMaxGap:"modbus_max_gap", mbFails:"modbus_fails_before_cooloff",
  mbCooloff:"modbus_cooloff_seconds", mbMinInterval:"modbus_min_device_interval", mbJitter:"modbus_retry_jitter_ms", mbHold:"hold_last_minutes", mbContention:"modbus_contention_budget",
  mbPollInterval:"poll_interval"};
const MB_DEFAULTS={modbus_timeout:3, modbus_retries:3, modbus_budget:0,
  modbus_request_delay_ms:0, modbus_connect_delay_ms:0, modbus_max_block:100,
  modbus_max_gap:8, modbus_fails_before_cooloff:3, modbus_cooloff_seconds:30,
  modbus_min_device_interval:0, modbus_retry_jitter_ms:300, hold_last_minutes:5, modbus_contention_budget:8,
  poll_interval:5};

/* ================== 🔔 patch31: ALARM SYSTEM (UI) ==================
   Page: /alarms — events list + per-device limits (⚙).
   DONO gates zaroori (loadMe): global switch ON + 'alarm' perm — warna
   function hi nahi dikhta. Rows/limits sirf scope ke devices (backend). */
const ALM_KINDS={connect:"🔌 Connected",disconnect:"❌ Disconnected",enable:"✅ Enabled",
                 disable:"⏸ Disabled",value_high:"🔺 Above",value_low:"🔻 Below",
                 value_eq:"🟰 Equal",value_ne:"🚫 Not equal",
                 fault:"⚡ Fault"};   // 🔔 patch69
/* 🔔 patch37 — rule operator ke symbols (chips + modal) */
const ALM_OP={gt:">",gte:"≥",lt:"<",lte:"≤",eq:"=",ne:"≠"};
const ALM_INV_FIELDS=[["power_kw","Power kW"],["voltage_v","Voltage V"],["current_a","Current A"],
                      ["frequency_hz","Frequency Hz"],["energy_kwh","Energy kWh (meter)"],["temp_c","Temp °C"]];
const ALM_WX_FIELDS=[["irradiance","Irradiance W/m²"],["amb_temp","Ambient °C"],["humidity","Humidity %"],
                     ["pressure","Pressure hPa"],["wind_speed","Wind m/s"],["wind_direction","Wind dir °"]];
const ALM_BADGE={connect:"var(--ok)",disconnect:"var(--danger)",enable:"var(--ok)",
                 disable:"var(--warn)",value_high:"var(--danger)",value_low:"#d97706",
                 value_eq:"var(--warn)",value_ne:"#7c3aed",fault:"var(--danger)"};
let alLive=[], alHist=[], alHistTotal=0, alCfg=[], almFaultCodes=[], almFaultWatch=[],
    almTemplates=[], almAssign={}, almFaultReg={}, almWired=false,
    almCurId=null, acfWired=false;

/* 🔔 patch32/33 — KPI tiles + tabs + relative time */
/* 🔔 patch36 — 3 tabs: Live Faults / Historical Faults / Alarm Settings.
   KPIs + filter card SHARED hain (live/history par dikhte hain, settings par
   nahi). Purana storage key "events" -> "live" map ho jata hai. */
function almTab(name, save=true){
  if(name==="events") name="live";
  const l=$("almTabLive"), h=$("almTabHistory"), se=$("almTabSettings"),
        sh=$("almEventShared");
  const isSet=name==="settings";
  if(l) l.style.display = name==="live" ? "" : "none";
  if(h) h.style.display = name==="history" ? "" : "none";
  if(se) se.style.display = isSet ? "" : "none";
  if(sh) sh.style.display = isSet ? "none" : "";
  document.querySelectorAll(".alm-tab").forEach(t=>t.classList.toggle("active", t.dataset.tab===name));
  if(save){ try{ localStorage.setItem("almTab", name); }catch(e){} }
}
/* 🔔 patch36 — Alarm Settings access: sirf admin ya jise 'alarm_cfg' grant
   ho (Users page -> Feature access -> Alarm Settings). perms STRING aati
   hai — split karke exact match (substring nahi). */
function almPermList(){
  const p=(currentUser||{}).perms;
  return Array.isArray(p)?p:String(p||"").split(",").map(x=>x.trim()).filter(Boolean);
}
function almCanCfg(){
  return (currentUser||{}).role==="admin"||almPermList().includes("alarm_cfg");
}
function almAgo(iso){
  try{
    const s=Math.max(0,(Date.now()-new Date(iso).getTime())/1000);
    if(s<60) return Math.floor(s)+"s ago";
    if(s<3600) return Math.floor(s/60)+"m ago";
    if(s<86400) return Math.floor(s/3600)+"h ago";
    return Math.floor(s/86400)+"d ago";
  }catch(e){ return ""; }
}
/* 🔔 patch34 — LIVE vs HISTORICAL: duration format + row cells + KPI/badges */
function almDur(sec){
  if(sec==null||isNaN(sec)) return "—";
  sec=Math.max(0,Math.floor(sec));
  if(sec<60) return sec+"s";
  if(sec<3600) return Math.floor(sec/60)+"m "+(sec%60)+"s";
  if(sec<86400) return Math.floor(sec/3600)+"h "+Math.floor((sec%3600)/60)+"m";
  return Math.floor(sec/86400)+"d "+Math.floor((sec%86400)/3600)+"h";
}
function alFaultCell(a){
  const col=ALM_BADGE[a.kind]||"var(--text-dim)";
  const pill=`<span class="alm-pill" style="background:color-mix(in srgb,${col} 13%,transparent);color:${col}">${ALM_KINDS[a.kind]||a.kind}</span>`;
  const esc=(s)=>String(s===0?"0":(s||"")).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let out=pill;
  // 🔔 patch74/79 — fault code ki description + device ka state code/naam
  if(a.kind==="fault" && a.fault_desc){
    out+=`<div class="text-[11px] mt-0.5" style="color:var(--text-dim);max-width:16rem" title="${esc(a.fault_desc)}">${esc(a.fault_desc)}</div>`;
  }
  // 🔔 patch80 — state CODE UI me nahi, sirf naam
  if(a.status_desc){
    out+=`<div class="text-[10px] mt-0.5" style="color:var(--text-mut)">Status: ${esc(a.status_desc)}</div>`;
  } else if(a.kind!=="fault" && a.field){
    out+=` <span class="text-[11px]" style="color:var(--text-mut)">${esc(a.field)}</span>`;
  }
  return out;
}
function alDeviceCell(a){
  return `<div class="alm-device"><div class="alm-avatar">${a.device_type==="weather"?"⛅":"⚡"}</div><div class="font-semibold whitespace-nowrap">${a.inverter}</div></div>`;
}
function almUpdateStats(){
  const now=Date.now();
  const in24=(iso)=>{ try{ return (now-new Date(iso).getTime())<=86400000; }catch(e){ return false; } };
  const L=$("almStatLive"), T=$("almStatTotal"), D24=$("almStat24"),
        lim=$("almStatLimits"), dv=$("almStatDevs");
  if(L){ L.textContent=alLive.length; L.style.color=alLive.length?"var(--danger)":"var(--ok)"; }
  if(T) T.textContent=alHistTotal;
  if(D24) D24.textContent=alHist.filter(a=>in24(a.ts)).length+alLive.filter(a=>in24(a.ts)).length;
  if(lim) lim.textContent=alCfg.filter(x=>Object.keys(x.rules||{}).length).length;
  if(dv) dv.textContent=alCfg.length;
  const tb=$("almTabEvBadge");              // Event tab par LIVE count (red badge)
  if(tb){ tb.textContent=alLive.length>99?"99+":String(alLive.length); tb.style.display=alLive.length?"":"none"; }
  const lb=$("almLiveBadge");
  if(lb){ lb.textContent=alLive.length; lb.style.display=alLive.length?"":"none"; }
  const hb=$("almHistBadge");
  if(hb){ hb.textContent=alHist.length; hb.style.display=""; }
  const _c=$("alCount");
  if(_c) _c.textContent="live "+alFiltered(alLive).length+" · history "+alFiltered(alHist).length;
}

/* 🔔 patch32 — Alarm settings table ke apne cascading filters (acf = alarm cfg) */
function acfPlantItems(){
  return [...new Set(alCfg.map(x=>((x.plant||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function acfDeptItems(){
  const p=($("acfPlant")||{}).value||"";
  return [...new Set(alCfg.filter(x=>!p||((x.plant||"HUB Plant")+"").trim()===p)
                     .map(x=>((x.department||"")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function acfDevItems(){
  const p=($("acfPlant")||{}).value||"", dp=($("acfDept")||{}).value||"";
  return alCfg.filter(x=>(!p||((x.plant||"HUB Plant")+"").trim()===p)
                         && (!dp||((x.department||"")+"").trim()===dp))
    .map(x=>({v:String(x.id),t:x.name+(x.device_type==="weather"?" ⛅":"")}));
}
function acfFiltered(){
  const p=($("acfPlant")||{}).value||"", dp=($("acfDept")||{}).value||"", dv=($("acfDev")||{}).value||"";
  return alCfg.filter(x=>(!p||((x.plant||"HUB Plant")+"").trim()===p)
      && (!dp||((x.department||"")+"").trim()===dp) && (!dv||String(x.id)===dv));
}
function acfFillAll(){
  const kp=($("acfPlant")||{}).value||"", kd=($("acfDept")||{}).value||"", ki=($("acfDev")||{}).value||"";
  alFill($("acfPlant"),acfPlantItems(),"All plants",kp);
  alFill($("acfDept"),acfDeptItems(),"All departments",kd);
  alFill($("acfDev"),acfDevItems(),"All devices",ki);
  if(!acfWired){
    acfWired=true;
    const wire=(id,fn)=>{ const e=$(id); if(e) e.addEventListener("change",fn); };
    wire("acfPlant",()=>{ alFill($("acfDept"),acfDeptItems(),"All departments");
                          alFill($("acfDev"),acfDevItems(),"All devices"); renderAlarmCfg(); });
    wire("acfDept", ()=>{ alFill($("acfDev"),acfDevItems(),"All devices"); renderAlarmCfg(); });
    wire("acfDev",  ()=>renderAlarmCfg());
    const _c=$("acfClear");
    if(_c) _c.addEventListener("click",()=>{
      ["acfPlant","acfDept","acfDev"].forEach(id=>{const e=$(id); if(e) e.value="";});
      acfFillAll(); renderAlarmCfg();
    });
  }
}

function alFill(el, items, allLabel, keep){
  if(!el) return;
  el.innerHTML=`<option value="">${allLabel}</option>`+
    items.map(x=>`<option value="${x.v}">${x.t}</option>`).join("");
  el.value=(keep&&items.some(x=>x.v===keep))?keep:"";
}
function alPlantItems(){
  return [...new Set(allInverters.map(i=>((i.plant||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function alDeptItems(){
  const p=($("alPlant")||{}).value||"";
  return [...new Set(allInverters.filter(i=>!p||((i.plant||"HUB Plant")+"").trim()===p)
                     .map(i=>((i.department||"")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function alDevItems(){
  const p=($("alPlant")||{}).value||"", dp=($("alDept")||{}).value||"";
  return allInverters.filter(i=>(!p||((i.plant||"HUB Plant")+"").trim()===p)
                         && (!dp||((i.department||"")+"").trim()===dp))
    .map(i=>({v:String(i.id),t:i.name+(i.device_type==="weather"?" ⛅":"")}));
}
function alFiltered(list){
  const p=($("alPlant")||{}).value||"", dp=($("alDept")||{}).value||"",
        dv=($("alDev")||{}).value||"", k=($("alKind")||{}).value||"";
  return (list||[]).filter(a=>(!p||a.plant===p) && (!dp||a.department===dp)
      && (!dv||String(a.inverter_id)===dv) && (!k||a.kind===k));
}
function alFillAll(){
  const kp=($("alPlant")||{}).value||"", kd=($("alDept")||{}).value||"", ki=($("alDev")||{}).value||"";
  alFill($("alPlant"),alPlantItems(),"All plants",kp);
  alFill($("alDept"),alDeptItems(),"All departments",kd);
  alFill($("alDev"),alDevItems(),"All devices",ki);
  if(!almWired){
    almWired=true;
    const wire=(id,fn)=>{ const e=$(id); if(e) e.addEventListener("change",fn); };
    wire("alPlant",()=>{ alFill($("alDept"),alDeptItems(),"All departments");
                         alFill($("alDev"),alDevItems(),"All devices"); alRender(); });
    wire("alDept", ()=>{ alFill($("alDev"),alDevItems(),"All devices"); alRender(); });
    wire("alDev",()=>alRender()); wire("alKind",()=>alRender());
    const _c=$("alClear");
    if(_c) _c.addEventListener("click",()=>{
      ["alPlant","alDept","alDev","alKind"].forEach(id=>{const e=$(id); if(e) e.value="";});
      alFillAll(); alRender();
    });
    // 🔔 patch38 — Excel export: current tab (live/history) + filters.
    const _ex=$("alExport");
    if(_ex) _ex.addEventListener("click",()=>{
      const st=document.querySelector(".alm-tab.active");
      const state=(st&&st.dataset.tab==="history")?"history":"live";
      const p=($("alPlant")||{}).value||"", dp=($("alDept")||{}).value||"",
            dv=($("alDev")||{}).value||"", k=($("alKind")||{}).value||"";
      const u=new URLSearchParams();
      u.set("state",state); u.set("plant",p);   // plant= hamesha (withPlant na chhere)
      if(dp) u.set("department",dp);
      if(dv) u.set("device",dv);
      if(k) u.set("kind",k);
      dl("/api/alarms/export?"+u.toString());
      toast("Excel export download ho raha hai — "+state+" faults.");
    });
    const _m=$("almMaster");
    if(_m) _m.addEventListener("change",async()=>{
      try{
        await send("/api/settings","POST",{alarm_enabled:_m.checked});
        window._alarmAllowed=_m.checked||((currentUser||{}).role==="admin");
        const s=$("almMasterState");
        if(s) s.textContent=_m.checked?"ON · visible to alarm users":"OFF · hidden from everyone";
        toast(_m.checked?"Alarm function ENABLED":"Alarm function DISABLED");
      }catch(e){ toast(e.message||"Failed","err"); }
    });
  }
}
function alRenderLive(){
  const rows=alFiltered(alLive);
  $("alRows").innerHTML=rows.map(a=>{
    const col=ALM_BADGE[a.kind]||"var(--text-dim)";
    const run=(Date.now()-new Date(a.ts).getTime())/1000;
    return `<tr title="${(a.message||"").replace(/"/g,"&quot;")}" style="box-shadow:inset 3px 0 0 ${col}">
      <td class="whitespace-nowrap"><strong>${a.plant}</strong></td>
      <td class="whitespace-nowrap">${a.department||"—"}</td>
      <td>${alDeviceCell(a)}</td>
      <td>${alFaultCell(a)}</td>
      <td>${a.kind==="fault"?(a.fault_desc||"—"):(a.value==null?"—":a.value)}</td>
      <td class="metric">${a.threshold==null?"—":a.threshold}</td>
      <td><div class="whitespace-nowrap" style="font-variant-numeric:tabular-nums">${fmtTime(a.ts)}</div>
          <div class="text-[11px]" style="color:var(--text-mut);margin-top:2px">${almAgo(a.ts)}</div></td>
      <td><span class="alm-pill" style="background:color-mix(in srgb,var(--danger) 12%,transparent);color:var(--danger);border:1px solid color-mix(in srgb,var(--danger) 22%,transparent)"><span style="width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block"></span>${almDur(run)}</span></td>
    </tr>`;
  }).join("")
    || `<tr><td colspan="8"><div class="alm-empty"><div class="ico">✅</div><div class="t">No active faults</div><div>Sab devices normal chal rahe hain.</div></div></td></tr>`;
}
function alRenderHist(){
  const rows=alFiltered(alHist);
  $("alHistRows").innerHTML=rows.map(a=>{
    const dur=(a.end&&a.ts)?((new Date(a.end).getTime()-new Date(a.ts).getTime())/1000):null;
    return `<tr title="${(a.message||"").replace(/"/g,"&quot;")}">
      <td class="whitespace-nowrap"><strong>${a.plant}</strong></td>
      <td class="whitespace-nowrap">${a.department||"—"}</td>
      <td>${alDeviceCell(a)}</td>
      <td>${alFaultCell(a)}</td>
      <td>${a.kind==="fault"?(a.fault_desc||"—"):(a.value==null?"—":a.value)}</td>
      <td class="metric">${a.threshold==null?"—":a.threshold}</td>
      <td class="whitespace-nowrap" style="font-variant-numeric:tabular-nums">${fmtTime(a.ts)}</td>
      <td class="whitespace-nowrap" style="font-variant-numeric:tabular-nums">${a.end?fmtTime(a.end):"—"}</td>
      <td><span class="metric font-semibold" style="color:var(--text)">${almDur(dur)}</span></td>
    </tr>`;
  }).join("")
    || `<tr><td colspan="9"><div class="alm-empty"><div class="ico">📜</div><div class="t">No historical faults</div><div>Abhi koi resolved fault record nahi.</div></div></td></tr>`;
}
function alRender(){ alRenderLive(); alRenderHist(); almUpdateStats(); }
let _almLoading=false;
async function loadAlarms(opts){
  const eventsOnly = !!(opts && opts.eventsOnly);
  if(_almLoading) return;
  _almLoading=true;
  try{
    // 🛠️ patch31b — /alarms par allInverters khali hota hai (ye list Plant
    // Overview/Setup se bharti hai) — warna filter dropdowns khali reh jate.
    if(!allInverters.length){
      try{ const r=await getJSON("/api/inverters"); allInverters=r.inverters||[]; }catch(e){}
    }
    // 🔔 patch34 — do alag list: LIVE (end khula) + HISTORICAL (end set).
    const [lv,hi]=await Promise.all([
      getJSON("/api/alarms?state=live&limit=500"),
      getJSON("/api/alarms?state=history&limit=500")]);
    alLive=lv.alarms||[]; alHist=hi.alarms||[]; alHistTotal=hi.total||alHist.length;
    alFillAll(); alRender();
    // Heavy config/settings refresh sirf full load par (page open / manual).
    // Periodic tick par sirf events refresh karo — warna page hang/stutter hota hai.
    if(eventsOnly) return;
    const isAdmin=(currentUser||{}).role==="admin";
    if($("almMasterWrap")) $("almMasterWrap").classList.toggle("hidden",!isAdmin);
    if(isAdmin){
      try{
        const s=await getJSON("/api/settings");
        if($("almMaster")) $("almMaster").checked=!!s.alarm_enabled;
        if($("almMasterState")) $("almMasterState").textContent=
          s.alarm_enabled?"ON · visible to alarm users":"OFF · hidden from everyone";
      }catch(e){}
    }
    // 🔔 patch36 — Alarm Settings tab SIRF alarm_cfg grant wale user ko.
    const canCfg=almCanCfg();
    const _st=document.querySelector('.alm-tab[data-tab="settings"]');
    if(_st) _st.style.display=canCfg?"":"none";
    if(canCfg) loadAlarmCfg();
    else{
      const se=$("almTabSettings");
      if(se && se.style.display!=="none") almTab("live", false);
    }
  }catch(e){ const m=$("alMsg"); if(m) m.textContent=e.message||"Failed to load alarms"; }
  finally{ _almLoading=false; }
}

/* -------- per-device alarm settings (min/max limits) -------- */
function renderAlarmCfg(){
  const rows=acfFiltered();
  const _c=$("acfCount"); if(_c) _c.textContent=rows.length+" / "+alCfg.length+" devices";
  $("alCfgRows").innerHTML=rows.map(x=>{
    const rules=Object.entries(x.rules||{}).map(([f,l])=>{
      const ops=Array.isArray(l.ops)?l.ops:(l.op?[l.op]:[]);
      const sym=ops.map(o=>ALM_OP[o]||o).join("")||"—";
      return `<span class="alm-pill mr-1 mb-1" style="background:var(--surface-2);border:1px solid var(--border);color:var(--text-dim)" title="${f}">${f}: ${sym} ${l.val==null?"—":l.val}</span>`;}).join("")
      ||'<span style="color:var(--text-mut)">no limits</span>';
    return `<tr>
      <td><div class="alm-device"><div class="alm-avatar">${x.device_type==="weather"?"⛅":"⚡"}</div>
          <div><div class="font-semibold">${x.name}</div>
          <div class="text-[11px]" style="color:var(--text-mut)">${x.device_type==="weather"?"weather station":"inverter"}</div></div></div></td>
      <td class="whitespace-nowrap">${x.department||"—"}</td>
      <td class="whitespace-nowrap">${x.plant}</td>
      <td class="text-xs whitespace-nowrap" style="color:var(--text-dim)">${x.model||"—"}</td>
      <td>${x.enabled?'<span class="alm-pill" style="background:color-mix(in srgb,var(--ok) 13%,transparent);color:var(--ok)">● ON</span>':'<span class="alm-pill" style="background:var(--surface-2);color:var(--text-mut)">● OFF</span>'}</td>
      <td>${rules}</td>
      <td class="text-right whitespace-nowrap"><button class="btn alm-cfg alm-mini" data-id="${x.id}">⚙ Settings</button></td>
    </tr>`;
  }).join("")||`<tr><td colspan="7"><div class="alm-empty"><div class="ico">⚙️</div>No devices match these filters.</div></td></tr>`;
  $("alCfgRows").querySelectorAll(".alm-cfg").forEach(b=>
    b.addEventListener("click",()=>openAlarmModal(parseInt(b.dataset.id))));
  almUpdateStats();
}
async function loadAlarmCfg(){
  try{
    const d=await getJSON("/api/alarm-config");
    alCfg=d.devices||[];
    try{ const fc=await getJSON("/api/fault-codes");
      almFaultCodes=fc.codes||[]; almFaultWatch=fc.watch||[];
      almTemplates=fc.templates||[]; almAssign=fc.assign||{};
      almFaultReg=fc.fault_reg||{}; }
    catch(e){ almFaultCodes=[]; almFaultWatch=[]; }
    almInitTemplates();
    acfFillAll();
    renderAlarmCfg();
  }catch(e){ /* gate ne roka ho — chup chaap */ }
}
let almModalTags=[];
function almSelectedCodes(){
  const sel=$("almTplSel"), tid=sel?parseInt(sel.value)||0:0;
  if(tid){
    const t=almTemplates.find(x=>x.id===tid);
    if(t) return Object.entries(t.codes||{}).map(([code,description])=>({code,description}));
  }
  return almFaultCodes||[];
}
function almRenderCodeRows(list){
  const b=$("almFaultCodes"); if(!b) return;
  b.innerHTML=(list&&list.length?list:[{code:"",description:""}]).map(fc=>
    `<div class="alm-fcrow flex items-center gap-2 mb-1.5">
      <input type="number" class="alm-fcode metric" value="${fc.code}" placeholder="code" style="width:5.5rem;padding:.3rem .45rem">
      <input type="text" class="alm-fdesc metric" value="${String(fc.description||"").replace(/"/g,"&quot;")}" placeholder="fault description" style="flex:1;padding:.3rem .45rem">
      <button type="button" class="btn" style="padding:.2rem .5rem" onclick="this.parentNode.remove()">✕</button>
    </div>`).join("");
}
function almCollectCodes(){
  const out=[];
  ($("almFaultCodes")||{querySelectorAll:()=>[]}).querySelectorAll(".alm-fcrow").forEach(row=>{
    const c=row.querySelector(".alm-fcode").value.trim();
    const ds=row.querySelector(".alm-fdesc").value.trim();
    if(c!==""&&ds!=="") out.push({code:parseInt(c),description:ds});
  });
  return out;
}
async function almSaveTemplate(){
  const name=($("almTplName")||{}).value||"";
  const sel=$("almTplSel"), tid=sel?parseInt(sel.value)||0:0;
  const cur=almTemplates.find(t=>t.id===tid);
  if(!name.trim() && !cur){ toast("Template name likhein.","err"); return; }
  try{
    const r=await send("/api/fault-templates","POST",{
      id:tid||0, name:name.trim()||cur.name, codes:almCollectCodes()});
    const d=await getJSON("/api/fault-codes");
    almTemplates=d.templates||[]; almAssign=d.assign||{};
    if(sel){ sel.innerHTML=`<option value="0">— Custom (global) —</option>`+
      almTemplates.map(t=>`<option value="${t.id}"${t.id===r.id?" selected":""}>${t.name}</option>`).join(""); }
    toast("Fault template saved.");
  }catch(e){ toast(e.message||"Failed","err"); }
}
function almAddWatchRow(){
  const b=$("almFaultWatch"); if(!b) return;
  const tag=almModalTags[0]?almModalTags[0].key:"";
  const opts=almModalTags.map(t=>`<option value="${t.key}">${t.label} (${t.tag})</option>`).join("");
  b.insertAdjacentHTML("beforeend", `<div class="alm-fwrow flex items-center gap-2 mb-1.5">
    <select class="alm-fwtag metric" style="flex:1;padding:.28rem .4rem;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text)">${opts}</select>
    <span class="alm-fwlive metric text-xs" style="color:var(--accent-strong);white-space:nowrap">LIVE —</span>
    <button type="button" class="btn" style="padding:.2rem .5rem" onclick="this.parentNode.remove()">✕</button>
  </div>`);
  // turant live value bhar do (nayi row ke liye)
  const last=b.lastElementChild.querySelector(".alm-fwlive");
  const first=b.lastElementChild.querySelector(".alm-fwtag").value;
  const x=alCfg.find(v=>v.id===almCurId)||{};
  const v=(x.live||{})[first];
  last.textContent="LIVE "+((v==null||v==="")?"—":(Math.round(parseFloat(v)*100)/100||v));
}
function almAddFaultRow(){
  const b=$("almFaultCodes"); if(!b) return;
  b.insertAdjacentHTML("beforeend", `<div class="alm-fcrow flex items-center gap-2 mb-1.5">
    <input type="number" class="alm-fcode metric" placeholder="code" style="width:5.5rem;padding:.3rem .45rem">
    <input type="text" class="alm-fdesc metric" placeholder="fault description" style="flex:1;padding:.3rem .45rem">
    <button type="button" class="btn" style="padding:.2rem .5rem" onclick="this.parentNode.remove()">✕</button>
  </div>`);
}
/* 🔔 patch44 — Alarms page par TEMPLATE MANAGER (create/edit/delete + watch) */
let ftEditingId=0;
/* 🔔 patch45 — data-template (Register Map) jaisa table row. */
function ftCodeRow(code, desc, on){
  return `<tr>
    <td class="pr-2 py-1"><input type="checkbox" class="ftc-on" ${on===false?"":"checked"} style="width:auto"></td>
    <td class="pr-2"><input autocomplete="off" type="text" class="ftc-code metric w-24" value="${code||""}" placeholder="code / bitN"></td>
    <td class="pr-2"><input autocomplete="off" type="text" class="ftc-desc metric" value="${String(desc||"").replace(/"/g,"&quot;")}" placeholder="description"></td>
    <td><button type="button" class="btn btn-danger" style="padding:.1rem .45rem" onclick="this.closest('tr').remove()">✕</button></td>
  </tr>`;
}
function ftRenderList(){
  const box=$("ftList"); if(!box) return;
  box.innerHTML=almTemplates.length?almTemplates.map(t=>{
    const n=Object.keys(t.codes||{}).length;
    const used=Object.values(almAssign||{}).filter(v=>v===t.id).length;
    return `<div class="surface rounded-lg p-3"><div class="flex items-center justify-between">
      <div><div class="font-semibold">${t.name}</div>
        <div class="text-[11px]" style="color:var(--text-dim)">${n} fault codes · ${used} inverter(s)</div></div>
      <div class="flex gap-1">
        <button class="btn" data-ftedit="${t.id}" style="padding:.2rem .5rem">Edit</button>
        <button class="btn" data-ftdup="${t.id}" style="padding:.2rem .5rem" title="Duplicate this template with a new name">Duplicate</button>
        <button class="btn btn-danger" data-ftdel="${t.id}" style="padding:.2rem .5rem">Delete</button>
      </div></div></div>`;
  }).join(""):`<div class="text-sm" style="color:var(--text-dim)">Abhi koi template nahi — "+ Add fault template" dabao.</div>`;
  box.querySelectorAll("button[data-ftedit]").forEach(b=>b.onclick=()=>
    openFaultTplModal(almTemplates.find(t=>t.id===parseInt(b.dataset.ftedit))));
  box.querySelectorAll("button[data-ftdup]").forEach(b=>b.onclick=()=>
    openFaultTplModal(almTemplates.find(t=>t.id===parseInt(b.dataset.ftdup)), true));
  box.querySelectorAll("button[data-ftdel]").forEach(b=>b.onclick=async()=>{
    if(!confirm("Template delete karein?")) return;
    try{ await send("/api/fault-templates/"+b.dataset.ftdel,"DELETE");
      await ftReloadData(); toast("Template deleted."); }
    catch(e){ toast(e.message||"Failed","err"); }
  });
}
async function ftReloadData(){
  const d=await getJSON("/api/fault-codes");
  almTemplates=d.templates||[]; almAssign=d.assign||{};
  almFaultReg=d.fault_reg||almFaultReg;
  almFaultCodes=d.codes||[]; almFaultWatch=d.watch||[];
  ftRenderList();
}
function ftFillRegs(){
  const dev=$("ftDev"), reg=$("ftReg"); if(!dev||!reg) return;
  const x=alCfg.find(v=>v.id===parseInt(dev.value))||{};
  reg.innerHTML=(x.tags||[]).map(t=>`<option value="${t.key}">${t.label} (${t.tag})</option>`).join("");
  ftShowLive();
}
function ftShowLive(){
  const dev=$("ftDev"), reg=$("ftReg"); if(!dev||!reg) return;
  const x=alCfg.find(v=>v.id===parseInt(dev.value))||{};
  const v=(x.live||{})[reg.value];
  const el=$("ftLive");
  if(el) el.textContent="LIVE "+((v==null||v==="")?"—":(isNaN(parseFloat(v))?v:Math.round(parseFloat(v)*100)/100));
}
function ftStateRow(code, desc, on){
  return `<tr>
    <td class="pr-2 py-1"><input type="checkbox" class="fts-on" ${on===false?"":"checked"} style="width:auto"></td>
    <td class="pr-2 py-1"><input autocomplete="off" class="fts-code metric w-24" value="${code||""}" placeholder="state code"></td>
    <td class="pr-2"><input autocomplete="off" class="fts-desc metric" value="${String(desc||"").replace(/"/g,"&quot;")}" placeholder="state name"></td>
    <td><button type="button" class="btn btn-danger" style="padding:.1rem .45rem" onclick="this.closest('tr').remove()">✕</button></td>
  </tr>`;
}
function ftAddStateRow(){
  const b=$("ftStates"); if(b) b.insertAdjacentHTML("beforeend", ftStateRow("",""));
}
function openFaultTplModal(t, duplicate){
  ftEditingId=(t && !duplicate)?t.id:0;
  $("ftName").value=t?(duplicate?(t.name+"_copy"):t.name):"";
  const _dis=t&&t.disabled||{};
  const dc=new Set((_dis.codes||[]).map(String)), ds=new Set((_dis.states||[]).map(String));
  const cs=t?Object.entries(t.codes||{}):[];
  $("ftRows").innerHTML=(cs.length?cs.map(([c,d])=>ftCodeRow(c,d,!dc.has(String(c)))):[ftCodeRow("","",!dc.has(""))]).join("");
  const ss=t?Object.entries(t.states||{}):[];
  const sb=$("ftStates");
  if(sb) sb.innerHTML=(ss.length?ss.map(([c,d])=>ftStateRow(c,d,!ds.has(String(c)))):[ftStateRow("","",!ds.has(""))]).join("");
  $("ftMsg").textContent="";
  const dev=$("ftDev");
  if(dev && !dev.options.length){
    dev.innerHTML=alCfg.map(x=>`<option value="${x.id}">${x.name}</option>`).join("");
    dev.onchange=ftFillRegs; ftFillRegs();
  }
  openModal("faultTplModal");
}
async function ftSaveTemplateModal(){
  const name=$("ftName").value.trim();
  if(!name){ $("ftMsg").textContent="Template name zaroori hai."; return; }
  const codes={}, disabledCodes=[];
  $("ftRows").querySelectorAll("tr").forEach(tr=>{
    const c=tr.querySelector(".ftc-code").value.trim(), d=tr.querySelector(".ftc-desc").value.trim();
    if(c!==""&&d!==""){ codes[c]=d;
      if(!tr.querySelector(".ftc-on").checked) disabledCodes.push(c); }
  });
  if(!Object.keys(codes).length){ $("ftMsg").textContent="Kam se kam ek fault code likhein."; return; }
  try{
    const states={}, disabledStates=[];
    ($("ftStates")||{querySelectorAll:()=>[]}).querySelectorAll("tr").forEach(tr=>{
      const c=tr.querySelector(".fts-code").value.trim(), d=tr.querySelector(".fts-desc").value.trim();
      if(c!==""&&d!==""){ states[c]=d;
        if(tr.querySelector(".fts-on") && !tr.querySelector(".fts-on").checked) disabledStates.push(c); }
    });
    await send("/api/fault-templates","POST",{id:ftEditingId,name, states,
      disabled:{codes:disabledCodes, states:disabledStates},
      codes:Object.entries(codes).map(([code,description])=>({code,description}))});
    await ftReloadData(); closeModal("faultTplModal"); toast("Template saved.");
  }catch(e){ $("ftMsg").textContent=e.message||"Failed"; }
}
function almInitTemplates(){
  ftRenderList();
  const add=$("ftAddTplBtn"); if(add) add.onclick=()=>openFaultTplModal(null);
  const sv=$("ftSaveBtn"); if(sv) sv.onclick=ftSaveTemplateModal;
  const cl=$("ftModalClose"); if(cl) cl.onclick=()=>closeModal("faultTplModal");
  const ac=$("ftAddCodeBtn"); if(ac) ac.onclick=()=>{
    $("ftRows").insertAdjacentHTML("beforeend",ftCodeRow("","")); };
  const as=$("ftAddStateBtn"); if(as) as.onclick=ftAddStateRow;
  const rg=$("ftReg"); if(rg) rg.onchange=ftShowLive;
}
function openAlarmModal(id){
  const x=alCfg.find(v=>v.id===id); if(!x) return;
  almCurId=id;
  $("almModalTitle").textContent=`Alarm settings — ${x.name}`;
  const sub=$("almModalSub");
  if(sub) sub.textContent=`🏭 ${x.plant} · 🏬 ${x.department||"—"} · ${x.model||"device"} template`;
  $("almEnabled").checked=!!x.enabled;
  const ev=x.events||{};
  $("almEvFault").checked=ev.fault!==false;        // 🔔 patch69
  $("almEvDisconnect").checked=ev.disconnect!==false;
  $("almEvDisable").checked=ev.disable!==false;
  // 🔔 patch32 — modal me device ke TEMPLATE (register map) ke SAARE tags
  // (backend _alarm_tags se); fallback = purani fixed lists.
  const tags=(x.tags&&x.tags.length)?x.tags
    :((x.device_type==="weather")?ALM_WX_FIELDS:ALM_INV_FIELDS).map(([k,l])=>({key:k,label:l,tag:k}));
  const live=x.live||{};      // 🔔 patch40 — taaza value (target set karne ke liye)
  // 🔔 patch44 — modal me SIRF assign (template banane ka option Alarms page par)
  const sel=$("almTplSel");
  if(sel){
    const tid=almAssign[id]||0;
    sel.innerHTML=`<option value="0">— Custom (global) —</option>`+
      almTemplates.map(t=>`<option value="${t.id}"${t.id===tid?" selected":""}>${t.name}</option>`).join("");
    const pv=$("almTplPreview");
    const show=()=>{
      const t=almTemplates.find(z=>z.id===parseInt(sel.value)||0);
      const cs=t?Object.entries(t.codes||{}):[];
      if(pv) pv.innerHTML=cs.length?cs.map(([c,d])=>`<div class="text-[11px]">${c} → ${d}</div>`).join("")
        :`<span style="color:var(--text-mut)">Is template me abhi codes nahi — Alarms page par template edit karein.</span>`;
    };
    show(); sel.onchange=show;
  }
  // 🔔 patch46 — fault register select (is inverter ke template ke tags)
  const reg=$("almFaultReg");
  if(reg){
    reg.innerHTML=`<option value="fault_code">fault_code (default)</option>`+
      tags.map(t=>`<option value="${t.key}">${t.label} (${t.tag})</option>`).join("");
    reg.value=almFaultReg[id]||"fault_code";
    const showLive=()=>{
      const v=(x.live||{})[reg.value];
      const el=$("almRegLive");
      if(el) el.textContent="LIVE "+((v==null||v==="")?"—":(isNaN(parseFloat(v))?v:Math.round(parseFloat(v)*100)/100));
    };
    showLive(); reg.onchange=showLive;
  }

  openModal("alarmModal");
}
async function saveAlarmCfg(){
  if(!almCurId) return;
  const tsel=$("almTplSel"), tid=tsel?parseInt(tsel.value)||0:0;
  try{
    await send(`/api/alarm-config/${almCurId}`,"PUT",{
      enabled:$("almEnabled").checked,
      events:{fault:$("almEvFault").checked,disconnect:$("almEvDisconnect").checked,
              disable:$("almEvDisable").checked}});
    const newAssign={...almAssign};
    if(tid) newAssign[almCurId]=tid; else delete newAssign[almCurId];
    const reg=$("almFaultReg");
    const newReg={...almFaultReg};
    if(reg && reg.value && reg.value!=="fault_code") newReg[almCurId]=reg.value;
    else delete newReg[almCurId];
    await send("/api/fault-codes","POST",{assign:newAssign, fault_reg:newReg}); // codes/watch preserve
    almAssign=newAssign; almFaultReg=newReg;
    toast("Alarm settings saved.");
    closeModal("alarmModal");
    loadAlarmCfg();
  }catch(e){ const m=$("almMsg"); if(m) m.textContent=e.message||"Failed to save"; }
}

/* -------- 🔔 popup + bell (30s tick; dono gates ke bagair kuch nahi) -------- */
let _alarmTickBusy=false;
async function alarmTick(){
  if(_alarmTickBusy) return;
  _alarmTickBusy=true;
  try{
    if(!window._alarmAllowed) return;
    const d=await getJSON("/api/alarms?state=live&limit=200");
    const live=d.alarms||[];
    const badge=$("navAlarmBadge");
    if(badge){ badge.textContent=live.length>99?"99+":String(live.length); badge.classList.toggle("hidden",!live.length); }
    // 🔔 patch35e — tabs line ke alarm button: 0 = GREEN, fault = RED + count
    const n=live.length;
    document.querySelectorAll(".dashAlarmBtn").forEach(b=>{
      b.classList.toggle("has",n>0);
      const c=b.querySelector(".dashAlarmCnt"); if(c) c.textContent=n>99?"99+":String(n);
      b.title=n?`${n} live fault(s) — Alarm page kholo`:"Koi fault nahi";
    });
    // 🔔 patch34 — /alarms khula ho to tables har tick par refresh: fault
    // clear hote hi (poll ke andar) live list se foran gaib.
    // eventsOnly: sirf live/history refresh, heavy config/settings reload nahi.
    const _v=document.querySelector(".view.active");
    if(_v && _v.id==="view-alarms") loadAlarms({eventsOnly:true});

  }catch(e){
    // 🛠️ patch31b — admin ne beech me global switch OFF kar diya (403): tick
    // gracefully band, badge/nav chhupao — user ko kuch nahi dikhega.
    if(String(e.message||e).includes("403")){
      window._alarmAllowed=false;
      const nb=$("navAlarmBadge"); if(nb) nb.classList.add("hidden");
      const na=$("navAlarms"); if(na) na.classList.add("perm-gated");
    }
  }finally{ _alarmTickBusy=false; }
}

/* ---------------- Modbus trace viewer (admin) ---------------- */
let mtTimer=null, mtLast=[];
function mtRespText(r){
  if(r.error) return r.error;
  if(r.fn==="decoded"){
    const d=r.decoded||{};
    const parts=Object.keys(d).map(k=>`${k}=${d[k]}`);
    return parts.length?("→ "+parts.join(" · ")):"→ (no values decoded)";
  }
  if(r.note && r.note.indexOf("connect")>=0) return r.note;
  return `[${(r.regs||[]).join(", ")}]${r.hex?"  ·  "+r.hex:""}`;
}
async function mtLoad(){
  try{
    const dev=$("mtDevice")?$("mtDevice").value:"";
    const mp=$("mtPlant")?$("mtPlant").value:"";
    const md=$("mtDept")?$("mtDept").value:"";
    const errOnly=$("mtErrOnly")&&$("mtErrOnly").checked?"&errors=1":"";
    const d=await getJSON(`/api/modbus/trace?limit=500${dev?`&device=${encodeURIComponent(dev)}`:""}${errOnly}`);
    if($("mtOn")) $("mtOn").checked=!!d.enabled;

    // 🏭 patch26: Plant/Department filters — sirf CLIENT-SIDE (trace rows me
    // device NAME hota hai, plant/department nahi). Server ko sirf specific
    // device ka naam bhejte hain (pehle jaisa) — baaki name-set se filter.
    const nameSet=(mp||md) ? new Set(allInverters.filter(i=>
        (!mp||((i.plant||"HUB Plant")+"").trim()===mp) &&
        (!md||((i.department||"")+"").trim()===md)).map(i=>i.name)) : null;

    // ---- per-device health summary ----
    let st=d.stats||[];
    if(nameSet) st=st.filter(s=>nameSet.has(s.device));
    $("mtStatsWrap").style.display = st.length?"":"none";
    $("mtStats").innerHTML = st.map(s=>{
      const col = s.ok_pct>=95?"var(--ok)":(s.ok_pct>=50?"var(--warn)":"var(--danger)");
      return `<tr class="mt-stat" data-dev="${s.device}" style="border-top:1px solid var(--border);cursor:pointer">
        <td class="py-1">${s.device}</td><td>${s.target||""}</td><td>${s.total}</td>
        <td style="color:var(--ok)">${s.ok}</td>
        <td style="color:${s.fail?"var(--danger)":"inherit"}">${s.fail}</td>
        <td style="color:${col};font-weight:700">${s.ok_pct}%</td>
        <td>${s.ms_avg}</td><td style="color:${s.ms_max>2000?"var(--danger)":"inherit"}">${s.ms_max}</td>
        <td style="max-width:22rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--danger)">${s.last_error||""}</td>
      </tr>`;
    }).join("");
    $("mtStats").querySelectorAll(".mt-stat").forEach(tr=>tr.addEventListener("click",()=>{
      if($("mtDevice")){ $("mtDevice").value=tr.dataset.dev; mtLoad(); }
    }));

    // ---- traffic rows ----
    const q=($("mtSearch")?$("mtSearch").value:"").toLowerCase().trim();
    let rows=(d.rows||[]).slice().reverse();
    if(nameSet) rows=rows.filter(r=>nameSet.has(r.device));
    if(q) rows=rows.filter(r=>JSON.stringify(r).toLowerCase().includes(q));
    mtLast=rows;
    $("mtRows").innerHTML = rows.map(r=>{
      const ok=!r.error, resp=mtRespText(r);
      const fnCol = r.fn==="decoded" ? "var(--accent)" : "inherit";
      return `<tr style="border-top:1px solid var(--border)">
        <td class="py-1 whitespace-nowrap">${new Date(r.t).toLocaleTimeString()}</td>
        <td>${r.device??""}</td><td>${r.target??""}</td><td>${r.slave??""}</td>
        <td style="color:${fnCol}">${r.fn}</td>
        <td>${r.addr||""}</td><td>${r.count||""}</td>
        <td style="color:${r.ms>2000?"var(--danger)":"inherit"}">${r.ms}</td>
        <td style="color:${ok?(r.fn==="decoded"?"var(--accent)":"var(--ok)"):"var(--danger)"};max-width:40rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${String(resp).replace(/"/g,"&quot;")}">${resp}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="9" class="py-2" style="color:var(--text-dim)">${
      !d.enabled ? "Trace is off — tick “Enable trace”."
      : (nameSet||q) ? "No records match these filters."
      : "Waiting for traffic…"}</td></tr>`;
    $("mtMsg").textContent = d.enabled ? `${rows.length} record(s)` : "off";
  }catch(e){ $("mtMsg").textContent=e.message||"failed"; }
}
function mtExportCsv(){
  if(!mtLast.length){ toast("Nothing to export — enable the trace first.","warn"); return; }
  const head=["time","device","target","slave","function","address","qty","ms","response_or_error"];
  const esc=v=>`"${String(v??"").replace(/"/g,'""')}"`;
  const csv=[head.join(",")].concat(mtLast.map(r=>[r.t,r.device,r.target,r.slave,r.fn,r.addr,r.count,r.ms,mtRespText(r)].map(esc).join(","))).join("\n");
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));
  a.download=`modbus_trace_${new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")}.csv`;
  a.click(); URL.revokeObjectURL(a.href);
}
async function mtToggle(){
  try{ await send("/api/modbus/trace","POST",{enabled:$("mtOn").checked}); mtLoad(); }
  catch(e){ toast(e.message||"Failed","err"); }
}
async function mtClear(){
  try{ await send("/api/modbus/trace","POST",{clear:true}); mtLoad(); }
  catch(e){ toast(e.message||"Failed","err"); }
}
// 🏭 patch26: trace ke Plant -> Department -> Device cascading dropdowns
// (Setup filters wale stfFill/stfSel hi reuse karte hain). Selections
// preserve hote hain; stale value par wapas "All".
function mtFill(){
  const kp=stfSel("mtPlant");
  stfFill($("mtPlant"), [...new Set(allInverters.map(i=>((i.plant||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x})), "All plants", kp);
  const p=stfSel("mtPlant");
  const kd=stfSel("mtDept");
  stfFill($("mtDept"), [...new Set(allInverters.filter(i=>!p||((i.plant||"HUB Plant")+"").trim()===p)
      .map(i=>((i.department||"")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x})), "All departments", kd);
  const dp=stfSel("mtDept");
  stfFill($("mtDevice"), allInverters.filter(i=>
      (!p||((i.plant||"HUB Plant")+"").trim()===p) && (!dp||((i.department||"")+"").trim()===dp))
    .map(i=>({v:i.name,t:i.name+(i.device_type==="weather"?" ⛅":"")})), "All devices", stfSel("mtDevice"));
}
function mtInit(){
  if(!(currentUser && currentUser.role==="admin")) return;
  if(allInverters.length) mtFill();
  mtLoad();
  if(mtTimer) clearInterval(mtTimer);
  mtTimer=setInterval(()=>{ if(activeView==="setup" && $("mtAuto") && $("mtAuto").checked) mtLoad(); }, 2000);
}

// Dropdown me agar mehfooz-shuda value maujood na ho (misal purani 45s setting)
// to select khali dikh jata — us soorat me us value ka option khud bana dete hain.
function setFieldValue(el, val){
  if(el.tagName === "SELECT"){
    const v = String(val);
    if(!Array.from(el.options).some(o => o.value === v)){
      const o = document.createElement("option");
      o.value = v; o.textContent = `${v} sec`;
      el.insertBefore(o, el.firstChild);
    }
    el.value = v;
  } else {
    el.value = val;
  }
}
async function loadSettings(){
  try{
    const s=await getJSON("/api/settings");
    const w=$("pymodbusWarn"); if(w) w.classList.toggle("hidden", s.pymodbus_available || s.simulation_mode);
    for(const [id,key] of Object.entries(MB_FIELDS)){
      if($(id)) setFieldValue($(id), (s[key] ?? MB_DEFAULTS[key]));
    }
    updateModeBadge(s);
    // Setup page ka header asal setting dikhaye (pehle "5 sec" / "2s" hardcoded
    // tha, jo asal value se match nahi karta tha).
    const pt=$("setupPollTxt");
    if(pt){ const v=parseInt(s.poll_interval)||5;
      pt.textContent = v>=60 ? `${v/60} min` : `${v} sec`; }
  }catch(e){ console.error(e); }
}
async function saveModbusTuning(){
  const body={};
  for(const [id,key] of Object.entries(MB_FIELDS)){
    if($(id) && $(id).value!=="") body[key]=parseFloat($(id).value);
  }
  try{
    const s=await send("/api/settings","POST",body);
    for(const [id,key] of Object.entries(MB_FIELDS)) if($(id) && s[key]!=null) setFieldValue($(id), s[key]);
    $("mbMsg").textContent="Saved — applies from the next sweep.";
    toast("Modbus settings saved.");
    initChartInterval();        // poll interval badla -> Live Summary usi rhythm par
  }catch(e){ toast(e.message||"Save failed","err"); }
}
async function resetModbusTuning(){
  if(!confirm("Reset all Modbus settings to defaults?")) return;
  for(const [id,key] of Object.entries(MB_FIELDS)) if($(id)) setFieldValue($(id), MB_DEFAULTS[key]);
  await saveModbusTuning();
}
function updateModeBadge(s){ const b=$("modeBadge"); if(b) b.textContent = "Mode: "+(s.simulation_mode?"SIMULATION":"REAL"); }
async function loadSetupTable(){
  const d=await getJSON("/api/inverters");
  const list=d.inverters||[];
  /* 🏭 patch19 — quantities ALAG ALAG: inverter count me weather station NAHI.
     Plants = sab devices ke plant (header dropdown jaisa); Departments =
     sirf inverter ke (dashboard/theme wali count); type-wise inverter/weather. */
  const invs=list.filter(i=>(i.device_type||"inverter")==="inverter");
  const wxs=list.filter(i=>i.device_type==="weather");
  const plants=[...new Set(list.map(i=>((i.plant||"HUB Plant")+"").trim()).filter(Boolean))];
  const depts=[...new Set(invs.map(i=>((i.department||"")+"").trim()).filter(Boolean))];
  const _set=(id,v)=>{ const e=$(id); if(e) e.textContent=String(v); };
  _set("stPlants",plants.length); _set("stDepts",depts.length);
  _set("stInvs",invs.length); _set("stWx",wxs.length);
  allInverters=d.inverters||allInverters; mtInit();
  setupAll=d.inverters||[];              // 🏭 patch25 — filters ki copy (global allInverters rehta hai)
  stfFillAll();                          // dropdowns bharo (purani selection rakhte hue)
  stfRender();                           // sirf filtered rows render
}
/* =================== 🏭 patch25: Setup page filters ===================
   Plant / Department / Inverter CASCADING dropdowns (Data Editor jaise) —
   sab CLIENT-SIDE: table rows sirf filtered list se bante hain, counts strip
   (🏭 Plants/Departments/…) global inventory hi rehta hai. Inverter dropdown
   me weather stations bhi hain (ye page unhe bhi manage karta hai) — ⛅. */
let setupAll=[], stfWired=false;
function stfSel(id){ const e=$(id); return e?e.value:""; }
function stfFill(el, items, allLabel, keep){
  if(!el) return;
  el.innerHTML=`<option value="">${allLabel}</option>`+
    items.map(x=>`<option value="${x.v}">${x.t}</option>`).join("");
  el.value=(keep&&items.some(x=>x.v===keep))?keep:"";
}
function stfPlantItems(){
  return [...new Set(setupAll.map(i=>((i.plant||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function stfDeptItems(){
  const p=stfSel("stfPlant");
  return [...new Set(setupAll.filter(i=>!p||((i.plant||"HUB Plant")+"").trim()===p)
                     .map(i=>((i.department||"")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function stfInvItems(){
  const p=stfSel("stfPlant"), dp=stfSel("stfDept");
  return setupAll.filter(i=>(!p||((i.plant||"HUB Plant")+"").trim()===p)
                            && (!dp||((i.department||"")+"").trim()===dp))
    .map(i=>({v:String(i.id),t:i.name+(i.device_type==="weather"?" ⛅":"")}));
}
function stfFiltered(){
  const p=stfSel("stfPlant"), dp=stfSel("stfDept"), iv=stfSel("stfInv");
  return setupAll.filter(i=>(!p||((i.plant||"HUB Plant")+"").trim()===p)
                            && (!dp||((i.department||"")+"").trim()===dp)
                            && (!iv||String(i.id)===iv));
}
function stfFillAll(){
  const kp=stfSel("stfPlant"), kd=stfSel("stfDept"), ki=stfSel("stfInv");
  stfFill($("stfPlant"), stfPlantItems(), "All plants", kp);
  stfFill($("stfDept"),   stfDeptItems(),  "All departments", kd);
  stfFill($("stfInv"),    stfInvItems(),   "All devices", ki);
  if(!stfWired){                        // listeners sirf EK baar
    stfWired=true;
    const wire=(id,fn)=>{ const e=$(id); if(e) e.addEventListener("change",fn); };
    wire("stfPlant",()=>{ stfFill($("stfDept"),stfDeptItems(),"All departments");
                          stfFill($("stfInv"),stfInvItems(),"All devices"); stfRender(); });
    wire("stfDept", ()=>{ stfFill($("stfInv"),stfInvItems(),"All devices"); stfRender(); });
    wire("stfInv",  ()=>stfRender());
    // Clear BUTTON hai — "change" nahi, "click" chahiye
    const _clr=$("stfClear");
    if(_clr) _clr.addEventListener("click",()=>{
      ["stfPlant","stfDept","stfInv"].forEach(id=>{const e=$(id); if(e) e.value="";});
      stfFillAll(); stfRender();
    });
  }
}
function stfRender(){
  const rows=stfFiltered();
  const _e=$("stfEmpty"); if(_e) _e.classList.toggle("hidden", rows.length>0);
  const _c=$("stfCount"); if(_c) _c.textContent=rows.length+" / "+setupAll.length+" devices";
  $("setupRows").innerHTML=rows.map(i=>{
    const c=STATUS_COLOR[i.status]||STATUS_COLOR.Unknown;
    const conn = i.protocol==="rtu" ? `${i.serial_port||"—"}@${i.baudrate}` : `${i.ip_address}:${i.port}`;
    const proto = i.protocol==="rtutcp"?"RTU/TCP":(i.protocol==="rtu"?"RTU":"TCP");
    const dev = (i.device_type==="weather")?'<span style="color:var(--accent-2)">⛅ weather</span>':'inverter';
    // kWh meter mashkook? (system ne detect kiya) -> warning + admin ke liye button
    const sn = i.serial_number ? `<span style="color:var(--text-dim)"> · SN ${i.serial_number}</span>` : "";
    const meterWarn = i.kwh_anomaly
      ? `<div class="text-[10px] mt-1" style="color:var(--warn)">⚠ ${
          i.kwh_init_reason==="serial_changed"
            ? "Serial changed — inverter replaced. kWh logging paused until initialised."
            : `kWh meter reads ${fmt(i.kwh_anomaly_raw,1)} (was ${fmt(i.kwh_last_good,1)}) — not being logged`}</div>`
      : "";
    const initBtn = i.kwh_anomaly && canAdjust()
      ? `<button class="btn" style="padding:.2rem .5rem;border-color:var(--warn);color:var(--warn)" data-act="kwhinit" data-id="${i.id}">Initialise meter</button>`
      : "";
    return `<tr style="border-top:1px solid var(--border)">
      <td class="py-2 pr-3 font-semibold">${i.name}<div class="text-[10px]" style="color:var(--text-dim)">${dev} · ${proto}${sn}</div>${meterWarn}</td><td class="pr-3">${i.department}</td>
      <td class="pr-3">${i.plant||"—"}</td>
      <td class="pr-3">${conn}</td><td class="pr-3">${i.slave_id}</td>
      <td class="pr-3">${i.model||"—"}</td><td class="pr-3">${fmt(i.capacity_kw,0)}kW</td>
      <td class="pr-3">${fmt(i.nominal_power_kw,0)}kW</td>
      <td class="pr-3"><span style="color:${c}">●</span> ${i.status}</td>
      <td class="pr-3">${i.enabled?"✓":"—"}</td>
      <td class="pr-3"><input type="checkbox" class="hold-chk" data-id="${i.id}" ${i.hold_last?"checked":""} title="If polling fails, keep showing this inverter's last value for the hold window"></td>
      <td class="pr-3"><input type="checkbox" class="holdlog-chk" data-id="${i.id}" ${i.hold_log?"checked":""} ${i.hold_last?"":"disabled"} title="Also record the held value, so charts/reports have no gap. Such rows are marked as held."></td>
      <td class="pr-3"><input type="checkbox" class="shared-chk" data-id="${i.id}" ${i.release_after_read?"checked":""} title="This device only allows one Modbus master at a time — release our connection right after each read so another master can get through."></td>
      <td class="pr-3"><input type="number" min="0" max="3600" step="1" class="mingap-inp w-16 metric" data-id="${i.id}" value="${i.min_interval_s||''}" placeholder="—" title="Minimum seconds between our polls of THIS device. Blank = use the global Min interval setting."></td>
      <td class="whitespace-nowrap">
        ${initBtn}
        <button class="btn" style="padding:.2rem .5rem" data-act="test" data-id="${i.id}">Test</button>
        <button class="btn" style="padding:.2rem .5rem" data-act="edit" data-id="${i.id}">Edit</button>
        <button class="btn btn-danger" style="padding:.2rem .5rem" data-act="del" data-id="${i.id}">Del</button>
      </td></tr>`;
  }).join("");
  $("setupRows").querySelectorAll("button[data-act]").forEach(b=>b.addEventListener("click",()=>setupAction(b.dataset.act,b.dataset.id)));
  $("setupRows").querySelectorAll(".hold-chk").forEach(c=>c.addEventListener("change",async()=>{
    try{ await send(`/api/inverter/${c.dataset.id}`,"PUT",{hold_last:c.checked});
         const lg=$("setupRows").querySelector(`.holdlog-chk[data-id="${c.dataset.id}"]`);
         if(lg){ lg.disabled=!c.checked; if(!c.checked && lg.checked){ lg.checked=false;
                 await send(`/api/inverter/${c.dataset.id}`,"PUT",{hold_log:false}); } }
         toast(c.checked?"Hold last value: ON":"Hold last value: OFF"); }
    catch(e){ c.checked=!c.checked; toast(e.message||"Failed","err"); }
  }));
  $("setupRows").querySelectorAll(".holdlog-chk").forEach(c=>c.addEventListener("change",async()=>{
    try{ await send(`/api/inverter/${c.dataset.id}`,"PUT",{hold_log:c.checked});
         toast(c.checked?"Held values will also be logged":"Held values will not be logged"); }
    catch(e){ c.checked=!c.checked; toast(e.message||"Failed","err"); }
  }));
  // Shared line: doosra master bhi is device ko poll karta hai (single-connection-
  // slot). Tick karte hi hum har poll ke baad connection release karna shuru
  // kar dete hain; agar "Min gap" khali chhoRa to sirf global interval follow
  // hoga -- is liye tick karte waqt yaad dilate hain ke gap bhi bhar lein.
  $("setupRows").querySelectorAll(".shared-chk").forEach(c=>c.addEventListener("change",async()=>{
    try{ await send(`/api/inverter/${c.dataset.id}`,"PUT",{release_after_read:c.checked});
         toast(c.checked?"Shared line: ON — set a Min gap too, e.g. 20s":"Shared line: OFF"); }
    catch(e){ c.checked=!c.checked; toast(e.message||"Failed","err"); }
  }));
  $("setupRows").querySelectorAll(".mingap-inp").forEach(inp=>inp.addEventListener("change",async()=>{
    const v = inp.value.trim()===""? 0 : Math.max(0, parseInt(inp.value)||0);
    try{ await send(`/api/inverter/${inp.dataset.id}`,"PUT",{min_interval_s:v});
         toast(v? `Min gap set to ${v}s`:"Min gap cleared — using global interval"); }
    catch(e){ toast(e.message||"Failed","err"); }
  }));
}
async function setupAction(act,id){
  const inv=allInverters.find(x=>String(x.id)===String(id)) || (await getJSON("/api/inverters", true)).inverters.find(x=>String(x.id)===String(id));
  if(act==="del"){
    if(!confirm(`Delete ${inv?inv.name:'this inverter'}?`)) return;
    try{ await send(`/api/inverter/${id}`,"DELETE"); toast("Deleted."); loadSetupTable(); loadDepartments(); }catch(e){ toast(e.message,"err"); }
  }else if(act==="edit"){ openInvModal(inv);
  }else if(act==="test"){
    toast("Testing "+(inv?inv.name:id)+" …");
    try{ const r=await send(`/api/inverter/${id}/test`,"POST"); toast((r.ok?"✅ ":"❌ ")+r.message, r.ok?"ok":"err"); }
    catch(e){ toast(e.message,"err"); }
  }else if(act==="kwhinit"){
    const from=inv&&inv.kwh_last_good, reading=inv&&inv.kwh_anomaly_raw;
    const msg=`Initialise the kWh meter for ${inv?inv.name:"this inverter"}?\n\n`+
      `This inverter's meter now reads ${fmt(reading,1)} kWh.\n`+
      `The previous inverter ended at ${fmt(from,1)} kWh.\n\n`+
      `Only do this if the inverter was actually REPLACED (new or second-hand).\n`+
      `The counter will continue from ${fmt(from,1)} kWh — whatever the new meter `+
      `already shows is taken care of, so past data and future kWh both stay correct.`;
    if(!confirm(msg)) return;
    try{
      const r=await send(`/api/inverters/${id}/kwh-init`,"POST",{});
      toast(`✅ Meter initialised — continues from ${fmt(r.continues_from,1)} kWh`);
      loadSetupTable();
    }catch(e){ toast(e.message,"err"); }
  }
}

/* ---------------- add/edit device ---------------- */
function applyProtoVisibility(){
  const proto=$("f_protocol").value, dev=$("f_devtype").value;
  const tcp = proto!=="rtu";
  ["wrap_ip","wrap_port"].forEach(id=>$(id).classList.toggle("hidden",!tcp));
  ["wrap_serial","wrap_baud","wrap_parity","wrap_stop"].forEach(id=>$(id).classList.toggle("hidden",tcp));
  // weather devices have no inverter power / nominal power
  ["wrap_cap","wrap_nom"].forEach(id=>$(id).classList.toggle("hidden",dev==="weather"));
}
async function openInvModal(inv){
  editingId = inv?inv.id:null;
  $("invModalTitle").textContent = inv?("Edit "+inv.name):"Add Device";
  $("f_name").value=inv?inv.name:""; $("f_department").value=inv?inv.department:"";
  // Plant: device ka apna plant; naye device par user ke scope ka pehla plant
  // (ya maujooda devices ka koi plant) — taake multi-plant me galti na ho.
  // 🔒 Plant LOCK ke options/frozen value syncScopedPlantField() set karta hai.
  const _plants=[...new Set((allInverters||[]).map(x=>(x.plant||"HUB Plant").trim()).filter(Boolean))];
  const _myPlants=[...new Set((((currentUser||{}).scope||{}).plants||[])
    .map(p=>(p||"").trim()).filter(Boolean))];
  $("f_plant").value = inv ? (inv.plant||"HUB Plant")
    : ((_myPlants[0]) || _plants[0] || "HUB Plant");
  $("deptList").innerHTML=[...new Set((allInverters||[]).map(x=>x.department).filter(Boolean))]
    .map(x=>`<option value="${x}">`).join("");
  syncScopedPlantField();
  $("f_devtype").value=inv?(inv.device_type||"inverter"):"inverter";
  $("f_protocol").value=inv?(inv.protocol||"tcp"):"tcp";
  $("f_ip").value=inv?inv.ip_address:""; $("f_port").value=inv?inv.port:502;
  $("f_serial").value=inv?(inv.serial_port||""):""; $("f_baud").value=inv?(inv.baudrate||9600):9600;
  $("f_parity").value=inv?(inv.parity||"N"):"N"; $("f_stop").value=inv?(inv.stopbits||1):1;
  $("f_bytesize").value=inv?(inv.bytesize||8):8;
  $("f_slave").value=inv?inv.slave_id:1; $("f_cap").value=inv?inv.capacity_kw:50;
  $("f_nom").value=inv?(inv.nominal_power_kw||0):0;
  $("f_serialno").value=inv?(inv.serial_number||""):"";
  $("f_enabled").checked=inv?inv.enabled:true; $("invTestMsg").textContent="";
  const sel=$("f_model");
  // Always fetch FRESH models so a newly duplicated/renamed register map is
  // never missing from the dropdown (stale modelsCache caused "Unknown model").
  try{ const d=await getJSON("/api/models"); modelsCache=d.models||[]; }catch(e){}
  sel.innerHTML=`<option value="">— none —</option>`+modelsCache.map(m=>`<option value="${m.name}">${m.name} (${m.source})</option>`).join("");
  if(inv) sel.value=inv.model||"";
  applyProtoVisibility();
  openModal("invModal");
}
/* 🔒 Plant LOCK (scoped setup-user): Plant field uske scope se lock hota hai.
   - assigned plants hain -> sirf wahi options; EDIT me hamesha device ka
     apna plant (disabled + 🔒)
   - plant assigned nahi (dept/inverter scope) -> options = un plants ke
     jahan ye DEPARTMENT hai (Department badalne par list bhi badalti hai)
   - ADD: jab tak ek hi option na ho, field locked (Department/WO khud
     add/edit karta hai — Plant nahi). Backend pehle se 403 deta hai. */
function syncScopedPlantField(){
  const fp=$("f_plant"), lock=$("f_plantLock");
  if(!fp) return false;
  const me=currentUser||{};
  const sc=(me.role!=="admin"&&me.scope&&me.scope.mode==="scoped")?me.scope:null;
  const vis=[...new Set((allInverters||[]).map(x=>(x.plant||"HUB Plant").trim()).filter(Boolean))];
  if(!sc){                                    // admin / all-data: pehle jaisa
    $("plantList").innerHTML=vis.map(p=>`<option value="${p}">`).join("");
    fp.disabled=false; if(lock) lock.classList.add("hidden");
    return false;
  }
  const assigned=[...new Set((sc.plants||[]).map(p=>(p||"").trim()).filter(Boolean))];
  let opts=assigned;
  if(!opts.length){                            // dept/inverter scope
    const dept=(($("f_department")&&$("f_department").value)||"").trim();
    const byDept=[...new Set((allInverters||[])
      .filter(x=>(x.department||"")===dept).map(x=>(x.plant||"HUB Plant").trim()))];
    opts=byDept.length?byDept:vis;
  }
  $("plantList").innerHTML=opts.map(p=>`<option value="${p}">`).join("");
  const isEdit=!!editingId;
  const lockIt = isEdit || opts.length<=1;
  fp.disabled=lockIt;
  if(lock) lock.classList.toggle("hidden", !lockIt);
  if(!isEdit && opts.indexOf((fp.value||"").trim())<0 && opts.length) fp.value=opts[0];
  return lockIt;
}
// Department badalte hi Plant options dobara sync (scoped user ke liye).
document.addEventListener("DOMContentLoaded",()=>{
  const dp=$("f_department");
  if(dp) dp.addEventListener("change",()=>syncScopedPlantField());
});

function invFormData(){
  return { name:$("f_name").value.trim(), plant:$("f_plant").value.trim()||"HUB Plant",
    department:$("f_department").value.trim()||"Unassigned",
    device_type:$("f_devtype").value, protocol:$("f_protocol").value,
    ip_address:$("f_ip").value.trim(), port:parseInt($("f_port").value||"502"),
    serial_port:$("f_serial").value.trim(), baudrate:parseInt($("f_baud").value||"9600"),
    parity:$("f_parity").value, stopbits:parseInt($("f_stop").value||"1"), bytesize:parseInt($("f_bytesize").value||"8"),
    slave_id:parseInt($("f_slave").value||"1"), capacity_kw:parseFloat($("f_cap").value||"50"),
    nominal_power_kw:parseFloat($("f_nom").value||"0"),
    serial_number:($("f_serialno").value||"").trim(),
    model:$("f_model").value, enabled:$("f_enabled").checked };
}
async function saveInverter(){
  const data=invFormData();
  if(!data.name){ toast("Name is required","warn"); return; }
  if(data.protocol==="rtu" ? !data.serial_port : !data.ip_address){ toast(data.protocol==="rtu"?"Enter a serial port":"Enter an IP address","warn"); return; }
  try{
    if(editingId) await send(`/api/inverter/${editingId}`,"PUT",data);
    else await send("/api/inverter","POST",data);
    toast("Saved."); closeModal("invModal"); loadSetupTable(); loadDepartments();
  }catch(e){ toast(e.message,"err"); }
}
async function testInvForm(){
  const data=invFormData();
  if(data.protocol==="rtu" ? !data.serial_port : !data.ip_address){ $("invTestMsg").textContent="Enter connection params."; return; }
  $("invTestMsg").textContent="Testing…"; $("invTestMsg").style.color="var(--text-dim)";
  try{
    const r=await send("/api/test-connection","POST",data);
    $("invTestMsg").textContent=(r.ok?"✅ ":"❌ ")+r.message;
    $("invTestMsg").style.color=r.ok?"var(--ok)":"var(--warn)";
  }catch(e){ $("invTestMsg").textContent="❌ "+e.message; $("invTestMsg").style.color="var(--warn)"; }
}

/* ---------------- register maps ---------------- */
async function loadModels(){
  const d=await getJSON("/api/models"); modelsCache=d.models;
  $("modelList").innerHTML=modelsCache.map(m=>{
    const fieldCount=Object.keys(m.fields||{}).length;
    const del = m.source==="custom" ? `<button class="btn btn-danger" style="padding:.2rem .5rem" data-model="${m.name}">Delete</button>` : "";
    const edit = `<button class="btn" style="padding:.2rem .5rem" data-edit="${m.name}">${m.source==='custom'?'Edit':'View'}</button>`;
    const dup = `<button class="btn" style="padding:.2rem .5rem" data-dup="${m.name}" title="Duplicate this map with all tags under a new name">Duplicate</button>`;
    return `<div class="surface rounded-lg p-3"><div class="flex items-center justify-between">
      <div><div class="font-semibold">${m.name}</div><div class="text-[11px]" style="color:var(--text-dim)">${m.source} · ${fieldCount} registers</div></div>
      <div class="flex gap-1">${edit}${dup}${del}</div></div></div>`;
  }).join("");
  $("modelList").querySelectorAll("button[data-model]").forEach(b=>b.addEventListener("click",async()=>{
    if(!confirm(`Delete model ${b.dataset.model}?`)) return;
    try{ await send(`/api/model/${encodeURIComponent(b.dataset.model)}`,"DELETE"); toast("Model deleted."); loadModels(); }catch(e){ toast(e.message,"err"); }
  }));
  $("modelList").querySelectorAll("button[data-edit]").forEach(b=>b.addEventListener("click",()=>openModelModal(b.dataset.edit)));
  $("modelList").querySelectorAll("button[data-dup]").forEach(b=>b.addEventListener("click",()=>openModelModal(b.dataset.dup, true)));
}
const M_DTYPES=[["uint16","word (u16)"],["int16","word signed (i16)"],["uint32","double word (u32)"],
  ["int32","double word signed (i32)"],["float32","float (32)"],["uint64","quad word (u64)"],
  ["int64","quad word signed (i64)"],["float64","double float (64)"],["boolean","boolean"]];
function mDtFallback(v){
  if(v.data_type) return v.data_type;
  if(v.words===4) return v.signed?"int64":"uint64";
  if(v.words===2) return v.signed?"int32":"uint32";
  return v.signed?"int16":"uint16";
}
/* HAR row (built-in tag ho ya custom): naam editable + row delete (✕).
   Built-in tags sirf "defaults" hain - unka naam badla ja sakta hai aur row
   delete bhi ho sakti hai. */
function modelRow(fld, v, on, readonly, custom){
  v=v||{};
  const dt=mDtFallback(v), wo=v.word_order||"big";
  const dtOpts=M_DTYPES.map(([val,lab])=>`<option value="${val}" ${dt===val?'selected':''}>${lab}</option>`).join("");
  const nameCell = `<input autocomplete="off" class="mf-name w-44" value="${fld||""}" placeholder="my_tag" ${readonly?'disabled':''}>`;
  const delCell = readonly ? ""
    : `<button class="btn btn-danger mf-del" style="padding:.1rem .45rem" title="Remove this tag">✕</button>`;
  return `<tr data-field="${fld||''}" data-custom="1">
      <td class="pr-2 py-1"><input type="checkbox" class="mf-on" ${on?'checked':''} ${readonly?'disabled':''} style="width:auto"></td>
      <td class="pr-2 py-1">${nameCell}</td>
      <td class="pr-2"><input autocomplete="off" class="w-20 metric mf-reg" type="number" value="${v.register??''}" ${readonly?'disabled':''}></td>
      <td class="pr-2"><select class="mf-dtype" ${readonly?'disabled':''}>${dtOpts}</select></td>
      <td class="pr-2"><select class="mf-worder" ${readonly?'disabled':''}><option value="big" ${wo==='big'?'selected':''}>hi word first</option><option value="little" ${wo==='little'?'selected':''}>lo word first</option></select></td>
      <td class="pr-2"><select class="mf-type" ${readonly?'disabled':''}><option value="input" ${v.type==='input'?'selected':''}>input</option><option value="holding" ${v.type==='holding'?'selected':''}>holding</option></select></td>
      <td class="pr-2"><input autocomplete="off" class="w-16 metric mf-scale" type="number" step="any" value="${v.scale??1}" ${readonly?'disabled':''}></td>
      <td class="pr-2"><input autocomplete="off" class="w-16 metric mf-offset" type="number" step="any" value="${v.offset??0}" ${readonly?'disabled':''}></td>
      <td>${delCell}</td></tr>`;
}
function wireModelRow(tr){
  const del=tr.querySelector(".mf-del");
  if(del) del.addEventListener("click",()=>{
    // Ticked tag = is waqt istemal ho raha hai. Galti se hat jane par uska data
    // aana band ho jata hai, is liye pehle poochh lo. Un-ticked tag chup-chap hat jata hai.
    const on = tr.querySelector(".mf-on").checked;
    const nm = (tr.querySelector(".mf-name").value||"this tag").trim();
    if(on && !confirm(`"${nm}" is ticked (in use). Remove it from this model?`)) return;
    tr.remove();
  });
}
function openModelModal(name, duplicate){
  const existing = name ? modelsCache.find(m=>m.name===name) : null;
  const readonly = existing && existing.source==="built-in" && !duplicate;
  editingModel = (existing && existing.source==="custom" && !duplicate) ? existing.name : null;
  $("m_name").value = existing?(duplicate?(existing.name+"_copy"):existing.name):""; $("m_name").readOnly = !!readonly;
  $("modelMsg").textContent = readonly?"Built-in model — read only (you can save a copy under a new name).":(duplicate?"Duplicate mode — saare tags copy ho gaye hain. Naam badal kar Save karein.":"");
  const f = existing?existing.fields:{};
  // NAYA model: poori standard list dikhao (taake bharna asaan ho).
  // MOJOOD model: sirf usi ke apne tags dikhao — warna delete kiya hua standard
  // tag har dafa template se wapas aa jata tha (kyunke save sirf ticked rows
  // hoti hain). Standard list wapas chahiye to "Restore default tags" button hai.
  const saved = Object.keys(f);
  const offTags = new Set(existing && Array.isArray(existing.disabled) ? existing.disabled : []);
  const rows = existing
    ? saved.map(fld=>modelRow(fld, f[fld], !offTags.has(fld), readonly, true))
    : MAP_FIELDS.map(fld=>modelRow(fld, f[fld], !!f[fld], readonly, true));
  $("m_fields").innerHTML = rows.join("");
  $("m_fields").querySelectorAll("tr").forEach(wireModelRow);
  $("modelSaveBtn").style.display = readonly ? "none" : "";
  $("modelAddTagBtn").style.display = readonly ? "none" : "";
  $("modelResetTagsBtn").style.display = readonly ? "none" : "";
  openModal("modelModal");
}
/* galti se built-in rows delete ho jayen to wapas le aao (bhari hui values rehti hain) */
function restoreDefaultTags(){
  const cur={};
  $("m_fields").querySelectorAll("tr").forEach(tr=>{
    const n=(tr.querySelector(".mf-name").value||"").trim(); if(!n) return;
    cur[n]={on:tr.querySelector(".mf-on").checked,
            register:tr.querySelector(".mf-reg").value,
            data_type:tr.querySelector(".mf-dtype").value,
            word_order:tr.querySelector(".mf-worder").value,
            type:tr.querySelector(".mf-type").value,
            scale:tr.querySelector(".mf-scale").value,
            offset:tr.querySelector(".mf-offset").value};
  });
  const extras=Object.keys(cur).filter(n=>!MAP_FIELDS.includes(n));
  const mk=(n)=>{ const c=cur[n]||{}; return modelRow(n,
      {register:c.register, data_type:c.data_type, word_order:c.word_order, type:c.type,
       scale:c.scale, offset:c.offset}, !!c.on, false, true); };
  $("m_fields").innerHTML = MAP_FIELDS.map(mk).concat(extras.map(mk)).join("");
  $("m_fields").querySelectorAll("tr").forEach(wireModelRow);
}
function addCustomTagRow(){
  const tbody=$("m_fields");
  tbody.insertAdjacentHTML("beforeend", modelRow("", {}, true, false, true));
  const tr=tbody.lastElementChild;
  wireModelRow(tr);
  tr.querySelector(".mf-name").focus();
  tr.scrollIntoView({block:"nearest"});
}
async function saveModel(){
  const name=$("m_name").value.trim();
  if(!name){ $("modelMsg").textContent="Model name is required."; return; }
  const fields={}, disabledTags=[]; let bad="";
  $("m_fields").querySelectorAll("tr").forEach(tr=>{
    const on=tr.querySelector(".mf-on").checked;                  // 🔔 patch105
    const custom = tr.dataset.custom==="1";
    const fname = custom ? (tr.querySelector(".mf-name").value||"").trim() : tr.dataset.field;
    const regRaw = (tr.querySelector(".mf-reg").value||"").trim();
    if(!fname && !regRaw) return;                       // bilkul khali row -> chhor do
    // OFF tag bhi template me rehta hai (sirf poll/show nahi hota) — strict
    // validation sirf ON tags ke liye; OFF row adhoora ho to chup-chap chhor do.
    const err=(msg)=>{ if(on) bad = bad || msg; };
    if(!fname){ err("A tag row has no name — type a name or remove the row with ✕."); return; }
    if(custom && !/^[a-z][a-z0-9_]*$/i.test(fname)){
      err(`Tag name "${fname}" is invalid (letters, numbers, underscore only).`); return; }
    if(fname in fields){ err(`Tag "${fname}" appears twice.`); return; }
    const reg=tr.querySelector(".mf-reg").value;
    if(reg===""){ err(`Tag "${fname}" has no register number.`); if(!on) return; }
    const dt=tr.querySelector(".mf-dtype").value;
    const words={uint16:1,int16:1,boolean:1,uint32:2,int32:2,float32:2,uint64:4,int64:4,float64:4}[dt]||1;
    fields[fname]={register:parseInt(reg||"0"), data_type:dt, word_order:tr.querySelector(".mf-worder").value,
      words, signed:dt.startsWith("int"), type:tr.querySelector(".mf-type").value,
      scale:parseFloat(tr.querySelector(".mf-scale").value||"1"),
      offset:parseFloat(tr.querySelector(".mf-offset").value||"0")};
    if(!on) disabledTags.push(fname);
  });
  if(bad){ $("modelMsg").textContent=bad; toast(bad,"err"); return; }
  if(!Object.keys(fields).length){ const m="Enable at least one tag (tick it) and fill in its register."; $("modelMsg").textContent=m; toast(m,"err"); return; }
  try{
    const res = await send("/api/model","POST",{name, fields,
      disabled: disabledTags, old_name: editingModel || ""});
    toast(res && res.renamed
      ? `Model renamed to "${name}" (${res.inverters_updated} inverter(s) updated).`
      : "Model saved.");
    closeModal("modelModal"); loadModels(); loadSetupTable().catch(()=>{});
  }
  catch(e){ $("modelMsg").textContent=e.message; }
}

/* ---------------- maintenance ---------------- */
async function clearData(){
  if(!confirm("Delete all historical data? (inverter configs will be kept)")) return;
  try{ const r=await send("/api/data/clear","POST"); toast(`Cleared ${r.deleted_logs} samples.`); loadDashboard(); }catch(e){ toast(e.message,"err"); }
}
async function clearInverters(){
  if(!confirm("Delete ALL inverters and their data? This cannot be undone.")) return;
  try{ const r=await send("/api/inverters/clear","POST"); toast(`Deleted ${r.deleted_inverters} inverters.`); loadSetupTable(); loadDepartments(); }catch(e){ toast(e.message,"err"); }
}

/* ---------------- status ---------------- */
function markLive(t){ $("liveDot").style.background=cv("--ok"); $("liveText").textContent="Live · connected"; $("lastUpdate").textContent="updated "+new Date(t).toLocaleTimeString(); }
function markOffline(){ $("liveDot").style.background=cv("--offline"); $("liveText").textContent="Disconnected"; }

/* ---------------- modal utils ---------------- */
function openModal(id){ $(id).classList.add("open"); }
function closeModal(id){ $(id).classList.remove("open"); }

/* ---------------- appearance (accent + department colors) ---------------- */
const ACCENT_PRESETS=[["Azure","#3b82f6"],["Amber","#f5a623"],["Violet","#8b5cf6"],
  ["Emerald","#10b981"],["Cyan","#22d3ee"],["Rose","#fb7185"],["Teal","#19c2b1"]];
function openAppearance(){
  const isAdmin = (currentUser && currentUser.role==="admin");
  const cur = (cv("--accent")||"#3b82f6").toLowerCase();
  const sw = ACCENT_PRESETS.map(([n,h])=>
    `<button type="button" class="appsw${h.toLowerCase()===cur?" sel":""}" data-hex="${h}" title="${n}" style="background:${h}"></button>`).join("");
  // Departments + Plant Overview ke chart-series (Plant + weather tags):
  // inhe yahan se pick karke FIXED kiya ja sakta hai (theme DB me save hota hai).
  const CHART_NAMES=["Plant","Irradiance","Amb Temp","Humidity","Wind Speed","Wind Direction","Pressure"];
  const names=(THEME_DEPTS.length?THEME_DEPTS:Object.keys(DEPT_COLORS)).slice();
  CHART_NAMES.forEach(n=>{ if(!names.includes(n)) names.push(n); });
  const rows = names.map(d=>
    `<label class="approw"><input type="color" data-dept="${d}" value="${DEPT_COLORS[d]||colorFor(d)}"><span>${d}</span></label>`).join("");
  $("appAccentSw").innerHTML = sw;
  $("appAccent").value = /^#[0-9a-f]{6}$/i.test(cur)?cur:"#3b82f6";
  $("appDeptList").innerHTML = rows;
  $("appSaveBtn").style.display = isAdmin ? "" : "none";
  $("appHint").textContent = isAdmin ? "Changes apply for everyone." : "View only — ask an admin to change colors.";
  // preset click -> preview accent instantly
  $("appAccentSw").querySelectorAll(".appsw").forEach(b=>b.addEventListener("click",()=>{
    $("appAccent").value=b.dataset.hex; applyAccent(b.dataset.hex);
    $("appAccentSw").querySelectorAll(".appsw").forEach(x=>x.classList.remove("sel")); b.classList.add("sel");
  }));
  $("appAccent").addEventListener("input",e=>applyAccent(e.target.value),{once:false});
  openModal("appearanceModal");
}
async function saveAppearance(){
  const accent = $("appAccent").value;
  const dc = {};
  $("appDeptList").querySelectorAll('input[type="color"]').forEach(i=>dc[i.dataset.dept]=i.value);
  try{
    await send("/api/theme","POST",{accent,dept_colors:dc});
    DEPT_COLORS=dc; applyAccent(accent);
    toast("Appearance saved."); closeModal("appearanceModal");
    // re-render whatever is on screen so new colors show immediately
    try{ refreshCharts(); }catch(e){}
    try{ if(activeView==="dashboard2") loadDashboard2(); }catch(e){}
  }catch(e){ toast(e.message||"Save failed","err"); }
}


/* ---------------- boot + auto-refresh ----------------
   Live data (KPIs / department bars / detail cards) -> every 1s
   Live Summary (dashboard2) charts                  -> poll_interval (5s)
   Historical charts (DataLog-based)                 -> log_interval (5 min) */
// ---- Dashboard 2 (Live Summary): dept kW bars + dept EFF% donuts + inverter kW bars + plant total ----
let d2DeptKwChart=null, d2InvKwChart=null, d2TotalChart=null, d2EffCharts=[], d2Wired=false;
function d2Adjusting(){ return ["ordDeptKw","ordDeptEff","ordInvKw"].some(id=>$(id)&&!$(id).classList.contains("hidden")); }
/* layout (titles + order) lives in the DB, not the browser, so clearing browser
   history/storage no longer wipes it and it follows the user to any machine */
let D2LAYOUT={titles:{},orders:{}}, d2LayoutLoaded=false;
/* naam -> {id, department}: Live Summary ka order global
   (dept_order + sort_order) me sync karne ke liye */
let d2InvMeta={};
async function d2LoadLayout(){
  try{
    const d=await getJSON("/api/dashboard2/layout");
    D2LAYOUT={titles:d.titles||{},orders:d.orders||{}};
  }catch(e){ console.error("layout load failed",e); }
  d2LayoutLoaded=true;
}
async function d2PersistLayout(){
  try{
    await fetch("/api/dashboard2/layout",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify(D2LAYOUT)});
  }catch(e){ console.error("layout save failed",e); }
}
function d2Titles(){ return D2LAYOUT.titles||{}; }
function d2SaveTitle(k,v){ (D2LAYOUT.titles=D2LAYOUT.titles||{})[k]=v; d2PersistLayout(); }
function d2Order(t){ return (D2LAYOUT.orders||{})[t]||[]; }
function d2SaveOrder(t,a){
  (D2LAYOUT.orders=D2LAYOUT.orders||{})[t]=a;
  if(t==="deptKw"||t==="deptEff"){            // dono Department cards EK hi tarteeb par
    D2LAYOUT.orders.deptKw=a.slice(); D2LAYOUT.orders.deptEff=a.slice();
  }
  d2PersistLayout();
  syncGlobalOrder(t,a);
}
/* Live Summary ki tarteeb ko GLOBAL bana do (Setting dept_order + inverter ka
   sort_order). Reports / Email-report ke dropdowns aur export hone wali Excel
   isi global order ko follow karte hain — warna ye adjustment sirf Live
   Summary tak hi reh jati thi. (Departments page ka "Adjust order" bhi isi
   global order ko likhta hai, dono ek hi jagah jama hote hain.) */
async function syncGlobalOrder(t,a){
  if(!canAdjust() || !Array.isArray(a) || !a.length) return;
  const payload={};
  if(t==="deptKw"||t==="deptEff"){
    payload.dept_order=a.slice();
  } else if(t==="invKw"){
    const inverters={}, seen={};
    a.forEach(name=>{
      const m=d2InvMeta[name]; if(!m) return;
      const k=m.department||"", n=seen[k]||0; seen[k]=n+1;   // department ke andar rank
      inverters[m.id]=n;
    });
    if(!Object.keys(inverters).length) return;
    payload.inverters=inverters;
  } else return;                                     // "total" tiles ka order sirf yahin
  try{ await send("/api/order","POST",payload); }
  catch(e){ console.error("global order sync failed:",e); }
}
function d2PanelId(t){ return "ord"+t.charAt(0).toUpperCase()+t.slice(1); }
function d2Apply(t,items){
  const ord=d2Order(t); if(!ord.length) return items.slice();
  const map=new Map(items.map(x=>[x.label,x])), out=[];
  ord.forEach(l=>{ if(map.has(l)){ out.push(map.get(l)); map.delete(l); } });
  map.forEach(v=>out.push(v)); return out;
}
/* center text inside a doughnut (custom plugin — datalabels stays per-chart only) */
const D2_CENTER={id:"d2ct",afterDraw(ch){
  if(!ch.$center) return;
  const a=ch.chartArea, ctx=ch.ctx, cx=(a.left+a.right)/2, cy=(a.top+a.bottom)/2;
  const big=ch.$centerBig||false;
  ctx.save(); ctx.textAlign="center"; ctx.textBaseline="middle";
  const _pt=window.matchMedia&&window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<600;
  ctx.font=((big?(_pt?"700 17px":"700 26px"):(_pt?"700 11px":"700 15px")))+" 'IBM Plex Mono',monospace"; ctx.fillStyle=cv("--text");
  ctx.fillText(ch.$center, cx, ch.$sub? cy-(big?11:0) : cy);
  if(ch.$sub){ ctx.font=((big?(_pt?"600 9px":"600 11px"):(_pt?"500 8px":"500 9px")))+" 'IBM Plex Sans',sans-serif"; ctx.fillStyle=cv("--text");
               ctx.fillText(ch.$sub, cx, cy+(big?16:12)); }
  ctx.restore();
}};
/* ---------- professional light-mode chart styling helpers ----------
   (dark mode bilkul pehle jaisa rehta hai — sirf light mode me soft look) */
function d2IsLight(){
  try{
    const t=document.documentElement.getAttribute("data-theme");
    if(t) return t!=="dark";
    return currentMode()!=="dark";
  }catch(e){ return true; }
}
function d2HexToRgb(c){
  let h=(c||"").trim();
  if(h.startsWith("rgb")){ const m=h.match(/[\d.]+/g); if(m&&m.length>=3) return {r:+m[0],g:+m[1],b:+m[2]}; }
  if(h.charAt(0)==="#"){ h=h.slice(1);
    if(h.length===3) h=h.split("").map(x=>x+x).join("");
    if(h.length>=6) return {r:parseInt(h.slice(0,2),16),g:parseInt(h.slice(2,4),16),b:parseInt(h.slice(4,6),16)}; }
  return null;
}
/* color ko white ki taraf mix karke rgba banao (soften) */
function d2Tint(c,whiteFrac,alpha){
  const rgb=d2HexToRgb(c); if(!rgb) return c;
  const w=whiteFrac||0;
  const r=Math.round(rgb.r+(255-rgb.r)*w), g=Math.round(rgb.g+(255-rgb.g)*w), b=Math.round(rgb.b+(255-rgb.b)*w);
  return `rgba(${r},${g},${b},${alpha==null?1:alpha})`;
}
/* (pehle soft vertical bar-fill tha — ab bars SOLID colour me hain) */
/* light mode ka soft track color (donut/gauge ka background ring) */
function d2Track(){
  return d2IsLight() ? "#e9eef4" : cv("--border");
}
function d2Bar(canvasId,items,unit,opt){
  const el=$(canvasId); if(!el) return null;
  opt=opt||{};
  const labels=items.map(x=>x.label), data=items.map(x=>x.value);
  const cols=items.map(x=>x.color||colorFor(x.label));
  /* AUTO SCALE: if one bar dwarfs the rest (ratio > 15x), switch the axis to a
     logarithmic scale so the small bars stay clearly visible instead of flat. */
  const pos=data.filter(v=>v>0);
  const mx=pos.length?Math.max(...pos):0, mn=pos.length?Math.min(...pos):0;
  const useLog = pos.length>2 && mn>0 && (mx/mn)>15;
  /* the y-axis is hidden entirely (no scale numbers, no axis title) — each bar
     already carries its exact value on top, so the chart stays clean */
  const yScale = useLog
    ? {type:"logarithmic",display:false,
       min:Math.max(0.1,Math.pow(10,Math.floor(Math.log10(mn))))}
    : {display:false,beginAtZero:true,grace:"22%"};   // headroom so top label isn't clipped
  const light=d2IsLight();
  return new Chart(el,{type:"bar",
    plugins:[window.ChartDataLabels],
    data:{labels,datasets:[{data,
      backgroundColor:cols,
      borderColor: light ? "transparent" : cols, borderWidth: light?0:1,
      borderRadius: light ? {topLeft:6,topRight:6,bottomLeft:0,bottomRight:0} : 5,
      borderSkipped:"bottom", maxBarThickness:opt.thin?26:44}]},
    options:{responsive:true,maintainAspectRatio:false,animation:false,
      layout:{padding:{top:48}},
      plugins:{legend:{display:false},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(c)=>opt.sub?`${c[0].label} · ${opt.sub[c[0].dataIndex]||""}`:c[0].label,
          label:(c)=>`${fmt(c.parsed.y,1)} ${unit}`
        }}),
        datalabels:{anchor:"end",align:"end",offset:4,clamp:true,rotation:-90,
          color:cv("--text"),font:{size:(window.matchMedia&&window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<600)?8:11,weight:light?"700":"800",family:"'IBM Plex Mono',monospace"},
          textStrokeColor: light ? "rgba(255,255,255,.95)" : "rgba(0,0,0,.9)",
          textStrokeWidth:light?2:3,
          formatter:(v)=>v>0?fmt(v,1):""}},
      scales:{x:{ticks:{color:light?cv("--text-dim"):cv("--text"),maxRotation:70,minRotation:50,autoSkip:(window.matchMedia&&window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<600),
                        font:{size:(window.matchMedia&&window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<600)?8:10,weight:light?"600":"700"}},
                 grid:{display:false},border:{color:cv("--border")}},
              y:yScale}}});
}
function d2Donuts(containerId,items){
  const box=$(containerId); if(!box) return;
  d2EffCharts.forEach(c=>{try{c.destroy();}catch(e){}}); d2EffCharts=[]; box.innerHTML="";
  items.forEach(it=>{
    const v=Math.max(0,Math.min(100,it.value||0));
    const wrap=document.createElement("div"); wrap.className="d2donut";
    wrap.innerHTML=`<div style="height:84px"><canvas></canvas></div>
                    <div class="d2donut-l" title="${it.label}">${it.label}</div>
                    ${it.sub!=null?`<div class="d2donut-v">${it.sub}</div>`:""}`;
    box.appendChild(wrap);
    const tip=Object.assign(proTooltip(),{callbacks:{
      title:()=>it.label,
      label:(c)=>{
        const d=c.chart&&c.chart.data&&c.chart.data.datasets[0]&&c.chart.data.datasets[0].data;
        return `${fmt(d&&d[0]!=null?d[0]:c.parsed,1)}%`;
      }
    }});
    const ch=new Chart(wrap.querySelector("canvas"),{type:"doughnut",plugins:[D2_CENTER],
      data:{datasets:[{data:[v,Math.max(0,100-v)],
        backgroundColor:[colorFor(it.label),d2Track()],borderWidth:0,
        cutout:d2IsLight()?"76%":"75%",borderRadius:d2IsLight()?99:[4,0]}]},
      options:{responsive:true,maintainAspectRatio:false,animation:false,
        plugins:{legend:{display:false},tooltip:tip,datalabels:{display:false}}}});
    ch.$center=`${fmt(v,1)}%`; ch.$label=it.label; ch.update();
    d2EffCharts.push(ch);
  });
}
/* Plant Total: EFF% doughnut + a ROUND analogue meter (needle) for total kW.
   Both tiles are reorderable via the card's ⇄ Adjust button. */
function d2TotalTiles(kw,eff,nom){
  const row=$("d2TotalRow"); if(!row) return;
  const items=[{label:"Efficiency",k:"eff"},{label:"Active Power",k:"kw"}];
  const draw=()=>{
    const ordered=d2Apply("total",items);
    row.innerHTML=ordered.map(o=>
      `<div><div class="d2gbox">
         <canvas id="${o.k==="eff"?"d2Total":"d2Gauge"}"></canvas></div>
       <div class="d2tile-l">${o.label}</div></div>`).join("");
    d2EffDonut(eff);
    d2RoundMeter(kw,nom);
    d2Panel("total",items,draw);
  };
  draw();
}
function d2EffDonut(eff){
  const el=$("d2Total"); if(!el) return;
  if(d2TotalChart){ try{d2TotalChart.destroy();}catch(e){} }
  const v=Math.max(0,Math.min(100,eff||0));
  const tip=Object.assign(proTooltip(),{callbacks:{
    title:()=>"Efficiency",
    label:(c)=>{
      const d=c.chart&&c.chart.data&&c.chart.data.datasets[0]&&c.chart.data.datasets[0].data;
      return `${fmt(d&&d[0]!=null?d[0]:c.parsed,1)} %`;
    }
  }});
  d2TotalChart=new Chart(el,{type:"doughnut",plugins:[D2_CENTER],
    data:{datasets:[{data:[v,Math.max(0,100-v)],
      backgroundColor:[cv("--accent"),d2Track()],borderWidth:0,
      cutout:d2IsLight()?"75%":"73%",borderRadius:d2IsLight()?99:[6,0]}]},
    options:{responsive:true,maintainAspectRatio:false,animation:false,
      plugins:{legend:{display:false},datalabels:{display:false},tooltip:tip}
    }});
  d2TotalChart.$center=`${fmt(v,1)}%`; d2TotalChart.$sub="of nominal"; d2TotalChart.$centerBig=true;
  d2TotalChart.update();
}
/* round meter: full circular bezel, 270° sweep, needle — same footprint as the donut */
let _d2MeterLast="";
function d2RoundMeter(kw,max){
  const cvs=$("d2Gauge"); if(!cvs) return;
  const box=cvs.parentElement;
  const dpr=Math.max(2, window.devicePixelRatio||1);
  const sig=Math.max(0,Math.min(1000,(kw||0)/(Math.max(1,max||1))*1000)).toFixed(0)
    +"|"+Math.round((box&&box.clientWidth)||0)+"x"+Math.round((box&&box.clientHeight)||0);
  if(sig===_d2MeterLast) return;                 // value/size na badla -> har 1s redraw mat karo
  _d2MeterLast=sig;
  /* measure the PARENT box, never the canvas itself (reading the canvas' own size
     after each redraw made the meter shrink a little every refresh) */
  const w=Math.max(140,(box&&box.clientWidth)||250), h=Math.max(140,(box&&box.clientHeight)||250);
  cvs.style.width=w+"px"; cvs.style.height=h+"px";
  cvs.width=Math.round(w*dpr); cvs.height=Math.round(h*dpr);
  const ctx=cvs.getContext("2d"); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);

  const top=Math.max(1,max||1), val=Math.max(0,Math.min(top,kw||0)), f=val/top;
  const cx=w/2, cy=h/2, R=Math.min(w,h)/2-6;
  const A0=Math.PI*0.75, SPAN=Math.PI*1.5;            // 270° sweep (round meter)
  const ang=(t)=>A0+SPAN*t;
  const ring=Math.max(10,R*0.14);

  ctx.beginPath(); ctx.arc(cx,cy,R,0,Math.PI*2);      // outer bezel (round like the donut)
  ctx.strokeStyle=cv("--border"); ctx.lineWidth=1; ctx.stroke();

  ctx.lineCap="round"; ctx.lineWidth=ring;
  ctx.beginPath(); ctx.arc(cx,cy,R-ring*0.75,A0,A0+SPAN);   // track
  ctx.strokeStyle=d2Track(); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx,cy,R-ring*0.75,A0,ang(f));    // value arc
  let arcStyle=cv("--accent");
  if(d2IsLight()){                                          // gradient arc (light mode)
    const g=ctx.createLinearGradient(cx-R,cy-R,cx+R,cy+R);
    g.addColorStop(0,cv("--accent"));
    g.addColorStop(1,cv("--accent-2")||cv("--accent")||"#0ea5e9");
    arcStyle=g;
  }
  ctx.strokeStyle=arcStyle; ctx.stroke();

  ctx.strokeStyle=d2IsLight()?"#94a3b8":cv("--text"); ctx.lineWidth=1.4;          // ticks
  for(let i=0;i<=10;i++){
    const a=ang(i/10), r1=R-ring*1.55, len=(i%5===0)?R*0.11:R*0.06;
    ctx.beginPath();
    ctx.moveTo(cx+Math.cos(a)*(r1-len), cy+Math.sin(a)*(r1-len));
    ctx.lineTo(cx+Math.cos(a)*r1, cy+Math.sin(a)*r1);
    ctx.stroke();
  }
  const a=ang(f);                                            // needle
  ctx.save(); ctx.translate(cx,cy); ctx.rotate(a);
  ctx.beginPath(); ctx.moveTo(0,-3.4); ctx.lineTo(R*0.68,0); ctx.lineTo(0,3.4); ctx.closePath();
  ctx.fillStyle=cv("--accent-2")||cv("--accent"); ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.arc(cx,cy,6,0,Math.PI*2); ctx.fillStyle=cv("--text"); ctx.fill();
  ctx.beginPath(); ctx.arc(cx,cy,2.4,0,Math.PI*2); ctx.fillStyle=cv("--surface"); ctx.fill();

  ctx.textAlign="center";                                    // readout
  ctx.font="700 15px 'IBM Plex Mono',monospace"; ctx.fillStyle=cv("--text");
  ctx.fillText(fmt(val,1), cx, cy+R*0.44);
  ctx.font="600 8px 'IBM Plex Sans',sans-serif"; ctx.fillStyle=cv("--text-dim")||cv("--text");
  ctx.fillText("kW", cx, cy+R*0.44+12);
  // min / max — pushed to the bottom corners, clear below the arc (no overlap)
  ctx.font="600 9px 'IBM Plex Mono',monospace"; ctx.fillStyle=cv("--text-mut")||cv("--text-dim");
  ctx.textAlign="left";  ctx.fillText("0", cx-R*0.66, cy+R*0.86);
  ctx.textAlign="right"; ctx.fillText(fmt(top,0), cx+R*0.66, cy+R*0.86);
  ctx.textAlign="center";
}
function d2Panel(target,items,redraw){
  const panel=$(d2PanelId(target)); if(!panel) return;
  panel.innerHTML="";
  if(!canAdjust()){ panel.classList.add("hidden"); return; }   // sirf admin reorder kar sakta hai
  const cmap=new Map(items.map(x=>[x.label,x.color||colorFor(x.label)]));
  const order=d2Apply(target,items).map(x=>x.label);
  order.forEach((label,idx)=>{
    const chip=document.createElement("div"); chip.className="d2chip";
    chip.innerHTML=`<button data-mv="l" title="Move left">◀</button>
                    <span class="dot" style="background:${cmap.get(label)||colorFor(label)}"></span>
                    <span>${label}</span>
                    <button data-mv="r" title="Move right">▶</button>`;
    chip.querySelector('[data-mv="l"]').onclick=()=>{ if(idx>0){ [order[idx-1],order[idx]]=[order[idx],order[idx-1]]; d2SaveOrder(target,order); redraw(); } };
    chip.querySelector('[data-mv="r"]').onclick=()=>{ if(idx<order.length-1){ [order[idx+1],order[idx]]=[order[idx],order[idx+1]]; d2SaveOrder(target,order); redraw(); } };
    panel.appendChild(chip);
  });
}
/* Charts are UPDATED in place on each live tick instead of being destroyed and
   rebuilt. Rebuilding 50+ charts every 2s leaked memory and made long-running
   browser tabs (and the 24/7 server PC) crawl. Full rebuild happens only when
   the set/order of bars actually changes. */
function d2SameLabels(ch,items){
  if(!ch||!ch.data||!ch.data.labels) return false;
  const L=ch.data.labels;
  return L.length===items.length && L.every((l,i)=>l===items[i].label);
}
function d2UpdateBar(ch,items){
  if(!d2SameLabels(ch,items)) return false;
  const d=ch.data.datasets[0].data, n=items.map(x=>x.value);
  if(d.length===n.length && d.every((v,i)=>v===n[i])) return true;   // badla kuch nahi
  ch.data.datasets[0].data=n;
  ch.update("none");
  return true;
}
function d2UpdateDonuts(items){
  if(d2EffCharts.length!==items.length) return false;
  if(!d2EffCharts.every((c,i)=>c.$label===items[i].label)) return false;
  const changed=items.some((it,i)=>{
    const c=d2EffCharts[i], v=Math.max(0,Math.min(100,it.value||0));
    if(c.data.datasets[0].data[0]!==v) return true;
    const el=c.canvas.closest("div").parentElement.querySelector(".d2donut-v");
    return !!(el && it.sub!=null && el.textContent!==it.sub);
  });
  if(!changed) return true;                        // sab values wahi -> kuch redraw mat karo
  items.forEach((it,i)=>{
    const c=d2EffCharts[i], v=Math.max(0,Math.min(100,it.value||0));
    c.data.datasets[0].data=[v,Math.max(0,100-v)];
    c.$center=`${fmt(v,1)}%`;
    const el=c.canvas.closest("div").parentElement.querySelector(".d2donut-v");
    if(el && it.sub!=null) el.textContent=it.sub;
    c.update("none");
  });
  return true;
}
/* Inverter-chart department filter (multi-select). Khali/sab = saare dikhao. */
let d2InvDeptSel=new Set(), _d2InvDeptKeys="";
function populateInvDeptOptions(list){
  const panel=$("d2InvDeptPanel"); if(!panel) return;
  const depts=[...new Set((list||[]).map(i=>i.department||"—"))].sort();
  const sig=depts.join(",");
  if(sig!==_d2InvDeptKeys){                     // depts badle -> panel dubara banao
    _d2InvDeptKeys=sig;
    msPanel("d2InvDeptPanel",
      [{label:"", items:depts.map(d=>({value:d,label:d}))}],
      d2InvDeptSel,
      ()=>{ invDeptLabel(depts.length); if(d2InvKwChart){d2InvKwChart.destroy();d2InvKwChart=null;} loadDashboard2(); });
  }
  invDeptLabel(depts.length);
}
function invDeptLabel(total){
  msLabel("d2InvDeptLabel", d2InvDeptSel, total, "All departments", (v)=>v);
}

async function loadDashboard2(){
  if(!d2LayoutLoaded) await d2LoadLayout();     // saved order/titles from the DB
  const titles=d2Titles();
  document.querySelectorAll(".d2title").forEach(h=>{ if(titles[h.dataset.key]!=null) h.textContent=titles[h.dataset.key]; });
  if(!d2Wired){
    d2Wired=true;
    document.querySelectorAll(".d2title").forEach(h=>{
      h.title="Click to rename";
      h.addEventListener("click",()=>{ if(!canAdjust()) return;      // admins only
        h.setAttribute("contenteditable","true"); h.focus();
        document.execCommand&&document.getSelection().selectAllChildren(h); });
      h.addEventListener("blur",()=>{ d2SaveTitle(h.dataset.key,h.textContent.trim()); h.removeAttribute("contenteditable"); });
      h.addEventListener("keydown",(e)=>{ if(e.key==="Enter"){ e.preventDefault(); h.blur(); } });
    });
    document.querySelectorAll(".d2adjust").forEach(b=>b.addEventListener("click",()=>{
      if(!canAdjust()) return;                                       // admins only
      const panel=$(d2PanelId(b.dataset.target));
      if(panel){ const open=panel.classList.toggle("hidden")===false;
                 b.classList.toggle("on",open); b.textContent=open?"✓ Done":"⇄ Adjust"; }
    }));
    // inverter-bar metric dropdown: change par chart turant refresh
    const mSel=$("d2InvMetric");
    if(mSel) mSel.addEventListener("change",()=>{ if(d2InvKwChart){ d2InvKwChart.destroy(); d2InvKwChart=null; } loadDashboard2(); });
    // inverter-bar department filter dropdown toggle
    const dBtn=$("d2InvDeptBtn");
    if(dBtn) dBtn.addEventListener("click",()=>msToggle("d2InvDeptPanel","d2InvDeptBtn"));
    document.addEventListener("click",(e)=>{
      if(!e.target.closest("#d2InvDeptMs") && !e.target.closest("#d2InvDeptPanel"))
        $("d2InvDeptPanel") && $("d2InvDeptPanel").classList.add("hidden");
    });
  }
  let dep,invs;
  try{ dep=await getJSON("/api/departments/summary"); invs=await getJSON("/api/inverters"); }
  catch(e){ console.error(e); return; }
  const depts=dep.departments||[];
  const depKw=depts.map(d=>({label:d.department,value:d.power_kw||0}));
  const depEff=depts.map(d=>({label:d.department,value:d.efficiency||0,
                             sub:`${fmt(d.power_kw||0,1)} kW`}));
  let list=(invs.inverters||invs||[]).filter(i=>(i.device_type||"inverter")==="inverter");
  d2InvMeta={}; list.forEach(i=>{ d2InvMeta[i.name]={id:i.id, department:i.department||""}; });
  /* department filter (checkbox multi-select). Khali = saare dikhao. */
  populateInvDeptOptions(list);
  if(d2InvDeptSel.size>0) list=list.filter(i=>d2InvDeptSel.has(i.department||"—"));
  /* metric: sirf 3 fixed (kW / temperature / DC voltage) */
  const metric=($("d2InvMetric") && $("d2InvMetric").value) || "power_kw";
  const METRIC_UNIT={power_kw:"kW", temp_c:"°C", dc_voltage:"V"};
  const unit=METRIC_UNIT[metric]||"";
  function invMetricVal(i){
    if(metric==="power_kw") return i.power_kw||0;
    if(metric==="temp_c")   return i.temperature_c||0;
    if(metric==="dc_voltage"){
      const ex=i.extra||{};
      // dc voltage-like tag dhoondo (dc_voltage / dc_volt / string1_dc_volt ...)
      if(typeof ex.dc_voltage==="number") return ex.dc_voltage;
      const k=Object.keys(ex).find(k=>/dc.*vol|vol.*dc/i.test(k) && typeof ex[k]==="number");
      return k?ex[k]:0;
    }
    return 0;
  }
  /* inverters are coloured + grouped by their department so it is obvious which
     inverter belongs where; a legend above the chart maps colour -> department */
  const invKw=list.map(i=>({label:i.name,value:invMetricVal(i),
                            dept:i.department||"—",color:colorFor(i.department||"—")}))
      .sort((a,b)=> a.dept===b.dept
          ? a.label.localeCompare(b.label,undefined,{numeric:true})
          : a.dept.localeCompare(b.dept));

  /* plant totals */
  const totKw=depts.reduce((s,d)=>s+(d.power_kw||0),0);
  const totNom=depts.reduce((s,d)=>s+(d.nominal_kw||0),0);
  const totEff=totNom?(totKw/totNom*100):0;
  const online=depts.reduce((s,d)=>s+(d.online||0),0);
  const total=depts.reduce((s,d)=>s+(d.total||0),0);
  $("d2kTotKw").textContent=fmt(totKw,1);
  $("d2kTotEff").textContent=fmt(totEff,1);
  $("d2kNom").textContent=fmt(totNom,1);
  $("d2kOn").textContent=online; $("d2kTot").textContent=total;
  const set=(id,txt)=>{ const e=$(id); if(e) e.textContent=txt; };
  set("d2kSubKw", `of ${fmt(totNom,1)} kW nominal`);
  set("d2kSubNom", `${depts.length} departments · ${total} devices`);
  set("d2kSubOff", (total-online)>0 ? `${total-online} offline` : "all devices reporting");
  const bar=$("d2effBar"); if(bar) bar.style.width=Math.max(0,Math.min(100,totEff))+"%";
  const totEn=depts.reduce((s,d)=>s+(d.energy_today_kwh||0),0);
  set("d2kEnergy", fmt(totEn,1));
  set("d2kSubEnergy", totNom ? `${fmt(totEn/totNom,2)} kWh per kW installed` : "since midnight");
  set("d2fNom", fmt(totNom,0)+" kW");
  set("d2fOn", `${online} / ${total}`);
  set("d2fDep", String(depts.length));

  const drawDeptKw=()=>{ if(d2DeptKwChart)d2DeptKwChart.destroy(); d2DeptKwChart=d2Bar("d2DeptKw",d2Apply("deptKw",depKw),"kW"); d2Panel("deptKw",depKw,drawDeptKw); };
  const drawDeptEff=()=>{ d2Donuts("d2DeptEff",d2Apply("deptEff",depEff)); d2Panel("deptEff",depEff,drawDeptEff); };
  const drawInvKw=()=>{
    if(d2InvKwChart)d2InvKwChart.destroy();
    const ordered=d2Apply("invKw",invKw);
    d2InvKwChart=d2Bar("d2InvKw",ordered,unit,{thin:true,sub:ordered.map(x=>x.dept)});
    const leg=$("d2InvLeg");
    if(leg){
      const seen=new Map();
      ordered.forEach(x=>seen.set(x.dept,(seen.get(x.dept)||0)+1));
      leg.innerHTML=[...seen].map(([d,n])=>
        `<span class="d2legi"><span class="dot" style="background:${colorFor(d)}"></span><b>${d}</b> · ${n}</span>`).join("");
    }
    d2Panel("invKw",invKw,drawInvKw);
  };
  if(!d2UpdateBar(d2DeptKwChart, d2Apply("deptKw",depKw)))  drawDeptKw();
  if(!d2UpdateDonuts(d2Apply("deptEff",depEff)))             drawDeptEff();
  if(!d2UpdateBar(d2InvKwChart,  d2Apply("invKw",invKw)))    drawInvKw();
  if(d2TotalChart && $("d2Gauge")){                 // tiles already built: just refresh values
    const v=Math.max(0,Math.min(100,totEff||0));
    d2TotalChart.data.datasets[0].data=[v,Math.max(0,100-v)];
    d2TotalChart.$center=`${fmt(v,1)}%`; d2TotalChart.update("none");
    d2RoundMeter(totKw,totNom);
  } else {
    d2TotalTiles(totKw,totEff,totNom);
  }
  applyAdjustPerms();
  const u=$("d2Upd"); if(u) u.textContent=new Date().toLocaleTimeString();
  markLive(Date.now());   // sidebar "Live · connected" + time — direct /dashboard2 landing par bhi
}

let _usersTick=0, _deptTick=0;
function refreshLive(){
  if(activeView==="dashboard") loadDashLive();
  else if(activeView==="plant-overview") loadDashLive("po");
  else if(activeView==="dashboard2"){
    // Sirf CLOCKS 1s par tick hon (time sahi nazar aaye). Poora view data —
    // KPI cards + charts + Plant Total (donut + meter) — EK SAATH refresh
    // hota hai: refreshLiveCharts → loadDashboard2, poll_interval (5s) par.
    // Ek hi fetch, ek hi pass — sab me ek jaisa data, ek hi samay.
    const now=new Date().toLocaleTimeString();
    const u=$("d2Upd"); if(u) u.textContent=now;
    const l=$("lastUpdate"); if(l) l.textContent="updated "+now;
  }
  else if(activeView==="departments" && !adjustMode){
    // Har 3 second. Update ab SASTA hai — renderDeptBars() dhaancha wahi hone
    // par sirf numbers likhta hai, poora HTML dobara nahi banata (isi liye
    // pehle 1s par scroll atakta tha). Adjust mode me refresh nahi, warna
    // user ki tarteeb-badalne wali kaarwai beech me toot jaye.
    if((++_deptTick % 3)===0) loadDepartments();
  }
  else if(activeView==="users"){
    // user online/offline status har ~10s refresh (poora reload nahi chahiye)
    if((++_usersTick % 10)===0 && currentUser && (currentUser.role==="admin"||(currentUser.perms||[]).includes("user_mgmt"))) loadUsers({periodic:true});
  }
  if(detailInvId && isModalOpen("modal")) loadDetailLive();
}
// Refresh SPLIT — do alag rhythms:
//  - Historical charts (DataLog par banti hain): log_interval par. Rows bhi
//    utni hi der par likhi jati hain — tez refresh se koi nayi data nahi aati.
//  - Live Summary (dashboard2): poora view (KPI cards + charts + Plant Total
//    donut/meter) EK SAATH poll_interval par — ek hi fetch, ek hi pass.
let chartRefreshMs = 300*1000;    // LOG interval (initChartInterval set karta hai)
let chartTimer = null;
let liveChartMs = 5*1000;         // POLL interval (initChartInterval set karta hai)
let liveChartTimer = null;
function restartChartTimer(){
  if(chartTimer) clearInterval(chartTimer);
  chartTimer = setInterval(refreshCharts, Math.max(5000, chartRefreshMs));
}
function restartLiveChartTimer(){
  if(liveChartTimer) clearInterval(liveChartTimer);
  liveChartTimer = setInterval(refreshLiveCharts, Math.max(5000, liveChartMs));
}
// Live Summary ka auto-refresh — sirf tab jab wahi view khula ho aur user
// apna panel-layout adjust na kar raha ho (d2Adjusting guard).
function refreshLiveCharts(){
  if(activeView==="dashboard2" && !d2Adjusting()) loadDashboard2();
}
async function initChartInterval(){
  try{
    const d=await getJSON("/api/logging");
    // log_interval = 0 ka matlab "har sweep par log" → us case me history
    // poll_interval par badalti hai; warna log_interval (300s = 5 min) par.
    chartRefreshMs = Math.max(5, (d.log_interval || d.poll_interval || 300)) * 1000;
    liveChartMs    = Math.max(5, (d.poll_interval || 5)) * 1000;
  }
  catch(e){ chartRefreshMs=300000; liveChartMs=5000; }
  restartChartTimer();
  restartLiveChartTimer();
}
function startTimers(){
  setInterval(refreshLive, 1000);   // KPIs + department bars + detail cards: realtime 1s
  initChartInterval();              // historical: log_interval · Live Summary: poll_interval
  startHeartbeat();                 // "online" status ke liye halka ping
}

/* Har page se regular ping -> admin ko user ka online status theek nazar aaye.
   (Sirf activity par depend karte to Reports jaise static page par user offline
   dikhne lagta tha.) Tab wapas focus ho to foran ek ping. */
function startHeartbeat(){
  const ping=()=>{ fetch("/api/ping",{cache:"no-store"}).catch(()=>{}); };
  ping();
  setInterval(ping, 45000);
  document.addEventListener("visibilitychange",()=>{ if(!document.hidden) ping(); });
  window.addEventListener("focus",ping);
  // tab/browser band hote hi foran offline mark karo (internal navigation ke doran
  // agar aa bhi jaye to agli page ki request session ko dobara online kar deti hai)
  window.addEventListener("pagehide",()=>{ try{ navigator.sendBeacon("/api/offline"); }catch(e){} });
}

/* safe listener: element na mile to crash na ho (baaki listeners chalte rahein) */
function on(id,evt,fn){ const el=$(id); if(el) el.addEventListener(evt,fn);
  else console.warn("element missing:",id); }
/* ================== 🏭 PLANT SELECTOR (header) ==================
   Admin / multi-plant user ke liye dropdown — jis plant ko chune usi ka
   data dikhe. Single-plant user ko dropdown nahi, sirf plant ka NAAM.
   Koi selection ("🏭 All plants") = pehle jaisa, saara scope-ka data. */
function plantKey(){ return "selPlant:"+(currentUser&&currentUser.username||"global"); }
async function initPlantSelector(){
  try{ selPlant = localStorage.getItem(plantKey()) || ""; }catch(e){ selPlant=""; }
  await renderPlantChoices();
  on("plantSel","change",plantSelChanged);
}
async function renderPlantChoices(){
  // Hamesha FILTER KE BAGAIR (getJSON ke doosre argument) — warna list me
  // sirf selected plant bachta aur user doosre par switch hi nahi kar paata.
  let devs=[];
  try{ const d=await getJSON("/api/inverters", true); devs=(d&&d.inverters)||[]; }
  catch(e){ devs=[]; }
  plantChoices=[...new Set(devs.map(x=>(((x&&x.plant)||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b)));
  if(plantChoices.indexOf(selPlant)<0) selPlant="";  // ab scope me nahi -> hatao
  const wrap=$("plantSelWrap"), sel=$("plantSel"), lbl=$("plantNameLabel");
  if(!wrap) return;
  if(plantChoices.length>1){                         // MULTI -> dropdown
    wrap.classList.remove("hidden");
    lbl.classList.add("hidden");
    sel.classList.remove("hidden");
    sel.innerHTML=`<option value="">🏭 All plants</option>`+
      plantChoices.map(p=>`<option value="${p}">${p}</option>`).join("");
    sel.value=selPlant;
  }else if(plantChoices.length===1){                 // SINGLE -> naam, koi dropdown nahi
    wrap.classList.remove("hidden");
    sel.classList.add("hidden");
    lbl.classList.remove("hidden");
    lbl.textContent="🏭 "+plantChoices[0];
    selPlant="";
  }else{                                             // kuch nahi -> chhupa do
    wrap.classList.add("hidden");
  }
  fillRpPlant();               // 🏭 Reports page ka dropdown bhi taza
}
/* 🏭 patch17 — Department Overview / Live Summary / Departments pages par
   header dropdown me "All plants" ka OPTION hi nahi: hamesha EK hi plant
   select ho aur usi ka data aaye. Force sirf IN-MEMORY hai (localStorage
   nahi) — is liye Plant Overview ka "All plants" default waisa hi rehta hai.
   Reports / Email / Plant Overview / Weather ke options bilkul pehle jaisa. */
let forcedPlant=null;                    // 🏭 kaunsa plant sirf view ke liye force hua
function syncPlantSelForView(v){
  if(!v) return;
  const sel=$("plantSel"); if(!sel) return;
  if(plantChoices.length<2) return;      // single-plant user: dropdown hi nahi
  const noAll=(v==="dashboard"||v==="dashboard2"||v==="departments");
  if(noAll){
    if(!selPlant && plantChoices.length){ selPlant=plantChoices[0]; forcedPlant=selPlant; }
  }else if(forcedPlant && selPlant===forcedPlant){
    selPlant=""; forcedPlant=null;       // wapas "All plants" (asal localStorage choice)
  }
  sel.innerHTML=(noAll?"":`<option value="">🏭 All plants</option>`)+
    plantChoices.map(p=>`<option value="${p}">${p}</option>`).join("");
  sel.value=selPlant;
  const rs=$("rpPlant"); if(rs && plantChoices.indexOf(selPlant)>=0) rs.value=selPlant;
}
/* 🏭 Ek HI selection — header dropdown aur Reports page ka #rpPlant dono
   isi ko use karte hain (report / export / email sab usi plant par bante). */
function setSelPlant(v, keepView){
  forcedPlant=null;               // 🏭 user ne khud chuna -> view-force khatam
  selPlant=v||"";
  try{ localStorage.setItem(plantKey(), selPlant); }catch(e){}
  const hs=$("plantSel"); if(hs && hs.value!==selPlant) hs.value=selPlant;
  const rs=$("rpPlant");  if(rs && rs.value!==selPlant) rs.value=selPlant;
  if(keepView) return;
  if(detailInvId && isModalOpen("modal")) closeModal("modal");  // doosre plant ka detail
  viewLoader(activeView)();       // poora view dobara (jaise ⟳ Refresh)
  refreshCharts();
}
function plantSelChanged(){ setSelPlant($("plantSel")&&$("plantSel").value); }
/* Reports page ka apna 🏭 dropdown (header wale ke saath hamesha sync). */
function fillRpPlant(){
  const rp=$("rpPlant"); if(!rp) return;
  rp.innerHTML=`<option value="">🏭 All plants</option>`+
    plantChoices.map(p=>`<option value="${p}">${p}</option>`).join("");
  rp.value = plantChoices.indexOf(selPlant)>=0 ? selPlant : "";
  // Header wala rule: sirf EK plant wale user ko dropdown ki zaroorat nahi.
  const lbl=rp.closest("label");
  if(lbl) lbl.style.display = plantChoices.length>1 ? "" : "none";
}
/* Email-job card ke liye 🏭 select (uska apna plant). */
function plantSelectHtml(v){
  return `<option value="">🏭 All plants</option>`+
    plantChoices.map(p=>`<option value="${p}"${p===v?" selected":""}>${p}</option>`).join("");
}

async function init(){
  applyTheme(); setupNav();
  // WAN/Tailscale par latency zyada hoti hai — independent requests parallel karo.
  await Promise.all([loadMe(), initPlantSelector()]);
  if($("uiBuild")) $("uiBuild").textContent="build "+UI_BUILD;
  applyBranding();         // company logo/name/label har page par lagao
  initBrandingControls();
  await loadTheme();       // accent + per-department colors (before charts render)

  // appearance (Live Summary header) — admin-only button, gated in loadMe
  on("appearanceBtn","click",openAppearance);
  on("saveModbusBtn","click",saveModbusTuning);
  on("resetModbusBtn","click",resetModbusTuning);
  on("mtOn","change",mtToggle);
  on("mtRefresh","click",mtLoad);
  on("mtClear","click",mtClear);
  on("mtDevice","change",mtLoad);
  on("mtPlant","change",()=>{ mtFill(); mtLoad(); });
  on("mtDept","change",()=>{ mtFill(); mtLoad(); });
  on("mtCsv","click",mtExportCsv);
  on("mtErrOnly","change",mtLoad);
  on("mtSearch","input",()=>{ clearTimeout(window._mtT); window._mtT=setTimeout(mtLoad,250); });

  on("appSaveBtn","click",saveAppearance);
  on("appCancelBtn","click",()=>closeModal("appearanceModal"));
  on("appearanceModal","click",e=>{ if(e.target.id==="appearanceModal") closeModal("appearanceModal"); });

  $("refreshBtn").addEventListener("click",()=>{ viewLoader(activeView)(); refreshCharts(); });
  // 🔔 patch31 — alarm modal wiring + popup/bell tick (tick khud gate check karta hai)
  on("almSaveBtn","click",saveAlarmCfg);
  on("almCancelBtn","click",()=>closeModal("alarmModal"));   // patch32
  // 🔔 patch33 — tabs (Event History / Alarm Settings) — choice yaad rehti hai
  document.querySelectorAll(".alm-tab").forEach(t=>t.addEventListener("click",()=>almTab(t.dataset.tab)));
  try{ almTab(localStorage.getItem("almTab")||"live",false); }catch(e){ almTab("live",false); }
  on("alarmModalClose","click",()=>closeModal("alarmModal"));
  on("alarmModal","click",e=>{ if(e.target.id==="alarmModal") closeModal("alarmModal"); });
  alarmTick();
  setInterval(alarmTick,15000);
  $("invSearch").addEventListener("input",renderDeptBars);
  // Browser autofill public domain par username bhar deta hai (e.g. "Muhammad.Zaid")
  // jis se department bars filter ho kar gaib ho jate hain. Clear it.
  (function(){
    const s=$("invSearch"); if(!s) return;
    s.value="";
    s.addEventListener("input",()=>{ s.dataset.typed="1"; });
    setTimeout(()=>{ if(s && s.value && !s.dataset.typed){ s.value=""; try{ renderDeptBars(); }catch(e){} } }, 600);
    setTimeout(()=>{ if(s && s.value && !s.dataset.typed){ s.value=""; try{ renderDeptBars(); }catch(e){} } }, 1500);
  })();
  $("logoutBtn").addEventListener("click",doLogout);
  const sbToggle=$("sidebarToggle");
  if(sbToggle){
    // Login par sidebar hamesha CHHUPA hua shuru hota hai (har session me).
    // Arrow button se khulta/band hota hai. Khulne ke baad page par kahin bhi
    // click karne se ya Esc dabane se khud band ho jata hai.
    document.body.classList.add("nav-collapsed");
    const syncArrow=()=>{ sbToggle.textContent=document.body.classList.contains("nav-collapsed")?"▶":"◀"; };
    const setNav=(collapsed)=>{
      document.body.classList.toggle("nav-collapsed", collapsed);
      syncArrow();
      setTimeout(()=>window.dispatchEvent(new Event("resize")),60);
    };
    syncArrow();
    sbToggle.addEventListener("click",(e)=>{
      e.stopPropagation();                     // ye click "bahar ka click" na gina jaye
      setNav(!document.body.classList.contains("nav-collapsed"));
    });
    // page par kahin bhi click -> sidebar band (sidebar ke andar ka click chhor kar)
    document.addEventListener("click",(e)=>{
      if(document.body.classList.contains("nav-collapsed")) return;
      const sb=$("sidebar");
      if(sb && !sb.contains(e.target) && e.target!==sbToggle) setNav(true);
    });
    // Esc -> sidebar band (magar koi modal khula ho to use pehle band karne do)
    document.addEventListener("keydown",(e)=>{
      if(e.key!=="Escape") return;
      if(document.querySelector(".modal-wrap.open")) return;
      if(!document.body.classList.contains("nav-collapsed")) setNav(true);
    });
  }

  // departments adjust order
  $("adjustBtn").addEventListener("click",()=>setAdjust(true));
  $("adjustSave").addEventListener("click",saveOrder);
  $("adjustCancel").addEventListener("click",()=>{ setAdjust(false); loadDepartments(); });

  // dashboard chart filters
  const bindRange=(quick,from,to,apply,loader)=>{
    $(quick).addEventListener("change",()=>{
      const custom=$(quick).value==="custom";
      [from,to,apply].forEach(id=>$(id).classList.toggle("hidden",!custom));
      if(!custom) loader();
    });
    $(apply).addEventListener("click",loader);
  };
  bindRange("dashKwQuick","dashKwFrom","dashKwTo","dashKwApply",loadGenChart);
  bindRange("dashEffQuick","dashEffFrom","dashEffTo","dashEffApply",loadEffChart);
  bindRange("dashWxQuick","dashWxFrom","dashWxTo","dashWxApply",loadWxChart);
  $("dashMonth").addEventListener("change",loadPlantDaily);
  $("dashYear").addEventListener("change",loadPlantMonthly);
  $("dashKwExport").addEventListener("click",()=>dl(exportUrl("/api/departments/timeseries",rangeFromControls("dashKwQuick","dashKwFrom","dashKwTo"))));
  $("dashEffExport").addEventListener("click",()=>dl(exportUrl("/api/departments/efficiency",rangeFromControls("dashEffQuick","dashEffFrom","dashEffTo"))));
  $("dashWxExport").addEventListener("click",()=>dl(exportUrl("/api/weather/timeseries",rangeFromControls("dashWxQuick","dashWxFrom","dashWxTo"))));
  $("dashDailyExport").addEventListener("click",()=>dl(`/api/energy/plant?period=daily&month=${$("dashMonth").value}&format=xlsx`));
  $("dashMonthlyExport").addEventListener("click",()=>dl(`/api/energy/plant?period=monthly&year=${$("dashYear").value}&format=xlsx`));

  // Plant Overview: chart filters + Excel exports
  bindRange("poKwQuick","poKwFrom","poKwTo","poKwApply",loadPoGen);
  bindRange("poEffQuick","poEffFrom","poEffTo","poEffApply",loadPoEff);
  bindRange("poWxQuick","poWxFrom","poWxTo","poWxApply",loadPoWx);
  $("poMonth").addEventListener("change",loadPoDaily);
  $("poYear").addEventListener("change",loadPoMonthly);
  const poX=(base,q)=>dl(base+(q?`&${q}`:"")+"&format=xlsx");
  // 🏭 All plants -> export me bhi har plant ka apna column/series
  const poQ=()=>(!selPlant && plantChoices.length>1)?"?by=plant":"?total=1";
  $("poKwExport").addEventListener("click",()=>poX("/api/departments/timeseries"+poQ(),rangeFromControls("poKwQuick","poKwFrom","poKwTo")));
  $("poEffExport").addEventListener("click",()=>poX("/api/departments/efficiency"+poQ(),rangeFromControls("poEffQuick","poEffFrom","poEffTo")));
  $("poWxExport").addEventListener("click",()=>dl(exportUrl("/api/weather/timeseries",rangeFromControls("poWxQuick","poWxFrom","poWxTo"))));
  $("poDailyExport").addEventListener("click",()=>dl(`/api/energy/plant?period=daily${poQ()}&month=${$("poMonth").value}&format=xlsx`));
  $("poMonthlyExport").addEventListener("click",()=>dl(`/api/energy/plant?period=monthly${poQ()}&year=${$("poYear").value}&format=xlsx`));

  // modal close buttons + backdrop
  ["modal","invModal","modelModal","userModal","faultTplModal"].forEach(id=>{
    $(id).addEventListener("click",e=>{ if(e.target.id===id) closeModal(id); });
  });
  $("modalClose").addEventListener("click",()=>closeModal("modal"));
  $("invModalClose").addEventListener("click",()=>closeModal("invModal"));
  on("modelModalClose","click",()=>closeModal("modelModal"));
  $("userModalClose").addEventListener("click",()=>closeModal("userModal"));

  // detail modal: tag history range + tag filter + Excel export
  $("mQuick").addEventListener("change",()=>{
    if($("mQuick").value==="custom"){ toggleCustom(true); }
    else { toggleCustom(false); loadDetail(); }
  });
  $("mApply").addEventListener("click",loadDetail);
  $("mTag").addEventListener("change",()=>{ detailTag=$("mTag").value; drawDetailChart(); });
  $("mExportX").addEventListener("click",()=>exportDetail("xlsx"));
  $("mMonth").addEventListener("change",loadDailyChart);
  $("mYear").addEventListener("change",loadMonthlyChart);
  $("mDayExportX").addEventListener("click",()=>exportEnergy("daily","xlsx"));
  $("mMonExportX").addEventListener("click",()=>exportEnergy("monthly","xlsx"));

  // setup / models / logging / users actions
  $("addInvBtn").addEventListener("click",()=>openInvModal(null));
  $("f_protocol").addEventListener("change",applyProtoVisibility);
  $("f_devtype").addEventListener("change",applyProtoVisibility);
  $("invSaveBtn").addEventListener("click",saveInverter);
  $("invTestBtn").addEventListener("click",testInvForm);
  on("addModelBtn","click",()=>openModelModal(null));
  on("modelSaveBtn","click",saveModel);
  on("modelAddTagBtn","click",addCustomTagRow);
  on("modelResetTagsBtn","click",restoreDefaultTags);
  $("clearDataBtn").addEventListener("click",clearData);
  $("clearInvBtn").addEventListener("click",clearInverters);
  $("saveLogging").addEventListener("click",saveLogging);
  on("addUserBtn","click",()=>openUserModal(null));
  $("userSaveBtn").addEventListener("click",saveUser);

  const validViews=["dashboard","plant-overview","dashboard2","departments","setup","models","logging","reports","connectivity","users","alarms"];
  const pathView=(location.pathname.replace(/^\//,"").split("/")[0])||"plant-overview";
  navTo(validViews.includes(pathView)?pathView:"plant-overview");

  // professional polish: chart-card hover + clickable KPI cards
  ["genChart","effChart","wxChart","plantDailyChart","plantMonthlyChart","poGenChart","poEffChart","poWxChart","poDailyChart","poMonthlyChart"].forEach(id=>{
    const card=$(id)&&$(id).closest(".surface"); if(card) card.classList.add("chart-card");
  });
  // Har KPI card clickable. Listener har card par lagane ke bajaye EK delegated
  // listener use karte hain — is tarah card kabhi re-render bhi ho jaye to click
  // kaam karta rehta hai, aur card ke andar kisi bhi jagah click chalta hai.
  const linkCard=(anchorId, href, tip, kind)=>{
    const el=$(anchorId); if(!el) return;
    const card=el.closest(".surface")||el.closest(".d2kpi"); if(!card) return;
    card.classList.add("kpi-click");
    card.dataset.kpiHref=href;
    if(kind) card.dataset.kpiKind=kind;      // rang isi se milta hai (dono pages par same)
    card.title=tip;
  };
  // kind = rang ka naam: dono dashboards par ek jaise card ka rang ek jaisa
  linkCard("kpiPower",    "/dashboard2",  "View live summary",        "power");
  linkCard("kpiEnergy",   "/reports",     "View reports",             "energy");
  linkCard("kpiEff",      "/dashboard2",  "View live summary",        "eff");
  linkCard("kpiWeather",  "/weather",     "View weather station",     "weather");
  linkCard("kpiOnline",   "/departments", "View departments",         "online");
  linkCard("d2kTotKw",  "/plant-overview", "View plant overview",      "power");
  linkCard("d2kEnergy", "/reports",     "View reports",               "energy");
  linkCard("d2kTotEff", "/plant-overview", "View plant overview",       "eff");
  linkCard("d2kNom",    "/setup",       "View inverters & devices",   "nominal");
  linkCard("d2kOn",     "/departments", "View departments",           "online");
  startTimers();
}
/* ---------------- Reports ---------------- */
let reportsInit=false;
let rpAllInvs=[], rpSelInvs=new Set(), rpSelTags=new Set(), rpTagList=[];

/* ---- chhota multi-select dropdown (checkbox list) ---- */
function msPanel(panelId, groups, selected, onChange){
  const p=$(panelId); if(!p) return;
  const items=groups.flatMap(g=>g.items);
  p.innerHTML=`<div class="ms-act">
      <button type="button" data-all>Select all</button>
      <button type="button" data-none>Clear</button>
    </div>` + groups.map(g=>
      (g.label?`<div class="ms-grp">${g.label}</div>`:"") + g.items.map(it=>
        `<label class="ms-item"><input type="checkbox" value="${it.value}" ${selected.has(String(it.value))?"checked":""}><span>${it.label}</span></label>`
      ).join("")
    ).join("");
  p.querySelectorAll('input[type="checkbox"]').forEach(cb=>cb.addEventListener("change",()=>{
    cb.checked ? selected.add(cb.value) : selected.delete(cb.value);
    onChange();
  }));
  p.querySelector("[data-all]").addEventListener("click",()=>{
    items.forEach(it=>selected.add(String(it.value)));
    p.querySelectorAll('input[type="checkbox"]').forEach(cb=>cb.checked=true); onChange();
  });
  p.querySelector("[data-none]").addEventListener("click",()=>{
    selected.clear();
    p.querySelectorAll('input[type="checkbox"]').forEach(cb=>cb.checked=false); onChange();
  });
}
function msLabel(labelId, selected, total, allText, oneFmt){
  const n=selected.size;
  $(labelId).textContent = (n===0 || n===total) ? allText
    : (n===1 ? oneFmt(Array.from(selected)[0]) : `${n} selected`);
}
function msPlace(panel, btn){
  const r=btn.getBoundingClientRect();
  panel.style.left = r.left + "px";
  panel.style.width = r.width + "px";
  const below = window.innerHeight - r.bottom;
  if(below < 200){                       // niche jagah kam -> upar khol do
    panel.style.top = "auto";
    panel.style.bottom = (window.innerHeight - r.top + 4) + "px";
  }else{
    panel.style.bottom = "auto";
    panel.style.top = (r.bottom + 4) + "px";
  }
}
function msToggle(panelId, btnId){
  const p=$(panelId), btn=$(btnId);
  const willOpen=p.classList.contains("hidden");
  document.querySelectorAll(".ms-panel").forEach(x=>x.classList.add("hidden"));
  if(willOpen){ msPlace(p, btn); p.classList.remove("hidden"); }
}

/* ---- reports: inverters + tags ---- */
function rpScopeInvs(){
  const sc=$("rpScope").value;
  let list=rpAllInvs.slice();
  if(sc.startsWith("dept:")){
    const dept=decodeURIComponent(sc.slice(5));
    list=list.filter(i=>(i.department||"")===dept);
  }else if(sc.startsWith("inv:")){
    const id=parseInt(sc.slice(4)); list=list.filter(i=>i.id===id);
  }
  return list;
}
function rpRenderInvs(){
  const list=rpScopeInvs();
  const ids=new Set(list.map(i=>String(i.id)));
  Array.from(rpSelInvs).forEach(v=>{ if(!ids.has(v)) rpSelInvs.delete(v); });   // scope se bahar wale hatao
  const byDept={};
  list.forEach(i=>{ (byDept[i.department||"—"]=byDept[i.department||"—"]||[]).push(i); });
  // Department groups LIST ki order me (yaani dept_order = Live Summary wali
  // tarteeb). Pehle .sort() se alphabetical ho jata tha.
  const groups=Object.keys(byDept).map(d=>({label:d, items:byDept[d].map(i=>({
    value:i.id, label:i.name + ((i.device_type||"inverter")==="weather" ? " (weather)" : "")}))}));
  msPanel("rpInvsPanel", groups, rpSelInvs, ()=>{ rpInvsLabel(); rpLoadTags(); });
  rpInvsLabel();
}
function rpInvsLabel(){
  const list=rpScopeInvs();
  msLabel("rpInvsLabel", rpSelInvs, list.length, "All inverters",
          (id)=>{ const i=rpAllInvs.find(x=>String(x.id)===id); return i?i.name:"1 selected"; });
}
async function rpLoadTags(){
  const params=new URLSearchParams({scope:$("rpScope").value});
  if(rpSelInvs.size) params.set("invs", Array.from(rpSelInvs).join(","));
  try{
    const d=await getJSON("/api/report/tags?"+params.toString());
    rpTagList=d.tags;
    const keys=new Set(rpTagList.map(t=>t.key));
    Array.from(rpSelTags).forEach(k=>{ if(!keys.has(k)) rpSelTags.delete(k); });
    msPanel("rpTagsPanel", [{label:"", items:rpTagList.map(t=>({value:t.key,label:t.label}))}],
            rpSelTags, rpTagsLabel);
    rpTagsLabel();
  }catch(e){ console.error(e); }
}
function rpTagsLabel(){
  const n=rpSelTags.size;
  $("rpTagsLabel").textContent = n===0 ? "Default columns"
    : (n===1 ? (rpTagList.find(t=>t.key===Array.from(rpSelTags)[0])||{}).label || "1 tag"
             : `${n} tags`);
}
async function loadReports(){
  /* ---- PEHLE controls ko LIVE banao, phir data load karo ----
     Pehle ye ULTA tha: saare await (departments/summary + inverters +
     report/tags) ke BAAD hi neeche wale event-listeners attach hote the.
     /api/report/tags 0.5s - 12s leta tha (poori data_log table scan), to
     itni der tak Reports page ka har control (Scope select, Inverters /
     Tags buttons, Period, Export) "dead" rehta tha -> dropdown hang.
     Ab turant kaam karte hain; data aate hi list bhar jati hai. */
  if(!reportsInit){
    reportsInit=true;
    const upd=()=>{ const p=$("rpPeriod").value;
      $("rpMonthWrap").style.display = p==="daily"?"":"none";
      $("rpYearWrap").style.display = p==="monthly"?"":"none"; };
    $("rpPeriod").addEventListener("change",upd); upd();

    $("rpInvsBtn").addEventListener("click",()=>msToggle("rpInvsPanel","rpInvsBtn"));
    $("rpTagsBtn").addEventListener("click",()=>msToggle("rpTagsPanel","rpTagsBtn"));
    document.addEventListener("click",(e)=>{                 // bahar click -> band
      if(!e.target.closest(".ms") && !e.target.closest(".ms-panel"))
        document.querySelectorAll(".ms-panel").forEach(p=>p.classList.add("hidden"));
    });
    // open panel ko uske button ke saath dobara position karo (band mat karo)
    const rp=()=>{
      const map=[["rpInvsPanel","rpInvsBtn"],["rpTagsPanel","rpTagsBtn"]];
      map.forEach(([pid,bid])=>{ const pn=$(pid); if(pn && !pn.classList.contains("hidden")) msPlace(pn,$(bid)); });
    };
    let rpScrollRaf=null;
    window.addEventListener("resize",rp);
    window.addEventListener("scroll",(e)=>{
      // Sasta check PEHLE (dono panel band hon to yehi 99% waqt hota hai) —
      // pehle ye e.target.closest() (DOM-tree walk) se shuru hota tha, jo
      // panels band hone par bhi HAR scroll event par chalta — poore page
      // par scroll lag/hang ka ek hissa yehi tha (Reports page par).
      const invOpen=$("rpInvsPanel") && !$("rpInvsPanel").classList.contains("hidden");
      const tagOpen=$("rpTagsPanel") && !$("rpTagsPanel").classList.contains("hidden");
      if(!invOpen && !tagOpen) return;
      if(e.target && e.target.closest && e.target.closest(".ms-panel")) return;
      if(rpScrollRaf) return;               // ek frame me sirf EK dafa (throttle)
      rpScrollRaf=requestAnimationFrame(()=>{ rp(); rpScrollRaf=null; });
    }, true);
    $("rpScope").addEventListener("change",async()=>{
      rpSelInvs.clear(); rpSelTags.clear();      // naye scope ke SAARE inverters/tags default
      rpRenderInvs(); await rpLoadTags();
    });
    // 🏭 Reports page ka plant dropdown = wahi selection jo header me hai
    on("rpPlant","change",()=>setSelPlant($("rpPlant").value));

    $("rpXlsx").addEventListener("click",()=>{
      const p=$("rpPeriod").value;
      const params=new URLSearchParams({scope:$("rpScope").value, period:p, format:"xlsx"});
      if(p==="daily") params.set("month",$("rpMonth").value);
      else if(p==="monthly") params.set("year",$("rpYear").value);
      if(rpSelInvs.size) params.set("invs", Array.from(rpSelInvs).join(","));   // khali = sab
      if(rpSelTags.size) params.set("tags", rpTagList.filter(t=>rpSelTags.has(t.key)).map(t=>t.key).join(","));
      dl("/api/report?"+params.toString());
    });
  }

  try{
    const dep=await getJSON("/api/departments/summary");
    const invs=await getJSON("/api/inverters");
    let scopeHtml=`<option value="plant">All plant</option>`;
    dep.departments.forEach(d=> scopeHtml+=`<option value="dept:${encodeURIComponent(d.department)}">Dept · ${d.department}</option>`);
    const list=(invs.inverters||invs); rpAllInvs=list;
    list.forEach(i=>{ if((i.device_type||"inverter")==="inverter") scopeHtml+=`<option value="inv:${i.id}">Inverter · ${i.name}</option>`; });
    list.forEach(i=>{ if((i.device_type||"inverter")==="weather") scopeHtml+=`<option value="inv:${i.id}">Weather · ${i.name}</option>`; });
    const prev=$("rpScope").value;
    $("rpScope").innerHTML=scopeHtml;
    if(prev) $("rpScope").value=prev;
    fillRpPlant();                              // 🏭 plant options taza
    rpRenderInvs(); await rpLoadTags();
    const now=new Date();
    if(!$("rpMonth").value) $("rpMonth").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    $("rpYear").innerHTML=Array.from({length:10},(_,i)=>2026+i).map(x=>`<option value="${x}" ${x===now.getFullYear()?'selected':''}>${x}</option>`).join("");
  }catch(e){ console.error(e); }
}

/* ================= Connectivity (Scheduled reports + Email) =================
   WhatsApp bhejne wala poora hissa (QR, bridge status, numbers, auto-start)
   nikal diya gaya hai — wo ek ghair-sarkari Node library par chalta tha.
   Ab reports sirf email par jati hain. */
let connInit=false;
let wfAllInvs=[];   // saare inverters (report jobs ke filters ke liye)

let _connLoading=false;
async function loadConnectivity(){
  if(_connLoading) return;              // ek waqt me ek hi load (warna cards reset ho jate the)
  _connLoading=true;
  try{ await _loadConnectivity(); } finally{ _connLoading=false; }
}
async function _loadConnectivity(){
  // 1) Departments + inverters (scope/inverters dropdowns ke liye)
  const devs=await ensureFilterData(true);          // hamesha taza list
  if(!devs.length) console.warn("connectivity: no devices returned for filters");

  // 2) Scheduled reports (multiple)
  await jbLoad();

  // 3) Email config (error aaye to baaki mutasir na ho)
  try{ await emLoad(); }catch(e){ console.error("email config:",e); }

  if(!connInit){
    connInit=true;
    on("emSave","click",emSave);
    on("emTest","click",emTest);
    // scheduled reports (multiple)
    on("jbAdd","click",jbAddNew);
    on("jbSaveAll","click",jbSaveAll);
    document.addEventListener("click",(e)=>{
      if(!e.target.closest(".ms")&&!e.target.closest(".ms-panel"))
        document.querySelectorAll("#view-connectivity .ms-panel").forEach(p=>p.classList.add("hidden"));
    });
  }
}

/* ---- Scheduled reports (multiple), each with its own filters + recipients ---- */
let jbJobs=[], jbLoaded=false, jbScopeHtml=`<option value="plant">All plant</option>`;
let _filterDataPromise=null;

/* Departments + inverters ek dafa laao. Har jagah isi ka intezar karte hain, is
   liye order ka koi masla nahi — cards kab bhi banein, options mojood honge. */
function ensureFilterData(force){
  if(force) _filterDataPromise=null;
  if(!_filterDataPromise){
    _filterDataPromise=(async()=>{
      // 🏭 FILTER KE BAGAIR: har job ka apna plant hota hai — header wale
      // selection se list chhoti nahi honi chahiye (warna doosre plant ka
      // job banate hi inverters/tags gayab ho jaate).
      const dep=await getJSON("/api/departments/summary", true);
      const invs=await getJSON("/api/inverters", true);
      const list=(invs.inverters||invs||[]);
      wfAllInvs=list;
      let html=`<option value="plant">All plant</option>`;
      (dep.departments||[]).forEach(d=>html+=`<option value="dept:${encodeURIComponent(d.department)}">Dept · ${d.department}</option>`);
      list.forEach(i=>{ if((i.device_type||"inverter")==="inverter") html+=`<option value="inv:${i.id}">Inverter · ${i.name}</option>`; });
      list.forEach(i=>{ if((i.device_type||"inverter")==="weather") html+=`<option value="inv:${i.id}">Weather · ${i.name}</option>`; });
      jbScopeHtml=html;
      return list;
    })().catch(e=>{ console.error("filter data:",e); _filterDataPromise=null; return []; });
  }
  return _filterDataPromise;
}

function jbScopeInvs(scope, plant){
  let list=wfAllInvs.slice();
  if(plant) list=list.filter(i=>(((i.plant||"HUB Plant")+"").trim())===plant);   // 🏭
  if(scope.startsWith("dept:")){ const d=decodeURIComponent(scope.slice(5)); list=list.filter(i=>(i.department||"")===d); }
  else if(scope.startsWith("inv:")){ const id=parseInt(scope.slice(4)); list=list.filter(i=>i.id===id); }
  return list;
}
function jbCard(j,idx){
  const p=`jb${idx}_`;
  return `<div class="surface rounded-lg p-4" style="background:var(--surface-2)" data-jb="${idx}">
    <div class="grid grid-cols-1 md:grid-cols-6 gap-3 text-sm">
      <label>Report name
        <input autocomplete="off" id="${p}name" class="w-full mt-1" placeholder="Daily report" value="${(j.name||"").replace(/"/g,"&quot;")}"/>
      </label>
      <label class="flex items-end gap-2 pb-2">
        <input type="checkbox" id="${p}en" style="width:auto" ${j.enabled?"checked":""}/> Enabled
      </label>
      <label>Time (daily)
        <input autocomplete="off" id="${p}time" type="time" class="w-full mt-1" value="${j.time||"18:00"}"/>
      </label>
      <label>Scope
        <select id="${p}scope" class="w-full mt-1">${jbScopeHtml}</select>
      </label>
      <label>Plant <span style="color:var(--text-dim)">(email ke liye)</span>
        <select id="${p}plant" class="w-full mt-1">${plantSelectHtml(j.plant||"")}</select>
      </label>
      <div>Inverters
        <div class="ms">
          <button type="button" class="ms-btn mt-1" id="${p}invsBtn"><span id="${p}invsLabel">All inverters</span><span class="ms-caret">▾</span></button>
          <div class="ms-panel hidden" id="${p}invsPanel"></div>
        </div>
      </div>
    </div>
    <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm mt-3">
      <div>Tags
        <div class="ms">
          <button type="button" class="ms-btn mt-1" id="${p}tagsBtn"><span id="${p}tagsLabel">Default (Energy)</span><span class="ms-caret">▾</span></button>
          <div class="ms-panel hidden" id="${p}tagsPanel"></div>
        </div>
      </div>
      <label class="md:col-span-2">Email recipients <span style="color:var(--text-dim)">(blank = default list)</span>
        <input autocomplete="off" id="${p}em" class="w-full mt-1" placeholder="a@x.com, b@y.com" value="${(j.email_to||[]).join(", ")}"/>
      </label>
    </div>
    <div class="mt-3 text-sm flex items-center gap-4 flex-wrap">
      <span style="color:var(--text-dim)">Format:</span>
      <span class="font-medium">Excel (export)</span>
      <button class="btn ml-auto" id="${p}send">Send now</button>
      <button class="btn btn-danger" id="${p}del">Delete</button>
      <span id="${p}msg" class="text-xs"></span>
    </div>
  </div>`;
}
function jbRender(){
  const box=$("jbList"); if(!box) return;
  if(!jbJobs.length){
    box.innerHTML=`<div class="text-sm" style="color:var(--text-dim)">No reports yet — click “+ Add report”.</div>`;
    return;
  }
  box.innerHTML=jbJobs.map((j,i)=>jbCard(j,i)).join("");
  jbJobs.forEach((j,i)=>jbWire(j,i));
}
async function jbWire(j,i){
  const p=`jb${i}_`;
  // pehle yaqeeni banao ke departments/inverters aa chuke hain
  let devs=await ensureFilterData();
  const sc=$(p+"scope");
  if(sc){
    // agar options abhi tak nahi bane (pehli koshish nakaam), ek dafa phir try karo
    if((!devs || !devs.length) && jbScopeHtml.indexOf("dept:")<0 && jbScopeHtml.indexOf("inv:")<0){
      devs=await ensureFilterData(true);
    }
    if(sc.options.length<=1 && jbScopeHtml) sc.innerHTML=jbScopeHtml;   // options ab bharo
    if([...sc.options].some(o=>o.value===j.scope)) sc.value=j.scope;
    sc.addEventListener("change",async()=>{ j.scope=sc.value; j._invs.clear(); j._tags.clear();
      jbRenderInvs(j,i); await jbLoadTags(j,i); });
  }
  const pl=$(p+"plant");                        // 🏭 is job ka apna plant
  if(pl){
    if(plantChoices.length) pl.innerHTML=plantSelectHtml(j.plant||"");
    pl.value=j.plant||"";
    // Header wala rule: single-plant user ke liye dropdown bekar hai.
    const plbl=pl.closest("label");
    if(plbl) plbl.style.display = plantChoices.length>1 ? "" : "none";
    pl.addEventListener("change",()=>{ j.plant=pl.value||"";
      jbRenderInvs(j,i); jbLoadTags(j,i); });
  }
  const warn=$("jbDataMsg");
  if(warn) warn.textContent=(devs && devs.length)?"":
    "⚠ Could not load the device list — Scope/Inverters/Tags will stay empty. Reload the page (Ctrl+Shift+R).";
  on(p+"invsBtn","click",()=>msToggle(p+"invsPanel",p+"invsBtn"));
  on(p+"tagsBtn","click",()=>msToggle(p+"tagsPanel",p+"tagsBtn"));
  const em=$(p+"em");
  if(em){
    // Jaise hi email badle, in-memory job bhi update + thodi der baad auto-save
    em.addEventListener("input",()=>{ j.email_to=splitEmails(em.value); });
    em.addEventListener("change",()=>{
      j.email_to=splitEmails(em.value);
      clearTimeout(jbEmailSaveTimer);
      jbEmailSaveTimer=setTimeout(()=>jbSaveAll(), 700);
    });
  }
  on(p+"send","click",()=>jbSendNow(i));
  on(p+"del","click",async()=>{
    if(!confirm("Delete this report?")) return;
    jbJobs.splice(i,1);
    jbRender();
    try{ await jbSaveAll(); }catch(e){ toast(e.message||"Delete failed","err"); }
  });
  jbRenderInvs(j,i); jbLoadTags(j,i);
}
function jbRenderInvs(j,i){
  const p=`jb${i}_`;
  const list=jbScopeInvs(j.scope||"plant", j.plant||""); const ids=new Set(list.map(x=>String(x.id)));
  [...j._invs].forEach(v=>{ if(!ids.has(v)) j._invs.delete(v); });
  const byDept={}; list.forEach(x=>{ (byDept[x.department||"—"]=byDept[x.department||"—"]||[]).push(x); });
  // tarteeb list order me (dept_order) — alphabetical mat todo
  const groups=Object.keys(byDept).map(d=>({label:d, items:byDept[d].map(x=>({
    value:x.id, label:x.name+((x.device_type||"inverter")==="weather"?" (weather)":"")}))}));
  msPanel(p+"invsPanel", groups, j._invs, ()=>{ jbInvsLabel(j,i); jbLoadTags(j,i); });
  jbInvsLabel(j,i);
}
function jbInvsLabel(j,i){
  const list=jbScopeInvs(j.scope||"plant", j.plant||"");
  msLabel(`jb${i}_invsLabel`, j._invs, list.length, "All inverters",
          (id)=>{ const x=wfAllInvs.find(y=>String(y.id)===id); return x?x.name:"1 selected"; });
}
async function jbLoadTags(j,i){
  const p=`jb${i}_`;
  const params=new URLSearchParams({scope:j.scope||"plant"});
  if(j.plant) params.set("plant", j.plant);            // 🏭
  if(j._invs.size) params.set("invs",[...j._invs].join(","));
  try{
    const d=await getJSON("/api/report/tags?"+params.toString());
    j._tagList=d.tags||[];
    const keys=new Set(j._tagList.map(t=>t.key));
    [...j._tags].forEach(k=>{ if(!keys.has(k)) j._tags.delete(k); });
    msPanel(p+"tagsPanel", [{label:"", items:j._tagList.map(t=>({value:t.key,label:t.label}))}],
            j._tags, ()=>jbTagsLabel(j,i));
    jbTagsLabel(j,i);
  }catch(e){ console.error("job tags:",e); }
}
function jbTagsLabel(j,i){
  const el=$(`jb${i}_tagsLabel`); if(!el) return;
  const n=j._tags.size;
  el.textContent = n===0?"Default (Energy)":(n===1?
    ((j._tagList.find(t=>t.key===[...j._tags][0])||{}).label||"1 tag"):`${n} tags`);
}
/* card ke inputs se job object banao */

/* Email addresses: comma, semicolon, newline ya space - koi bhi separator chalega */
function splitEmails(s){
  return String(s||"").split(/[,;\n\s]+/).map(x=>x.trim().replace(/^<|>$/g,"")).filter(x=>x.includes("@"));
}
let jbEmailSaveTimer=null;
function jbCollect(i){
  const p=`jb${i}_`, j=jbJobs[i];
  const formats=["xlsx"];   // 🏭 patch18 — email sirf Excel export (PDF khatam)
  const split=splitEmails;
  return {
    id:j.id||"", name:($(p+"name")&&$(p+"name").value)||"Report",
    enabled:!!($(p+"en")&&$(p+"en").checked),
    time:($(p+"time")&&$(p+"time").value)||"18:00",
    scope:($(p+"scope")&&$(p+"scope").value)||"plant",
    plant:($(p+"plant")&&$(p+"plant").value)||"",
    invs:[...j._invs], tags:j._tagList.filter(t=>j._tags.has(t.key)).map(t=>t.key),
    formats:["xlsx"],   // 🏭 patch18
    channels:["email"],
    email_to:split($(p+"em")&&$(p+"em").value),
    last_sent:j.last_sent||"",
  };
}
async function jbSaveAll(){
  const jobs=jbJobs.map((_,i)=>jbCollect(i));
  try{
    const r=await send("/api/reports/jobs","POST",{jobs});
    jbSetJobs(r.jobs||[]); jbLoaded=true; jbRender();
    $("jbMsg").textContent="✅ Saved";
  }catch(e){ $("jbMsg").textContent="❌ "+e.message; }
}
async function jbSendNow(i){
  const p=`jb${i}_`, msg=$(p+"msg");
  if(msg) msg.textContent="Sending…";
  try{
    const r=await send("/api/reports/jobs/send-now","POST",{job:jbCollect(i)});
    if(r.ok){
      if(msg) msg.textContent="✅ Email sent";
    }else{
      const err=(r.channels&&(r.channels.email||{}).error)||r.error||"failed";
      if(msg) msg.textContent="❌ "+err;
    }
  }catch(e){ if(msg) msg.textContent="❌ "+e.message; }
}
function jbSetJobs(list){
  jbJobs=(list||[]).map(j=>Object.assign({},j,{
    _invs:new Set((j.invs||[]).map(String)),
    _tags:new Set(j.tags||[]),
    _tagList:[],
  }));
}
async function jbLoad(force){
  if(jbLoaded && !force) return;              // dobara load kar ke cards wipe na karo
  try{
    const d=await getJSON("/api/reports/jobs");
    jbSetJobs(d.jobs||[]); jbLoaded=true; jbRender();
  }catch(e){ console.error("jobs:",e); }
}
function jbAddNew(){
  jbJobs.push({id:"",name:"New report",enabled:false,time:"18:00",scope:"plant",plant:"",
    invs:[],tags:[],formats:["xlsx"],channels:["email"],email_to:[],
    _invs:new Set(),_tags:new Set(),_tagList:[]});
  jbRender();
}


/* ---- email (SMTP) ---- */
async function emLoad(){
  try{
    const st=await getJSON("/api/email/status");
    const b=$("emailState");
    b.textContent = st.enabled?(st.configured?"● On":"◔ Incomplete"):"○ Off";
    b.style.color = st.enabled&&st.configured?"var(--ok)":"var(--text-dim)";
    const cfg=(await getJSON("/api/email/config")).config||{};
    $("emEnabled").checked=!!cfg.enabled;
    $("emHost").value=cfg.host||""; $("emPort").value=cfg.port||587;
    $("emUser").value=cfg.user||""; $("emFrom").value=cfg.from_addr||"";
    $("emTls").checked=cfg.use_tls!==false;
    $("emRcpts").value=(cfg.recipients||[]).join(", ");
    const lr=st.last_result;
    const el=$("emLast");
    if(el) el.textContent = lr
      ? `\u2705 Last send OK \u00b7 ${lr.at||""} \u00b7 ${lr.count||0} recipient(s)`+
        (lr.recipients?` \u00b7 ${lr.recipients.join(", ")}`:"")+(lr.error?` \u00b7 ${lr.error}`:"")
      : "No email sent yet from this PC.";
    // password ***  -> khali chhodo (na badle to purana rahega)
    $("emPass").value="";
  }catch(e){}
}
async function emSave(){
  const body={enabled:$("emEnabled").checked, host:$("emHost").value.trim(),
    port:parseInt($("emPort").value||"587"), user:$("emUser").value.trim(),
    from_addr:$("emFrom").value.trim(), use_tls:$("emTls").checked,
    recipients:$("emRcpts").value};
  const pw=$("emPass").value; if(pw) body.password=pw;   // khali = purana rahe
  await send("/api/email/config","POST",body);
  $("emMsg").textContent="✅ Saved"; emLoad();
}
async function emTest(){
  $("emMsg").textContent="Sending test email…";
  const r=await send("/api/email/send-test","POST",{});
  $("emMsg").textContent=r.ok?"✅ Sent":("❌ "+(r.error||"fail"));
}

async function loadMe(){
  try{
    currentUser=await getJSON("/api/me");
    if(currentUser&&currentUser.username){
      $("userBadge").textContent=`${currentUser.username} · ${currentUser.role}`;
      const isAdmin=currentUser.role==="admin";
      // Roles ab sirf do hain: admin (sab kuch) aur viewer (read-only + jo
      // feature-perms alag se di gayi hon). "operator" hata diya gaya hai.
      const canConfig=isAdmin;
      const perms=currentUser.perms||[];
      const canDataEditor=isAdmin||perms.includes("data_editor");
      const canUserMgmt=isAdmin||perms.includes("user_mgmt");
      const canConnectivity=isAdmin||perms.includes("connectivity");
      // "setup" = naya feature perm: device add/edit/delete — par SIRF apne
      // assigned plant/department/inverter ke andar (backend scope check karta hai).
      const canSetup=isAdmin||perms.includes("setup");
      // Ye elements HTML me "perm-gated" ke saath CHHUPE hue aate hain; yahan
      // sirf ijazat-wale unhide hote hain. (Pehle style.display se chhupaya
      // jata tha, is liye jawab aane tak ~1 sec sab kuch nazar aata tha.)
      const gate=(id,allowed)=>{ const el=$(id); if(el) el.classList.toggle("perm-gated", !allowed); };
      gate("navUsers", canUserMgmt);
      gate("navDataEditor", canDataEditor);
      gate("navConnectivity", canConnectivity);
      gate("appearanceBtn", isAdmin);
      ["navModels","navLogging"].forEach(id=>gate(id, canConfig));
      gate("navSetup", canSetup);
      // Setup page ke ADMIN-only controls (backend par ye API sirf admin ke
      // liye hain) — setup-perm wale scoped user ko na dikhein:
      // "Delete all"/"Clear history" + poora Modbus tuning panel +
      // 🛡️ patch29: poora Modbus trace card (diagnostics sirf admin).
      ["clearInvBtn","clearDataBtn","modbusTuning","modbusTrace"].forEach(id=>{
        const el=$(id); if(el) el.classList.toggle("hidden", !isAdmin); });
      // 🔔 patch31 — ALARM function ka DOUBLE GATE: (1) global alarm switch ON
      // (2) user ko 'alarm' perm. Dono me se koi bhi band = user ko alarms ka
      // FUNCTION HI NA dikhe (admin ko hamesha dikhta hai — wahi ise ON karta hai).
      let _almOn=false;
      try{ _almOn=!!(await getJSON("/api/settings")).alarm_enabled; }catch(e){}
      window._alarmAllowed=isAdmin||(perms.includes("alarm")&&_almOn);
      gate("navAlarms", !!window._alarmAllowed);
      // 🔔 patch49 — dashboard tabs wale alarm buttons bhi same gate
      document.querySelectorAll(".dashAlarmBtn").forEach(b=>{
        b.classList.toggle("perm-gated", !window._alarmAllowed); });
      if($("navAlarmBadge") && !window._alarmAllowed) $("navAlarmBadge").classList.add("hidden");
      if($("roleNote")) $("roleNote").textContent = canConfig ? "" : "Viewer access: Dashboard, Departments & Reports";
      applyAdjustPerms();          // only admins may reorder/rename charts
      // viewers/non-holders cannot open config/admin/feature sections — bounce to dashboard
      const restricted = {setup:!canSetup, models:!canConfig, logging:!canConfig,
                          users:!canUserMgmt, connectivity:!canConnectivity,
                          alarms: !window._alarmAllowed};
      if(restricted[activeView]) navTo("dashboard");
    }
  }catch(e){ /* 401 already redirects */ }
}
document.addEventListener("DOMContentLoaded",init);

/* Early route: show the correct view shell immediately to avoid "dashboard/plant
   overview flash" on full-page navigation. Data loading still happens in init()->navTo(). */
(function earlyRoute(){
  const validViews=["dashboard","plant-overview","dashboard2","departments","setup","models","logging","reports","connectivity","users","alarms"];
  const pathView=(location.pathname.replace(/^\//,"").split("/")[0])||"plant-overview";
  const v = validViews.includes(pathView) ? pathView : "plant-overview";
  document.querySelectorAll(".view").forEach(s=>s.classList.remove("active"));
  const sec=document.getElementById("view-"+v); if(sec) sec.classList.add("active");
  const titles={dashboard:["Department Overview","Department-wise real-time generation across all departments"],
    "plant-overview":["Plant Overview","Whole-plant totals — power, efficiency & energy"],
    dashboard2:["Live Summary","Department & inverter live kW / efficiency"],
    departments:["Departments","Live status & realtime data, grouped by department"],
    setup:["Setup","Inverters & devices"], models:["Register Maps","Custom Modbus register maps (saved to Excel)"],
    logging:["Data Logging","Logging configuration (saved to Excel)"],
    alarms:["Alarms","Device events (connect / disconnect / enable / disable) + value limit alarms"],
    reports:["Reports","Professional reports — daily / monthly / yearly, PDF export"],
    connectivity:["Reports Email","Scheduled report delivery by email"],
    users:["User Management","Access control (saved to Excel)"]};
  const t=titles[v]||[v,""];
  const vt=document.getElementById("viewTitle"); if(vt) vt.textContent=t[0];
  const vs=document.getElementById("viewSub"); if(vs) vs.textContent=t[1];
  const navv=(v==="dashboard"||v==="dashboard2")?"plant-overview":v;
  document.querySelectorAll(".navlink").forEach(l=>l.classList.toggle("active",(l.dataset.view||"")===navv));
})();
