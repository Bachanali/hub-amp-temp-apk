/* HUB Amp-Temp — single department dashboard (opens in its own tab) */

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

/* Tooltip cursor ke daayein side (upar nahi) */
(function(){try{if(window.Chart&&Chart.Tooltip&&Chart.Tooltip.positioners){Chart.Tooltip.positioners.cursorSide=function(items,evt){if(evt&&evt.x!=null&&evt.y!=null){this.__sunLastEvt=evt;return{x:evt.x+2,y:evt.y,xAlign:"left",yAlign:"center"};}if(this.__sunLastEvt&&this.__sunLastEvt.x!=null){return{x:this.__sunLastEvt.x+2,y:this.__sunLastEvt.y,xAlign:"left",yAlign:"center"};}if(items&&items.length&&items[0].element){return{x:items[0].element.x,y:items[0].element.y,xAlign:"left",yAlign:"center"};}return false;};Chart.defaults.plugins=Chart.defaults.plugins||{};Chart.defaults.plugins.tooltip=Chart.defaults.plugins.tooltip||{};Chart.defaults.plugins.tooltip.position="cursorSide";Chart.defaults.plugins.tooltip.xAlign="left";Chart.defaults.plugins.tooltip.yAlign="center";Chart.defaults.plugins.tooltip.caretPadding=8;Chart.defaults.plugins.tooltip.animation=false;Chart.defaults.plugins.tooltip.titleColor="#111827";Chart.defaults.plugins.tooltip.bodyColor="#374151";Chart.defaults.plugins.tooltip.backgroundColor="#ffffff";if(window.__sunExternalTooltip){Chart.defaults.plugins.tooltip.enabled=false;Chart.defaults.plugins.tooltip.external=window.__sunExternalTooltip;}Chart.defaults.font.family="'IBM Plex Sans', system-ui, sans-serif";Chart.defaults.font.size=11;Chart.defaults.elements.line.tension=0.35;Chart.defaults.elements.line.borderCapStyle='round';Chart.defaults.elements.point.hoverRadius=4;Chart.defaults.elements.point.hitRadius=8;}}catch(e){}})();
const DEPT = new URLSearchParams(location.search).get("name") || "";
function $(id){ return document.getElementById(id); }
function cv(n){ return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function fmt(n,d=1){ return (n==null?0:n).toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d}); }
function fmtTime(iso){ try{ return new Date(iso).toLocaleString([], {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}); }catch{ return iso; } }
/* 🏭 Plant selector se aaya ?plant= — isi page ki saari API calls par lagao
   (link main.js se `&plant=...` ke saath aata hai). */
const _PLANT = new URLSearchParams(location.search).get("plant") || "";
function _wp(u){ if(!_PLANT || u.indexOf("/api/")<0 || /[?&]plant=/.test(u)) return u;
  return u+(u.indexOf("?")>=0?"&":"?")+"plant="+encodeURIComponent(_PLANT); }
async function getJSON(u){ const r=await fetch(_wp(u),{cache:"no-store"}); if(r.status===401){ location.href="/login"; throw new Error("auth"); } if(!r.ok) throw new Error(u+" "+r.status); return r.json(); }
const PALETTE=()=>["#f5a623","#38bdf8","#22c55e","#a855f7","#ef4444","#0ea5e9","#f97316","#10b981","#e879f9","#facc15","#fb7185","#4ade80"];
let COLOR_REG={}, COLOR_I=0;
function colorIdxFor(name){ if(!(name in COLOR_REG)){ COLOR_REG[name]=COLOR_I++; } return COLOR_REG[name]; }
/* 🎨 patch22 — index ke Appearance modal se save hue department colours */
let DEPT_COLORS={};
function colorFor(name){ if(DEPT_COLORS[name]) return DEPT_COLORS[name];
  const p=PALETTE(); return p[colorIdxFor(name)%p.length]; }

let tagCharts={}, dailyChart=null, monthlyChart=null, mpptChart=null;
// 🔔 patch65 — Strings chart hata diya; MPPT chart me metric + inverter filter.
let mpptMetric="voltage", mpptSel=null, mpptInverters=[];
// FIXED_TAGS neeche pehle se hi defined hai (waisi hi).

function applyTheme(){ document.documentElement.setAttribute("data-theme","light"); }  // light mode only
function applyRoleNav(){
  fetch("/api/me").then(r=>r.ok?r.json():null).then(me=>{
    if(!me||!me.role) return;
    // Sidebar footer: user badge + Logout (weather/main pages jaisa hi)
    const ub=document.getElementById("userBadge");
    if(ub) ub.textContent=`${me.username} · ${me.role}`;
    const lb=document.getElementById("logoutBtn");
    if(lb) lb.onclick=async()=>{try{await fetch("/api/logout",{method:"POST"});}catch(e){}window.location.href="/login";};
    const canConfig=me.role==="admin"||me.role==="operator";
    const perms=me.perms||[];
    const isAdmin=me.role==="admin";
    document.querySelectorAll(".nav-config").forEach(e=>{ e.classList.toggle("perm-gated", !canConfig); });
    const _p=me.perms||"";
    const _pl=Array.isArray(_p)?_p:String(_p).split(",").map(s=>s.trim());
    const canAlarm=isAdmin||_pl.includes("alarm");
    document.querySelectorAll(".nav-alarm").forEach(e=>{ e.classList.toggle("perm-gated", !canAlarm); });

    // Har admin-ish link apni ALAG permission se gate hoti hai (main.js/weather.js
    // wala hi usool) — warna, misal, sirf "connectivity" grant wale ko "User
    // Management" ka link bhi dikh jata (jise woh khol nahi sakta, 403 milta).
    const permFor={"/data-editor":"data_editor","/users":"user_mgmt","/connectivity":"connectivity"};
    document.querySelectorAll(".nav-admin").forEach(e=>{
      const need=permFor[e.getAttribute("href")];
      e.classList.toggle("perm-gated", !(isAdmin||(need&&perms.includes(need))));
    });
  }).catch(()=>{});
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

function rangeQuery(){
  const q=$("rangeQuick").value;
  if(q==="today"||!q) return "";
  if(q!=="custom") return `&hours=${q}`;
  const f=$("rangeFrom").value,t=$("rangeTo").value;
  if(!f||!t) return "";
  return `&from=${encodeURIComponent(new Date(f+"T00:00:00").toISOString())}&to=${encodeURIComponent(new Date(t+"T23:59:59").toISOString())}`;
}

/* ---------------- KPIs ---------------- */
let kpisBuilt=false, invChipsBuilt=false;
function buildKpiGrid(defs){
  $("kpis").innerHTML=defs.map(([k,kind])=>`<div class="surface rounded-xl p-5 kpi-click" data-kpi-kind="${kind}">
      <div class="kpi-label">${k}</div>
      <div class="mt-2 metric text-2xl font-semibold" id="kv-${kind}">—</div>
      <div class="mt-1 text-xs metric" id="ks-${kind}" style="color:var(--text-dim)"></div></div>`).join("");
  kpisBuilt=true;
}
function setKpi(kind,v,sub){
  const ve=$("kv-"+kind); if(ve) ve.textContent=v;
  const se=$("ks-"+kind); if(se) se.textContent=sub||"";
}
async function loadKPIs(){
  try{
    const s=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/summary`);
    $("hTitle").textContent=DEPT; document.title="HUB Amp-Temp · "+DEPT;
    $("hSub").textContent=`${s.online}/${s.total} online · nominal ${fmt(s.nominal_kw,0)} kW`;
    $("hUpdated").textContent="updated "+new Date(s.updated_at).toLocaleTimeString();
    const w=s.weather;
    const cards=[
      ["⚡ Active Power","power",`${fmt(s.power_kw)} kW`,""],
      ["🔋 Energy Today","energy",`${fmt(s.energy_today_kwh)} kWh`,"since midnight"],
      ["📈 Efficiency","eff",`${fmt(s.efficiency_pct)} %`,`of ${fmt(s.nominal_kw,0)} kW nominal`],
      ["📡 Online","online",`${s.online}/${s.total}`,`${s.offline} offline`],
      ["☀️ Weather","weather", w&&w.irradiance!=null?`${fmt(w.irradiance,0)} W/m²`:(w?"—":"—"),
        w?[w.amb_temp!=null?`${fmt(w.amb_temp,1)}°C`:null,w.humidity!=null?`${fmt(w.humidity,0)}% RH`:null,w.wind_speed!=null?`${fmt(w.wind_speed,1)} m/s`:null].filter(Boolean).join(" · ")||w.name:"no station"],
    ];
    // Poori grid pehle SIRF EK baar banti hai (canvas/DOM structure). Har 1s
    // refresh par sirf VALUES text update hote hain — pehle poora innerHTML
    // har second dobara ban raha tha (5 cards ki poori subtree destroy+
    // recreate), jo scroll ke waqt lag/hang ka ek bada hissa tha.
    if(!kpisBuilt) buildKpiGrid(cards.map(([k,kind])=>[k,kind]));
    cards.forEach(([k,kind,v,sub])=>setKpi(kind,v,sub));
    // inverter quick links — chips bhi SIRF EK baar banti hain, phir sirf
    // status-dot ka rang update hota hai (list khud shayad hi kabhi badle).
    const il=$("invLinks");
    if(il && s.inverters){
      const color=(st)=>st==='Normal'?'var(--ok)':st==='Warning'?'var(--warn)':'var(--offline)';
      if(!invChipsBuilt || il.querySelectorAll(".invchip").length!==s.inverters.length){
        il.innerHTML=`<span class="text-xs" style="color:var(--text-dim)">Inverters:</span>`+
          s.inverters.map(i=>`<span class="invchip" data-iid="${i.id}"><span class="statusdot" style="background:${color(i.status)}"></span>${i.name}</span>`).join("");
        il.querySelectorAll(".invchip").forEach(ch=>ch.addEventListener("click",()=>{ window.location.href=`/inverter?id=${ch.dataset.iid}`; }));
        invChipsBuilt=true;
      } else {
        s.inverters.forEach(i=>{
          const dot=il.querySelector(`.invchip[data-iid="${i.id}"] .statusdot`);
          if(dot) dot.style.background=color(i.status);
        });
      }
    }
  }catch(e){ console.error(e); }
}

/* ---------------- tag charts (fixed set) ---------------- */
function prettyTag(t){
  // (Currently unused on this page, kept in sync with inverter.js's version.)
  if (!t) return t;
  return t.replace(/_/g," ").trim().split(/\s+/).map(w=>{
    const up = w.toUpperCase();
    if (up==="DC" || up==="AC") return up;
    if (up==="KWH") return "kWh";
    if (/^l\d+$/i.test(w)) return "L"+w.slice(1);
    return w.charAt(0).toUpperCase()+w.slice(1).toLowerCase();
  }).join(" ");
}
// Fixed charts requested: Active Power, DC Voltage, Temperature, Total kWh, + Strings.
const FIXED_TAGS=[["ac_power","Active Power"],["temperature","Temperature"],["frequency","Frequency (Hz)"]];
let stringInverters=[], stringSel=null;

async function loadTags(){
  try{ const d=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/strings`); mpptInverters=d.inverters||[]; }catch(e){ mpptInverters=[]; }
  // 🔔 patch71 — 'All' nahi: sirf individual inverter, default pehla.
  if(!mpptInverters.some(i=>String(i.id)===String(mpptSel)))
    mpptSel=mpptInverters.length?mpptInverters[0].id:null;
  buildTagChartsGrid();      // canvas/buttons -- SIRF EK baar
  refreshTagCharts();        // chart data -- ye periodic refresh bhi bulata hai
}
function dl(url){ const a=document.createElement("a"); a.href=url; a.rel="noopener"; document.body.appendChild(a); a.click(); a.remove(); }
// Chart ko har refresh par destroy+recreate karna MEHNGA hai (naya canvas
// context, poora layout/paint dobara) — is se scroll karte waqt page hang/lag
// hota tha (JS thread busy). Chart.js ka .update() isi maqsad ke liye hai.
function upsertChart(existing, canvasId, cfg){
  const canvas=$(canvasId);
  if(!canvas) return existing||null;
  if(existing && existing.canvas===canvas){
    existing.data=cfg.data;
    existing.options=cfg.options;
    existing.update("none");
    return existing;
  }
  if(existing){ try{existing.destroy();}catch(e){} }
  return new Chart(canvas, cfg);
}
function buildTagChartsGrid(){
  const box=$("tagCharts");
  // 🔔 patch65 — Strings chart hata diya. MPPT chart: metric + inverter filters.
  // 🔔 patch71 — All option hata diya; single inverter select karo.
  const invOpts=mpptInverters.map(i=>`<option value="${i.id}" ${String(mpptSel)===String(i.id)?"selected":""}>${i.name}</option>`).join("");
  let html=`<div class="surface rounded-lg p-3">
      <div class="flex flex-wrap items-center gap-2 mb-2">
        <div class="text-sm font-semibold">MPPT / Strings</div>
        <select id="mpptMetric" class="metric" style="font-size:.72rem">
          <option value="voltage" ${mpptMetric==="voltage"?"selected":""}>MPPT Voltage</option>
          <option value="current" ${mpptMetric==="current"?"selected":""}>MPPT Current</option>
          <option value="string_voltage" ${mpptMetric==="string_voltage"?"selected":""}>String Voltage</option>
          <option value="string_current" ${mpptMetric==="string_current"?"selected":""}>String Current</option></select>
        <select id="mpptInv" class="metric" style="font-size:.72rem">${invOpts}</select>
        <button class="btn xbtn" data-x="mppt" style="margin-left:auto;padding:.15rem .5rem;font-size:.7rem">⬇ Excel</button>
      </div>
      <div class="h-56"><canvas id="tc_mppt"></canvas></div></div>`;
  html+=FIXED_TAGS.map(([t,label])=>`<div class="surface rounded-lg p-3">
      <div class="flex items-center gap-2 mb-2"><div class="text-sm font-semibold">${label}</div>
        <button class="btn xbtn" data-x="tag" data-tag="${t}" style="margin-left:auto;padding:.15rem .5rem;font-size:.7rem">⬇ Excel</button></div>
      <div class="h-56"><canvas id="tc_${t}"></canvas></div></div>`).join("");
  box.innerHTML=html;
  $("mpptMetric").addEventListener("change",e=>{ mpptMetric=e.target.value; drawMppt(); });
  $("mpptInv").addEventListener("change",e=>{ mpptSel=e.target.value; drawMppt(); });
  box.querySelectorAll(".xbtn").forEach(b=>b.addEventListener("click",()=>{
    if(b.dataset.x==="mppt") dl(`/api/department/${encodeURIComponent(DEPT)}/mppt?metric=${mpptMetric}&inverter=${encodeURIComponent(mpptSel||"all")}${rangeQuery()}&format=xlsx`);
    else dl(`/api/department/${encodeURIComponent(DEPT)}/series?tag=${encodeURIComponent(b.dataset.tag)}${rangeQuery()}&format=xlsx`);
  }));
}
function refreshTagCharts(){
  drawMppt();
  FIXED_TAGS.forEach(([t])=>drawTag(t));
}
// Purana naam kisi aur jagah reh gaya ho to bhi kaam kare (poora rebuild).
function renderTagCharts(){ buildTagChartsGrid(); refreshTagCharts(); }
/* ---- professional chart styling (same look as the overview page) ---- */
function proTooltip(){
  const o = { backgroundColor:"#ffffff", titleColor:"#111827", bodyColor:"#374151",
    borderColor:cv("--border"), borderWidth:1, cornerRadius:8, padding:10, boxPadding:6,
    usePointStyle:true, titleFont:{weight:"600",size:12},
    bodyFont:{family:"'IBM Plex Mono',monospace",size:11},
    position:"cursorSide", xAlign:"left", yAlign:"center",
    caretPadding:8, animation:false };
  if(window.__sunExternalTooltip){
    o.enabled = false;
    o.external = window.__sunExternalTooltip;
  }
  return o;
}
function proLegend(){
  return { labels:{ color:cv("--text"), usePointStyle:true, pointStyle:"circle",
    boxWidth:8, boxHeight:8, padding:14, font:{size:11} } };
}
function proScales(unit, extra){
  const tc=cv("--text-dim"), grid=cv("--grid");
  // 🔔 patch94 — desktop/landscape EXACT original; portrait plugin handle karta hai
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
function fillGradient(color){
  return (ctx)=>{ const ch=ctx.chart, a=ch.chartArea; if(!a) return color+"22";
    const g=ch.ctx.createLinearGradient(0,a.top,0,a.bottom);
    g.addColorStop(0,color+"3a"); g.addColorStop(1,color+"00"); return g; };
}

async function drawTag(tag){
  try{
    const d=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/series?tag=${encodeURIComponent(tag)}${rangeQuery()}`);
    const labels=d.labels.map(fmtTime), pal=PALETTE();
    const single = d.datasets.length===1;
    const ds=d.datasets.map((s)=>({label:s.label,data:s.data,borderColor:colorFor(s.label),
      backgroundColor: single ? fillGradient(colorFor(s.label)) : "transparent",
      borderWidth:2,tension:.35,fill:single,pointRadius:0,pointHoverRadius:4,spanGaps:true}));
    const scales=proScales("");
    const ov=d.overlay||d.irradiance, ovLabel=d.overlay_label||"Irradiance", ovColor= ovLabel==="Amb Temp"?"#ef4444":cv("--gold")||"#f5a623";
    if(ov && ov.some(v=>v!=null)){
      ds.push({label:ovLabel,data:ov,yAxisID:"irr",borderColor:ovColor,borderWidth:1.5,borderDash:[5,4],fill:false,tension:.35,pointRadius:0,spanGaps:true});
      scales.irr={position:"right",ticks:{color:ovColor,padding:8,maxTicksLimit:6},grid:{display:false},border:{display:false},beginAtZero:true};
    }
    tagCharts[tag]=upsertChart(tagCharts[tag], "tc_"+tag, {type:"line",data:{labels,datasets:ds},
      options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
        layout:{padding:{top:6,right:10,bottom:0,left:2}},
        plugins:{legend:proLegend(),tooltip:proTooltip()},scales}});
  }catch(e){ console.error(e); }
}
// 🔔 patch65 — MPPT/Strings chart: metric + inverter filter.
async function drawMppt(){
  try{
    const q=`?metric=${encodeURIComponent(mpptMetric)}&inverter=${encodeURIComponent(mpptSel||"all")}${rangeQuery()}`;
    const d=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/mppt${q}`);
    const labels=d.labels.map(fmtTime);
    const unit=mpptMetric.endsWith("current")?"A":"V";
    const ds=d.datasets.map((s)=>({label:s.label,data:s.data,borderColor:colorFor(s.label),
      backgroundColor:"transparent",borderWidth:1.8,tension:.35,fill:false,pointRadius:0,pointHoverRadius:4,spanGaps:true}));
    mpptChart=upsertChart(mpptChart, "tc_mppt", {type:"line",data:{labels,datasets:ds},
      options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
        layout:{padding:{top:6,right:10,bottom:0,left:2}},
        plugins:{legend:proLegend(),tooltip:proTooltip()},
        scales:proScales(unit)}});
  }catch(e){ console.error(e); }
}

/* ---------------- energy bars (stacked per inverter) ---------------- */
function stackedBar(canvasId,labels,datasets,existing){
  const pal=PALETTE();
  const ds=datasets.map((s)=>({label:s.label,data:s.data,backgroundColor:colorFor(s.label),stack:"kwh",borderRadius:3,maxBarThickness:34}));
  const sc=proScales("",{x:{stacked:true,ticks:{color:cv("--text-dim"),padding:8,
    autoSkip:false,minRotation:0,maxRotation:90,font:{size:9}},grid:{display:false},border:{display:false}}});
  sc.y.stacked=true;
  return upsertChart(existing, canvasId, {type:"bar",data:{labels,datasets:ds},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      layout:{padding:{top:6,right:8,bottom:0,left:2}},
      plugins:{legend:proLegend(),
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${c.dataset.label}: ${fmt(c.parsed.y)} kWh`
        }})},
      scales:sc}});
}
async function loadDaily(){
  const d=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/energy?period=daily&month=${$("month").value}`);
  $("dailyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
  dailyChart=stackedBar("dailyChart", d.labels.map(l=>l.slice(8)), d.datasets, dailyChart);
}
async function loadMonthly(){
  const d=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/energy?period=monthly&year=${$("year").value}`);
  $("monthlyTotal").textContent=`total ${fmt(d.total_kwh)} kWh`;
  const MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  monthlyChart=stackedBar("monthlyChart", d.labels.map(l=>MN[parseInt(l.slice(5,7))-1]||l), d.datasets, monthlyChart);
}

/* ---------------- boot ---------------- */
let donutPowerChart=null, donutEffChart=null;
/* Har donut ka apna request-sequence: agar 2 fetch overlap hon (filter
   jaldi badalne ya interval+user event sath chalne par) to SIRF latest
   response chart par lagta hai — warna purani response nayi ko overwrite
   kar deti thi (filter kabhi lagta, kabhi nahi). */
const _donutSeq={dpw:0,deff:0};
function donutPeriodUI(key){
  const p=$(key+"Period").value;
  $(key+"Date").classList.toggle("hidden", p!=="daily");
  $(key+"Month").classList.toggle("hidden", p!=="monthly");
  $(key+"Year").classList.toggle("hidden", p!=="yearly");
}
function donutParams(key){
  const p=$(key+"Period").value;
  const params=new URLSearchParams({metric: key==="dpw"?"power":"eff", period:p});
  if(p==="daily") params.set("date",$(key+"Date").value);
  else if(p==="monthly") params.set("month",$(key+"Month").value);
  else if(p==="yearly") params.set("year",$(key+"Year").value);
  return params;
}
async function drawDonut(key){
  const seq=++_donutSeq[key];
  try{
    const d=await getJSON(`/api/department/${encodeURIComponent(DEPT)}/maxdonut?`+donutParams(key).toString());
    if(seq!==_donutSeq[key]) return;   // stale — nayi request already chal rahi hai
    const labels=d.data.map(x=>x.name), vals=d.data.map(x=>x.value);
    const canvasId=key==="dpw"?"donutPower":"donutEff";
    const cur=key==="dpw"?donutPowerChart:donutEffChart;
    const ch=upsertChart(cur, canvasId, {type:"doughnut",
      plugins: window.ChartDataLabels ? [window.ChartDataLabels] : [],
      data:{labels,datasets:[{data:vals,backgroundColor:labels.map(l=>colorFor(l)),borderWidth:1,borderColor:cv("--surface")}]},
      options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{
        legend:{position:"right",labels:{color:cv("--text"),usePointStyle:true,pointStyle:"circle",boxWidth:8,boxHeight:8,padding:12,font:{size:11}}},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?items[0].label:"",
          label:(c)=>`${fmt(c.parsed,1)} ${d.unit}`
        }}),
        datalabels:{color:"#0b1220",font:{size:(window.matchMedia&&window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<600)?9:14,weight:"800"},
          formatter:(v)=> v? fmt(v,1):"" }
      }}});
    if(key==="dpw") donutPowerChart=ch; else donutEffChart=ch;
  }catch(e){ console.error(e); }
}

async function init(){
  // 🧹 patch24 — bare /department (bina ?name=) par 404 spam nahi: seedha
  // sidebar wali Departments page par bhej do (inverter page jaisa hi guard).
  if(!DEPT){ location.replace("/departments"); return; }
  // 🎨 patch22 — saved colours pehle laao, uske BAAD charts banen
  try{ const t=await getJSON("/api/theme"); DEPT_COLORS=(t&&t.dept_colors)||{}; }catch(e){}
  applyTheme();
  wireNavToggle();
  applyRoleNav();
  const now=new Date();
  $("month").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const y=now.getFullYear(); $("year").innerHTML=Array.from({length:10},(_,i)=>2026+i).map(x=>`<option value="${x}" ${x===y?'selected':''}>${x}</option>`).join("");
  $("rangeQuick").addEventListener("change",()=>{
    const custom=$("rangeQuick").value==="custom";
    ["rangeFrom","rangeTo","rangeApply"].forEach(id=>$(id).classList.toggle("hidden",!custom));
    if(!custom) refreshTagCharts();
  });
  $("rangeApply").addEventListener("click",refreshTagCharts);
  $("month").addEventListener("change",loadDaily);
  $("year").addEventListener("change",loadMonthly);
  $("dailyExport").addEventListener("click",()=>dl(`/api/department/${encodeURIComponent(DEPT)}/energy?period=daily&month=${$("month").value}&format=xlsx`));
  $("monthlyExport").addEventListener("click",()=>dl(`/api/department/${encodeURIComponent(DEPT)}/energy?period=monthly&year=${$("year").value}&format=xlsx`));

  // donuts (max power / max efficiency)
  const yearOpts=Array.from({length:10},(_,i)=>2026+i).map(x=>`<option value="${x}" ${x===y?'selected':''}>${x}</option>`).join("");
  ["dpw","deff"].forEach(key=>{
    $(key+"Date").value=now.toISOString().slice(0,10);
    $(key+"Month").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    $(key+"Year").innerHTML=yearOpts;
    $(key+"Period").addEventListener("change",()=>{ donutPeriodUI(key); drawDonut(key); });
    [key+"Date",key+"Month",key+"Year"].forEach(id=>$(id).addEventListener("change",()=>drawDonut(key)));
    $(key+"Export").addEventListener("click",()=>{ const p=donutParams(key); p.set("format","xlsx");
      dl(`/api/department/${encodeURIComponent(DEPT)}/maxdonut?`+p.toString()); });
  });

  loadKPIs(); loadTags(); loadDaily(); loadMonthly(); drawDonut("dpw"); drawDonut("deff");
  setInterval(loadKPIs, 1000);                                  // realtime KPIs: 1s
  let chartMs=300000;
  // historical charts (DataLog) log_interval par — KPIs 1s par alag se chalte hain
  getJSON("/api/logging").then(d=>{ chartMs=Math.max(10,(d.log_interval||d.poll_interval||300))*1000; })
    .catch(()=>{}).finally(()=>{
      setInterval(()=>{ refreshTagCharts(); loadDaily(); loadMonthly();
        if($("dpwPeriod").value==="today") drawDonut("dpw");
        if($("deffPeriod").value==="today") drawDonut("deff"); }, chartMs);
    });
}
document.addEventListener("DOMContentLoaded", init);
