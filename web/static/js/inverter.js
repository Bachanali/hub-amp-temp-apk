/* HUB Amp-Temp — single inverter dashboard (opens in its own tab) */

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
const IID = new URLSearchParams(location.search).get("id");
function $(id){ return document.getElementById(id); }
function cv(n){ return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function fmt(n,d=1){ return (n==null?0:n).toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d}); }
function fmtTime(iso){ try{ return new Date(iso).toLocaleString([], {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}); }catch{ return iso; } }
function fmtDT(iso){ try{ return new Date(iso).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}); }catch{ return iso; } }
/* 🏭 Plant selector se aaya ?plant= — isi page ki saari API calls par lagao. */
const _PLANT = new URLSearchParams(location.search).get("plant") || "";
let invLiveAlarms=[], invFaultCfg={templates:[],assign:{}}, invStatusInfo={};  // patch50/83

async function loadInvFaultCfg(){
  try{
    const d=await getJSON("/api/fault-codes");
    invFaultCfg={templates:d.templates||[], assign:d.assign||{}};
  }catch(e){ invFaultCfg={templates:[],assign:{}}; }
}

// 🔔 patch83 — status/fault description sab users ke liye (alarm_cfg gate nahi)
async function loadStatusInfo(){
  try{ invStatusInfo=await getJSON(`/api/inverter/${IID}/status-info`); }
  catch(e){ invStatusInfo={}; }
}

async function loadInvAlarmState(){
  try{
    const d=await getJSON(`/api/alarms?device=${IID}&state=live&limit=10`);
    invLiveAlarms=d.alarms||[];
  }catch(e){ invLiveAlarms=[]; }
}
function _wp(u){ if(!_PLANT || u.indexOf("/api/")<0 || /[?&]plant=/.test(u)) return u;
  return u+(u.indexOf("?")>=0?"&":"?")+"plant="+encodeURIComponent(_PLANT); }
async function getJSON(u){ const r=await fetch(_wp(u)); if(r.status===401){ location.href="/login"; throw new Error("auth"); } if(!r.ok) throw new Error(u+" "+r.status); return r.json(); }
const PALETTE=()=>[cv("--accent"),cv("--accent-2"),cv("--ok"),"#a855f7","#ef4444","#38bdf8","#f97316","#10b981"];
function dl(url){ const a=document.createElement("a"); a.href=url; document.body.appendChild(a); a.click(); a.remove(); }
function prettyTag(t){
  // Har lafz ko alag se sambhalo (title-case + AC/DC/kWh/L1 special-cases) —
  // purana version substring replace (/dc volt/) use karta tha jo "dc_voltage"
  // ko "DC Vage" bana deta tha (sirf "dc volt" hissa replace hota, baaki "age"
  // chipka reh jata). Ab poora lafz match hota hai, koi aisi galti nahi ho sakti.
  if (!t) return t;
  return t.replace(/_/g," ").trim().split(/\s+/).map(w=>{
    const up = w.toUpperCase();
    if (up==="DC" || up==="AC") return up;
    if (up==="KWH") return "kWh";
    if (/^l\d+$/i.test(w)) return "L"+w.slice(1);
    return w.charAt(0).toUpperCase()+w.slice(1).toLowerCase();
  }).join(" ");
}

let histChart=null, dailyChart=null, monthlyChart=null, lastData=null, selTags=["power_kw"], availTags=[], dept="";

const UNIT={power_kw:"kW",ac_power:"kW",voltage_v:"V",ac_voltage:"V",dc_voltage:"V",current_a:"A",ac_current:"A",
  frequency_hz:"Hz",temp_c:"°C",temperature:"°C",total_kwh:"kWh",irradiance:"W/m²",humidity:"%",wind_speed:"m/s",pressure:"hPa",energy_kwh:"kWh"};
function unitFor(t){ if(UNIT[t]) return UNIT[t]; if(/_dc_volt$/.test(t)||/voltage/.test(t))return"V"; if(/current/.test(t))return"A"; if(/power/.test(t))return"kW"; if(/temp/.test(t))return"°C"; return ""; }
const COLSET=new Set(["power_kw","voltage_v","current_a","frequency_hz","temp_c","energy_kwh"]);
const PAL2=["#f5a623","#38bdf8","#22c55e","#a855f7","#ef4444","#0ea5e9","#f97316","#10b981","#e879f9","#facc15","#fb7185","#4ade80","#60a5fa","#f472b6"];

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
  if(q==="custom"){ const f=$("rangeFrom").value,t=$("rangeTo").value;
    if(!f||!t) return "hours=24";
    return `from=${encodeURIComponent(new Date(f+"T00:00:00").toISOString())}&to=${encodeURIComponent(new Date(t+"T23:59:59").toISOString())}`; }
  return `hours=${q||24}`;
}

const COLS=[["power_kw","Active Power (kW)"],["voltage_v","Voltage (V)"],["current_a","Current (A)"],
  ["frequency_hz","Frequency (Hz)"],["temp_c","Temperature (°C)"]];

let kpisBuilt=false, tagsStripKeys=null;
function buildKpiGrid(defs){
  $("kpis").innerHTML=defs.map(([k,kind])=>`<div class="surface rounded-xl p-5 kpi-click" data-kpi-kind="${kind}">
      <div class="kpi-label">${k}</div>
      <div class="mt-2 metric text-2xl font-semibold kpiv" id="kv-${kind}">—</div>
      <div class="mt-1 text-xs metric" id="ks-${kind}" style="color:var(--text-dim)"></div></div>`).join("");
  kpisBuilt=true;
}
function setKpi(kind,v,sub){
  const ve=$("kv-"+kind); if(ve) ve.textContent=v;
  const se=$("ks-"+kind); if(se) se.textContent=sub||"";
}
async function loadKPIs(redraw){
  try{
    // har 1 second wala refresh sirf live KPI values leta hai (light=1) — poori
    // history sirf tab aati hai jab chart redraw karna ho (range change / chart timer)
    const d=await getJSON(`/api/inverter/${IID}?${rangeQuery()}${redraw?"":"&light=1"}`);
    if(!d.light) lastData=d;
    const inv=d.inverter;
    dept=inv.department;
    $("hTitle").textContent=inv.name; document.title="HUB Amp-Temp · "+inv.name;
    $("hSub").textContent=`${inv.department} · ${inv.model||'no model'} · ${inv.ip_address}:${inv.port} · slave ${inv.slave_id}`;
    // 🔔 patch41 — status card active fault dikhao (sirf status Normal nahi)
    const alb=invLiveAlarms[0]||null;
    const stTextBase=alb?`⚠️ ${invLiveAlarms.length} FAULT`:inv.status;
    // 🔔 patch42 — yahin inverter ka card hai, message me naam dobara mat likho
    let fm=alb?(alb.message||alb.kind):"";
    if(alb && inv.name && fm.startsWith(inv.name+": ")) fm=fm.slice(inv.name.length+2);
    // 🔔 patch43 — MODBUS fault code + description status card me
    const mc=inv.fault_code||0, mt=inv.fault_text||"";
    const hasMc = mc!==0 || (mt && !/^(ok|normal|no fault|none|fault 0)$/i.test(mt));
    // 🔔 patch50 — work state (assigned fault template se resolve)
    const _ex=inv.extra||{};
    // 🔔 patch59 — Deye/Inverex me state tag 'running_status' hai (Sungrow: work_state)
    const ws=(_ex.work_state!==undefined && _ex.work_state!==null) ? _ex.work_state : _ex.running_status;
    const tpl=(invFaultCfg.templates||[]).find(t=>t.id===(invFaultCfg.assign||{})[IID]);
    const smap=(tpl&&tpl.states)||{};
    const _dst=new Set(((tpl&&tpl.disabled&&tpl.disabled.states)||[]).map(String));
    const _stName=(ws!=null&&smap[String(ws)]&&!_dst.has(String(ws)))?smap[String(ws)]:"";
    const wsName=invStatusInfo.state_name || _stName || (ws!=null?`State ${ws}`:"");
    // 🔔 patch81 — fault states TEMPLATE ke hisaab se (Kaco me 4 = MPPT, fault nahi)
    const tname=(tpl&&tpl.name)||"";
    const faultStates=/sungrow/i.test(tname)?[21760,37120,9472]
      :/inverex/i.test(tname)?[3,4]
      :/kaco/i.test(tname)?[7]:[];
    const wsFault=faultStates.includes(Number(ws));
    // 🔔 patch68 — bara center = STATUS, chota neeche = sirf FAULT
    // 🔔 patch79 — bara: status CODE · naam; chota: fault CODE · description
    // 🔔 patch80 — code UI me nahi: bara sirf STATUS NAAM, chota sirf FAULT DESCRIPTION
    const stText = (alb||hasMc||wsFault) ? `⚠️ ${wsName||inv.status}` : (wsName||inv.status);
    const faultPart = hasMc ? (mt&&!/^fault \d+$/i.test(mt)?mt:"Fault") : (alb?fm:"no fault");
    const stSub = faultPart;
    $("hDot").style.background = (alb||hasMc||wsFault)?"var(--danger)":inv.status==="Warning"?"var(--warn)":inv.status==="Normal"?"var(--ok)":"var(--offline)";
    $("hUpdated").textContent="updated "+new Date().toLocaleTimeString();
    $("deptLink").href=`/department?name=${encodeURIComponent(inv.department)}`;
    const base=inv.nominal_power_kw||inv.capacity_kw||0;
    const eff=base?Math.min(100,(inv.power_kw/base*100)):0;
    const cards=[
      ["⚡ Active Power","power",`${fmt(inv.power_kw)} kW`,inv.status],
      ["🔋 Energy Today","energy",`${fmt(inv.energy_today_kwh)} kWh`,"since midnight"],
      ["📈 Efficiency","eff",`${fmt(eff,1)} %`,`of ${fmt(base,0)} kW nominal`],
      ["🔌 Voltage","voltage",`${fmt(inv.voltage_v)} V`,""],
      ["💡 Current","current",`${fmt(inv.current_a,2)} A`,""],
      ["🌡️ Temperature","weather",`${fmt(inv.temperature_c)} °C`,""],
      ["✅ Status","status",stText,stSub],
      ["🏭 Nominal","nominal",`${fmt(base,0)} kW`,`cap ${fmt(inv.capacity_kw,0)} kW`],
    ];
    // Grid pehle SIRF EK baar banti hai; har 1s refresh par sirf text update
    // hota hai (pehle poori 8-card subtree har second destroy+recreate hoti
    // thi — scroll ke waqt lag/hang ka ek bada hissa yehi tha).
    if(!kpisBuilt) buildKpiGrid(cards.map(([k,kind])=>[k,kind]));
    cards.forEach(([k,kind,v,sub])=>setKpi(kind,v,sub));
    // kpiv gradient text ko fault par RED karo (text-fill transparent hota hai)
    const kd=$("kv-status");
    if(kd){
      if(alb||hasMc||wsFault){ kd.style.background="none"; kd.style.webkitTextFillColor="var(--danger)"; kd.style.color="var(--danger)"; }
      else{ kd.style.background=""; kd.style.webkitTextFillColor=""; kd.style.color=""; }
    }
    // tags strip live values se banta hai (light mode me history nahi aati) —
    // keys (kaunse tags hain) shayad hi kabhi badlein, is liye chips SIRF tab
    // dobara banti hain jab keys ka SET badla ho, warna sirf values update.
    // 🔔 patch57 — KPI cards ke MAIN values (Power/Volt/Amp/Energy/Temp) bhi
    // sections me chahiye — extra me na ho to yahan se merge karo.
    const ex = Object.assign({}, inv.extra || {});
    const mainTags = { power: inv.power_kw, voltage: inv.voltage_v, current: inv.current_a,
      energy_today: inv.energy_today_kwh, temperature: inv.temperature_c };
    for (const k in mainTags) {
      if (ex[k] === undefined && mainTags[k] !== undefined && mainTags[k] !== null) ex[k] = mainTags[k];
    }
    // 🔔 patch53 — compact bars, alag-alag lines (cards hata diye)
    const bucketOf=(k)=>{
      const l=k.toLowerCase();
      if(l.startsWith("mppt") && /volt/.test(l)) return "MPPT Voltage";
      if(l.startsWith("mppt") && /current|amp/.test(l)) return "MPPT Current";
      // 🔔 Deye/Inverex: pv1-8 = MPPT inputs (DC voltage/current) -> wahi section
      if(l.startsWith("pv") && /volt/.test(l)) return "MPPT Voltage";
      if(l.startsWith("pv") && /current|amp/.test(l)) return "MPPT Current";
      if(l.startsWith("string") && /current|amp/.test(l)) return "String Current";
      if(/kwh|kw|watt|power|factor|energy|runtime|yield|varh|mah/.test(l)) return "Power / Energy";
      if(/volt|current|amp/.test(l)) return "Phase Volts / Amps";
      return "Other tags";
    };
    const BUCKETS=["Phase Volts / Amps","MPPT Voltage","MPPT Current","String Current","Power / Energy","Other tags"];
    const numOf=(k)=>{ const m=String(k).match(/(\d+)/); return m?parseInt(m[1],10):0; };
    const keys=Object.keys(ex).sort((a,b)=>
      BUCKETS.indexOf(bucketOf(a))-BUCKETS.indexOf(bucketOf(b))
      || numOf(a)-numOf(b) || a.localeCompare(b));
    const keysSig=keys.join(",");
    if(tagsStripKeys !== keysSig){
      $("tagsStrip").innerHTML=BUCKETS.map(g=>{
        const ks=keys.filter(k=>bucketOf(k)===g);
        if(!ks.length) return "";
        return `<div class="tag-group"><div class="group-title">${g}<span class="gcount">${ks.length}</span></div>
          <div class="tag-bars">${ks.map(k=>
            `<span class="tag-bar" id="ts-${k}" title="${k}">${prettyTag(k)} <b id="tsv-${k}">${fmt(ex[k],2)}</b></span>`).join("")}</div></div>`;
      }).join("");
      tagsStripKeys=keysSig;
    } else {
      keys.forEach(k=>{ const el=$("tsv-"+k); if(el) el.textContent=fmt(ex[k],2); });
    }

    if(!d.light){            // available tags sirf poori history wale load par
      rebuildAvail(d);
      renderChips();
    }
    // chart sirf tab redraw karo jab range/date badla ho — har 1s wale live KPI
    // refresh par redraw karne se chart blink karta tha aur CPU/disk load barhta tha
    if(redraw) drawHist();
  }catch(e){ console.error(e); }
}
function rebuildAvail(d){
  // Canonical 5 tags (Active Power/Voltage/Current/Frequency/Temperature) har
  // device ke liye HAMESHA available hain — inhi 5 se poori polling ban ti hai,
  // history me kabhi koi row na ho tab bhi option dikhna chahiye.
  const present = COLS;
  // Extra tags SIRF live snapshot (d.inverter.extra) se — history se NAHI.
  // Ye hi asal register-map "template" ki sach्chi, hamesha-fresh tasveer hai.
  // History se lene par device offline/gappy periods me purane (renamed/hata
  // hue) tags hamesha ke liye "available" atke reh sakte the — bilkul wahi
  // "kabhi data hai kabhi nahi" wala masla jo report hua.
  const exKeys = Object.keys((d.inverter && d.inverter.extra) || {});
  const nat = (s)=>String(s).toLowerCase().split(/(\d+)/).map(p=>/^\d+$/.test(p)?parseInt(p,10):p);
  const metricRank = (s)=>{
    s=String(s).toLowerCase();
    if(/voltage|_v$|_volt/.test(s)) return 1;
    if(/current|_a$|_amp/.test(s)) return 2;
    if(/power|_w$|_kw/.test(s)) return 3;
    if(/energy|kwh|yield/.test(s)) return 4;
    if(/temp/.test(s)) return 5;
    if(/state|status|code|flag/.test(s)) return 9;
    return 6;
  };
  const tagOrder = (k)=>{
    const s=String(k).toLowerCase();
    // group priority: mppt/string/dc first, then AC electrical, then power/energy, then temps, then status/state
    let g=50;
    if(/^mppt\d*_/.test(s) || /^mppt\d*$/.test(s)) g=10;
    else if(/^string\d*_/.test(s) || /^pv\d*_/.test(s)) g=20;
    else if(/^dc_/.test(s)) g=30;
    else if(/^(voltage|current|frequency|power_factor|reactive|apparent)/.test(s)) g=40;
    else if(/(power|energy|kwh|yield)/.test(s)) g=45;
    else if(/(temp|temperature|heat_sink|ambient)/.test(s)) g=60;
    else if(/(state|status|fault|alarm|event|mode|code|flag|vendor|work|operating)/.test(s)) g=80;
    // for mppt/string/pv keep number order then metric (voltage,current,power...)
    const m = s.match(/^(mppt|string|pv)(\d*)/);
    const idx = m ? (parseInt(m[2]||'0',10)||0) : 0;
    return [g, idx, metricRank(s), nat(s)];
  };
  exKeys.sort((a,b)=>{
    const aa=tagOrder(a), bb=tagOrder(b);
    for(let p=0;p<Math.max(aa.length,bb.length);p++){
      const x=aa[p], y=bb[p];
      if(x===y) continue;
      if(x===undefined) return -1; if(y===undefined) return 1;
      if(Array.isArray(x) && Array.isArray(y)){
        const len=Math.max(x.length,y.length);
        for(let i=0;i<len;i++){
          const xi=x[i], yi=y[i];
          if(xi===yi) continue;
          if(xi===undefined) return -1; if(yi===undefined) return 1;
          if(typeof xi==='number' && typeof yi==='number') return xi-yi;
          const c=String(xi).localeCompare(String(yi)); if(c) return c;
        }
        continue;
      }
      if(typeof x==='number' && typeof y==='number') return x-y;
      const c=String(x).localeCompare(String(y)); if(c) return c;
    }
    return 0;
  });
  availTags=present.concat(exKeys.map(k=>[k,prettyTag(k)]));
  // keep only still-available selections; default to first if none
  selTags=selTags.filter(t=>availTags.some(([k])=>k===t));
  if(!selTags.length && availTags.length) selTags=[availTags[0][0]];
}
function colorFor(tag){ const i=availTags.findIndex(([k])=>k===tag); return PAL2[(i<0?0:i)%PAL2.length]; }
function renderChips(){
  const list = $("tagMsList");
  const label = $("tagMsLabel");
  if(!list) return;
  list.innerHTML = availTags.map(([k,l])=>{
    const on = selTags.includes(k); const c=colorFor(k);
    return `<label class="tag-ms-item" data-tag="${k}">
      <input type="checkbox" ${on?"checked":""} data-tag="${k}">
      <span class="tag-ms-dot" style="background:${c}"></span>
      <span class="tag-ms-name" title="${l}">${l}</span>
    </label>`;
  }).join("") || '<div style="padding:.7rem .6rem;color:var(--text-dim);font-size:.78rem">No tags available</div>';

  if(label){
    const n = selTags.length;
    if(n===0) label.textContent = "Select tags";
    else if(n===1){
      const one = availTags.find(([k])=>k===selTags[0]);
      label.textContent = one ? one[1] : "1 tag selected";
    } else label.textContent = n + " tags selected";
  }

  list.querySelectorAll("input[type=checkbox][data-tag]").forEach(cb=>{
    cb.addEventListener("change", ()=>{
      const t = cb.dataset.tag;
      if(cb.checked){ if(!selTags.includes(t)) selTags.push(t); }
      else { selTags = selTags.filter(x=>x!==t); }
      if(!selTags.length) selTags=[t]; // keep at least one
      renderChips(); drawHist();
    });
  });
}
function drawHist(){
  const d=lastData; if(!d) return;
  const labels=d.history.map(h=>fmtDT(h.timestamp));
  const getVal=(h,t)=> COLSET.has(t) ? h[t] : (h.extra||{})[t];
  // assign axes per unit (max 2 visible: left=y, right=y1)
  const units=[]; selTags.forEach(t=>{ const u=unitFor(t); if(!units.includes(u)) units.push(u); });
  const axisOf=u=>{ const i=units.indexOf(u); return i===0?"y":(i===1?"y1":"y"); };
  const single = selTags.length===1;
  const ds=selTags.map(t=>{ const c=colorFor(t); const lbl=(availTags.find(([k])=>k===t)||[t,t])[1];
    return {label:lbl,data:d.history.map(h=>getVal(h,t)),borderColor:c,
      backgroundColor: single ? fillGradient(c) : "transparent",
      borderWidth:2,tension:.35,fill:single,pointRadius:0,pointHoverRadius:4,spanGaps:true,yAxisID:axisOf(unitFor(t))}; });
  // 🔔 patch96 — dashboard/department ki tarah x-axis par sirf time.
  // Tooltip me poora "Nov 27, 10:01 AM" rehta hai; portrait me overlap khatam.
  const scales={x:{ticks:{color:cv("--text-dim"),maxTicksLimit:8,padding:8,
                    callback:function(v){ const z=String(this.getLabelForValue(v));
                      return z.replace(/^[A-Za-z]{3}\s+\d{1,2},\s*/,""); }},
                 grid:{display:false},border:{display:false}},
    y:{position:"left",ticks:{color:cv("--text-dim"),maxTicksLimit:6,padding:10},grid:{color:cv("--grid"),drawTicks:false},border:{display:false},beginAtZero:true,
       title:{display:!!units[0],text:units[0]||"",color:cv("--text-dim"),font:{size:11}}}};
  if(units.length>1) scales.y1={position:"right",ticks:{color:cv("--text-dim"),padding:8},grid:{display:false},border:{display:false},
       beginAtZero:true,title:{display:true,text:units[1],color:cv("--text-dim"),font:{size:11}}};
  // irradiance overlay only when not already using a right axis
  const irr=d.irradiance||[]; const hasIrr=irr.some(v=>v!=null) && units.length<=1;
  if(hasIrr){
    const gold=cv("--gold")||"#f5a623";
    ds.push({label:"Irradiance",data:irr,yAxisID:"irr",borderColor:gold,borderWidth:1.5,borderDash:[5,4],fill:false,tension:.35,pointRadius:0,spanGaps:true});
    scales.irr={position:"right",ticks:{color:gold,padding:8},grid:{display:false},border:{display:false},beginAtZero:true,title:{display:true,text:"W/m²",color:gold,font:{size:11}}};
  }
  // Chart destroy+recreate har refresh par MEHNGA hai — upsertChart() efficient
  // .update() use karta hai (dekhein upar wala comment is file me).
  histChart=upsertChart(histChart,"histChart",{type:"line",data:{labels,datasets:ds},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:"index",intersect:false},
      layout:{padding:{top:6,right:10,bottom:0,left:2}},
      plugins:{legend:proLegend(),
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${c.dataset.label}: ${fmt(c.parsed.y,2)}`
        }})},
      scales}});
}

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
  return { display:true, labels:{ color:cv("--text"), usePointStyle:true, pointStyle:"circle",
    boxWidth:8, boxHeight:8, padding:14, font:{size:11} } };
}
function fillGradient(color){
  return (ctx)=>{ const ch=ctx.chart, a=ch.chartArea; if(!a) return color+"22";
    const g=ch.ctx.createLinearGradient(0,a.top,0,a.bottom);
    g.addColorStop(0,color+"3a"); g.addColorStop(1,color+"00"); return g; };
}

// Chart destroy+recreate har refresh par MEHNGA hai (naya canvas context,
// poora layout/paint dobara) — is se scroll karte waqt page hang/lag hota
// tha. Chart.js ka .update() isi maqsad ke liye hai.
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
function barChart(canvasId,labels,data,color,existing){
  return upsertChart(existing, canvasId, {type:"bar",data:{labels,datasets:[{label:"kWh",data,backgroundColor:color,borderRadius:4,maxBarThickness:34}]},
    options:{responsive:true,maintainAspectRatio:false,layout:{padding:{top:6,right:8,bottom:0,left:2}},
      plugins:{legend:{display:false},
        tooltip:Object.assign(proTooltip(),{callbacks:{
          title:(items)=>items&&items[0]&&items[0].label!=null?String(items[0].label):"",
          label:(c)=>`${fmt(c.parsed.y)} kWh`
        }})},
      scales:{x:{ticks:{color:cv("--text-dim"),padding:8,autoSkip:false,
                  minRotation:0,maxRotation:90,font:{size:9}},
                 grid:{display:false},border:{display:false}},
              y:{ticks:{color:cv("--text-dim"),maxTicksLimit:6,padding:10},grid:{color:cv("--grid"),drawTicks:false},border:{display:false},beginAtZero:true}}}});
}
async function loadDaily(){
  const d=await getJSON(`/api/inverter/${IID}/energy?period=daily&month=${$("month").value}`);
  $("dailyTotal").textContent=`total ${fmt(d.data.reduce((s,x)=>s+x.kwh,0))} kWh`;
  dailyChart=barChart("dailyChart", d.data.map(x=>x.label.slice(8)), d.data.map(x=>x.kwh), cv("--accent")+"cc", dailyChart);
}
async function loadMonthly(){
  const d=await getJSON(`/api/inverter/${IID}/energy?period=monthly&year=${$("year").value}`);
  $("monthlyTotal").textContent=`total ${fmt(d.data.reduce((s,x)=>s+x.kwh,0))} kWh`;
  const MN=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  monthlyChart=barChart("monthlyChart", d.data.map(x=>MN[parseInt(x.label.slice(5,7))-1]||x.label), d.data.map(x=>x.kwh), cv("--accent-2")+"cc", monthlyChart);
}

function init(){
  applyTheme();
  wireNavToggle();
  applyRoleNav();
  if(!IID){ $("hSub").textContent="No inverter id."; return; }
  const now=new Date();
  $("month").value=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  $("year").innerHTML=Array.from({length:10},(_,i)=>2026+i).map(x=>`<option value="${x}" ${x===now.getFullYear()?'selected':''}>${x}</option>`).join("");
  $("rangeQuick").addEventListener("change",()=>{
    const custom=$("rangeQuick").value==="custom";
    ["rangeFrom","rangeTo","rangeApply"].forEach(id=>$(id).classList.toggle("hidden",!custom));
    if(!custom) loadKPIs(true);   // range badla -> chart bhi redraw
  });
  $("rangeApply").addEventListener("click",()=>loadKPIs(true));
  // dono dates set hote hi khud apply ho jaye (Apply dabana zaroori na rahe)
  ["rangeFrom","rangeTo"].forEach(id=>$(id).addEventListener("change",()=>{
    if($("rangeQuick").value==="custom" && $("rangeFrom").value && $("rangeTo").value) loadKPIs(true);
  }));
  const tagMsBtn=$("tagMsBtn"), tagMsPanel=$("tagMsPanel");
  if(tagMsBtn && tagMsPanel){
    tagMsBtn.addEventListener("click",(e)=>{
      e.stopPropagation();
      const open = tagMsPanel.classList.toggle("hidden") === false;
      tagMsBtn.setAttribute("aria-expanded", open ? "true":"false");
    });
    tagMsPanel.addEventListener("click",(e)=>e.stopPropagation());
    document.addEventListener("click",()=>{ tagMsPanel.classList.add("hidden"); tagMsBtn.setAttribute("aria-expanded","false"); });
  }
  const tagAll=$("tagAll");
  if(tagAll) tagAll.addEventListener("click",()=>{ selTags = availTags.map(([k])=>k); renderChips(); drawHist(); });
  $("tagClear").addEventListener("click",()=>{ selTags=availTags.length?[availTags[0][0]]:["power_kw"]; renderChips(); drawHist(); });
  $("histExport").addEventListener("click",()=>dl(`/api/inverter/${IID}?${rangeQuery()}&format=xlsx`));
  $("month").addEventListener("change",loadDaily);
  $("year").addEventListener("change",loadMonthly);
  $("dailyExport").addEventListener("click",()=>dl(`/api/inverter/${IID}/energy?period=daily&month=${$("month").value}&format=xlsx`));
  $("monthlyExport").addEventListener("click",()=>dl(`/api/inverter/${IID}/energy?period=monthly&year=${$("year").value}&format=xlsx`));

  loadInvFaultCfg(); loadKPIs(true); loadDaily(); loadMonthly(); loadInvAlarmState(); loadStatusInfo();
  // 🔔 patch78/83 — fault template + status description 5s me refresh
  setInterval(()=>{ loadInvAlarmState(); loadInvFaultCfg(); loadStatusInfo(); }, 5000);
  setInterval(()=>loadKPIs(false), 1000);                                   // live KPIs + tag values: 1s
  let chartMs=300000;                                            // default 5 min
  getJSON("/api/logging").then(d=>{ chartMs=Math.max(10,(d.log_interval||d.poll_interval||300))*1000; }).catch(()=>{}).finally(()=>{
    setInterval(()=>{ loadKPIs(true); loadDaily(); loadMonthly(); }, chartMs);  // full load -> fresh history + redraw  // charts: logging interval (~5 min)
  });
}
document.addEventListener("DOMContentLoaded", init);
