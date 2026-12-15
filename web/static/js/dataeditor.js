/* ============================================================
   HUB Amp-Temp — Data Editor (admin-only standalone page /data-editor)
   Ye page Data Logging se alag hai: poore mahine ka data load karne
   par bhi logging page hang nahi hota. Rows PAGINATED aati hain
   (server: /api/datalog?limit=&offset=&total=).
   ============================================================ */
const UI_BUILD="20261116a";

/* ---------------- helpers (main.js jaise hi) ---------------- */
function $(id){ return document.getElementById(id); }
function gotoLogin(){ window.location.href = "/login"; }
async function getJSON(u){
  const r = await fetch(u);
  if(r.status===401){ gotoLogin(); throw new Error("auth"); }
  if(!r.ok) throw new Error(u+" -> "+r.status);
  return r.json();
}
async function send(u, method, body){
  const r = await fetch(u, {method, headers:{"Content-Type":"application/json"}, body: body?JSON.stringify(body):null});
  if(r.status===401){ gotoLogin(); throw new Error("auth"); }
  const d = await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(d.error||(u+" "+r.status));
  return d;
}
function fmtTime(iso){
  try{ return new Date(iso).toLocaleString([], {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}); }
  catch{ return iso; }
}
function toast(msg, kind){
  kind = kind || "ok";
  const bg = kind==="err" ? "#7f1d1d" : (kind==="warn" ? "#78350f" : "var(--surface-2)");
  const el = document.createElement("div");
  el.className = "toast-item surface";
  el.style.background = bg;
  el.textContent = msg;
  $("toast").appendChild(el);
  setTimeout(()=>el.remove(), 4200);
}
function applyTheme(){ document.documentElement.setAttribute("data-theme","light"); }

function wireNavToggle(){
  const t = $("navToggle"); if(!t) return;
  if(localStorage.getItem("sg_nav")==="collapsed") document.body.classList.add("nav-collapsed");
  const sync = ()=>{ t.textContent = document.body.classList.contains("nav-collapsed") ? "▶" : "◀"; };
  sync();
  t.addEventListener("click", ()=>{
    document.body.classList.toggle("nav-collapsed");
    localStorage.setItem("sg_nav", document.body.classList.contains("nav-collapsed") ? "collapsed" : "open");
    sync();
  });
}
function doLogout(){
  try{ fetch("/api/offline", {method:"POST", keepalive:true}); }catch(e){}
  fetch("/api/logout", {method:"POST"}).finally(()=>{ window.location.href = "/login"; });
}

/* ---------------- auth: admin ya 'data_editor' permission ho to aage ---------------- */
async function loadMe(){
  try{
    const me = await getJSON("/api/me");
    if(!me || !me.username){ gotoLogin(); return false; }
    const canEdit = me.role==="admin" || (me.perms||[]).includes("data_editor");
    if(!canEdit){ window.location.href = "/plant-overview"; return false; }  // gated page
    if($("userBadge")) $("userBadge").textContent = me.username + " · " + me.role;
    if($("uiBuild")) $("uiBuild").textContent = "build " + UI_BUILD;
    const isAdmin = me.role==="admin";
    const canConfig = isAdmin || me.role==="operator";
    const perms = me.perms||[];
    const canUserMgmt = isAdmin || perms.includes("user_mgmt");
    const canConnectivity = isAdmin || perms.includes("connectivity");
    const canKwhRebuild = isAdmin || perms.includes("kwh_rebuild");
    const hide = (id, show)=>{ const el=$(id); if(el) el.style.display = show ? "" : "none"; };
    hide("navUsers", canUserMgmt);
    hide("navConnectivity", canConnectivity);
    hide("rebuildCard", canKwhRebuild);   // data_editor perm khud kaafi nahi — alag grant hai
    ["navSetup","navModels","navLogging"].forEach(id=>hide(id, canConfig));
    return true;
  }catch(e){ return false; }
}

/* ---------------- data editor core ---------------- */
const DE_FIELDS = ["power_kw","voltage_v","current_a","frequency_hz","energy_kwh","temp_c"];
/* 🛰️ patch28 — weather station ke TAGS: in values ke standard columns me 0.0
   jata hai; asli values extra_json me hoti hain. Weather device chunne (ya
   weather rows aane) par table ke columns khud badal jate hain. */
const DE_WX_FIELDS = ["irradiance","amb_temp","humidity","pressure","wind_speed","wind_direction"];
function deIsWeather(){
  const id = $("deInv") ? $("deInv").value : "";
  if(!id) return false;
  const rec = deAllInv.find(i=>String(i.id)===id);
  return !!rec && (rec.device_type||"inverter")==="weather";
}
/* thead DYNAMIC — weather mode me Station + wx heads, warna pehle jaisa.
   deAll (select-all) checkbox bhi yahin dobara wire hota hai (innerHTML
   replace hone par purana listener ujad jata hai). */
function deRenderHead(wxMode){
  const tr = $("deHeadRow"); if(!tr) return;
  if(wxMode===undefined) wxMode = deIsWeather();
  const heads = wxMode
    ? ["Irradiance W/m²","Ambient °C","Humidity %","Pressure hPa","Wind m/s","Wind dir °"]
    : ["Power kW","Voltage V","Current A","Freq Hz","Energy kWh (meter)","Temp °C"];
  tr.innerHTML = `<th class="py-2"><input type="checkbox" id="deAll"></th>
                <th>Time</th><th>${wxMode?"Station":"Inverter"}</th>
                ${heads.map(h=>`<th>${h}</th>`).join("")}<th></th>`;
  const all = $("deAll");
  if(all) all.addEventListener("change", e=>$("deRows").querySelectorAll(".de-chk").forEach(c=>c.checked=e.target.checked));
}
/* Page size FIX hai (500) — dropdown hata diya gaya taake koi 20,000+ rows ek
   saath load karke page hang na kar de. Pager (Pichla/Agla) se saara data milta hai. */
const DE_PAGE_SIZE = 500;
let dePage = 1, deTotal = 0;

/* 🏭 patch18 — Plant / Department / Inverter CASCADING dropdowns:
   plant badlo -> department aur inverter usi plant ke; department badlo ->
   sirf us department ke inverters. "All ..." = koi filter nahi. */
let deAllInv = [];
function deFill(el, list, allLabel, keep){
  if(!el) return;
  el.innerHTML = `<option value="">${allLabel}</option>` +
    list.map(x=>`<option value="${x.v}">${x.t}</option>`).join("");
  el.value = (keep && list.some(x=>x.v===keep)) ? keep : "";
}
function dePlantItems(){
  return [...new Set(deAllInv.map(i=>((i.plant||"HUB Plant")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function deDeptItems(){
  const p=$("dePlant").value;
  return [...new Set(deAllInv.filter(i=>!p||((i.plant||"HUB Plant")+"").trim()===p)
                    .map(i=>((i.department||"")+"").trim()).filter(Boolean))]
    .sort((a,b)=>String(a).localeCompare(String(b))).map(x=>({v:x,t:x}));
}
function deInvItems(){
  const p=$("dePlant").value, d=$("deDept").value;
  // 🛰️ patch28 — weather station bhi list me (⛅): uske tags/values Data
  // Editor me dikhne aur sahi hone chahiye. Label "All devices".
  return deAllInv.filter(i=>(!p||((i.plant||"HUB Plant")+"").trim()===p)
      && (!d||((i.department||"")+"").trim()===d))
    .map(i=>({v:String(i.id),t:i.name+((i.device_type||"inverter")==="weather"?" ⛅":"")}));
}
function deRefreshDepts(keep){ deFill($("deDept"), deDeptItems(), "All departments", keep); }
function deRefreshInv(keep){ deFill($("deInv"), deInvItems(), "All devices", keep); }

async function deInit(){
  try{ const r = await getJSON("/api/inverters"); deAllInv = r.inverters || r || []; }catch(e){ deAllInv=[]; }
  deFill($("dePlant"), dePlantItems(), "All plants");
  deRefreshDepts(); deRefreshInv();
  // 🏭 plant/department badalne par baaki dropdowns reset + rows usi filter se
  $("dePlant").addEventListener("change", ()=>{ deRefreshDepts(); deRefreshInv(); deLoad(dePage); });
  $("deDept").addEventListener("change", ()=>{ deRefreshInv(); deLoad(dePage); });
  // 🛰️ patch28 — device badalne par columns (inverter vs weather) + rows
  $("deInv").addEventListener("change", ()=>deLoad(dePage));
  $("deRange").addEventListener("change", ()=>{ $("deDates").style.display = $("deRange").value==="custom" ? "" : "none"; });
  $("deLoadBtn").addEventListener("click", ()=>deLoad(1));
  $("deDelSel").addEventListener("click", deDeleteSelected);
  $("deAll").addEventListener("change", e=>$("deRows").querySelectorAll(".de-chk").forEach(c=>c.checked=e.target.checked));
  $("dePrev").addEventListener("click", ()=>{ if(dePage>1) deLoad(dePage-1); });
  $("deNext").addEventListener("click", ()=>deLoad(dePage+1));
  $("refreshBtn").addEventListener("click", ()=>deLoad(dePage));
  $("logoutBtn").addEventListener("click", doLogout);
  const rb = $("rebuildEnergyBtn");
  if(rb) rb.addEventListener("click", rebuildEnergyHistory);
}

function deRangeQuery(){
  const range = $("deRange").value;
  if(range==="custom"){
    const f = $("deFrom").value, t = $("deTo").value;
    if(!f){ return null; }                        // From zaroori hai
    const from = new Date(f+"T00:00:00");
    const to = t ? new Date(t+"T23:59:59") : new Date();
    return `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
  }
  return `hours=${range}`;
}

async function deLoad(page){
  dePage = Math.max(1, page||1);
  const size = DE_PAGE_SIZE;
  const rq = deRangeQuery();
  if(rq===null){ $("deMsg").textContent = "Custom range: pehle 'From' date chunein."; return; }
  const inv = $("deInv").value, bad = $("deBad").checked ? "&bad=1" : "";
  const prev = $("dePrevInv").checked ? "&include_previous=1" : "";
  const pf=$("dePlant").value, df=$("deDept").value;          // 🏭 patch18 filters
  const deFQ=(pf?`&plant=${encodeURIComponent(pf)}`:"")+(df?`&department=${encodeURIComponent(df)}`:"");
  const off = (dePage-1)*size;                    // pagination: server sirf ye page bhejta hai
  $("deMsg").textContent = "Loading…";
  try{
    const d = await getJSON(`/api/datalog?${rq}${deFQ}${inv?`&inverter=${inv}`:""}${bad}${prev}&limit=${size}&offset=${off}`);
    deTotal = (d.total!=null) ? d.total : d.count;
    /* 🛰️ patch28 — weather mode: selected device weather hai, ya ("All
       devices" par) rows SAARI weather ki hain → table ke columns wx tags. */
    let wxMode = deIsWeather();
    if(!wxMode && !inv && d.rows.length)
      wxMode = d.rows.every(r=>r.wx && Object.keys(r.wx).length);
    deRenderHead(wxMode);
    const F = wxMode ? DE_WX_FIELDS : DE_FIELDS;
    /* Energy kWh column asli CUMULATIVE meter reading (extra_json.total_kwh) dikhati hai —
       galat meter reading yahin theek hoti hai (save hamesha total_kwh me hota hai) */
    $("deRows").innerHTML = d.rows.map(r=>{
      const kwhVal = (r.total_kwh!=null ? r.total_kwh : r.energy_kwh);
      return `<tr data-id="${r.id}" style="border-top:1px solid var(--border)">
      <td class="py-1"><input type="checkbox" class="de-chk"></td>
      <td class="whitespace-nowrap">${fmtTime(r.timestamp)}</td>
      <td>${r.inverter}${wxMode?' <span style="color:var(--accent-2)">⛅</span>':""}</td>
      ${F.map(f=>{
        const val = wxMode ? ((r.wx||{})[f]) : (f==="energy_kwh" ? kwhVal : r[f]);
        const fld = (!wxMode && f==="energy_kwh") ? "total_kwh" : f;
        return `<td><input class="de-f" data-f="${fld}" value="${val==null?"":val}" style="width:5.5rem;padding:.15rem .3rem"></td>`;
      }).join("")}
      <td class="whitespace-nowrap">
        <button class="btn de-save" style="padding:.1rem .45rem;font-size:.7rem">Save</button>
        <button class="btn btn-danger de-del" style="padding:.1rem .45rem;font-size:.7rem">Del</button>
      </td></tr>`;
    }).join("") || `<tr><td colspan="${F.length+4}" class="py-3" style="color:var(--text-dim)">No rows found.</td></tr>`;
    $("deRows").querySelectorAll(".de-save").forEach(b=>b.addEventListener("click",()=>deSave(b.closest("tr"))));
    $("deRows").querySelectorAll(".de-del").forEach(b=>b.addEventListener("click",()=>deDelete(b.closest("tr"))));
    const pages = Math.max(1, Math.ceil(deTotal/size));
    $("deMsg").textContent = `${deTotal.toLocaleString()} row(s) milay — ${d.count ? off+1 : 0}–${off+d.count} dikha rahe hain`;
    $("dePageInfo").textContent = `Page ${dePage} / ${pages}`;
    $("dePrev").disabled = dePage <= 1;
    $("deNext").disabled = dePage >= pages;
  }catch(e){ $("deMsg").textContent = e.message || "Failed to load"; }
}

async function deSave(tr){
  const body = {};
  tr.querySelectorAll(".de-f").forEach(i=>{ body[i.dataset.f] = i.value.trim(); });
  try{
    await send(`/api/datalog/${tr.dataset.id}`, "PUT", body);
    toast("Row updated."); tr.style.background = "var(--surface-2)";
  }catch(e){ toast(e.message||"Update failed", "err"); }
}

async function deDelete(tr){
  if(!confirm("Delete this row?")) return;
  try{
    await send(`/api/datalog/${tr.dataset.id}`, "DELETE");
    toast("Row deleted."); deLoad(dePage);          // jis page par the, wahi reload
  }catch(e){ toast(e.message||"Delete failed", "err"); }
}

async function deDeleteSelected(){
  const ids = [...$("deRows").querySelectorAll(".de-chk")].filter(c=>c.checked).map(c=>c.closest("tr").dataset.id);
  if(!ids.length){ toast("Select rows first.", "warn"); return; }
  if(!confirm(`Delete ${ids.length} row(s)?`)) return;
  try{
    await send("/api/datalog/bulk-delete", "POST", {ids});
    toast(`${ids.length} row(s) deleted.`); deLoad(dePage);
  }catch(e){ toast(e.message||"Delete failed", "err"); }
}

async function rebuildEnergyHistory(){
  if(!confirm("The full kWh history (Today/Daily) will be rebuilt from DataLog. "+
              "This can take 1-2 minutes on large datasets. Continue?")) return;
  const btn=$("rebuildEnergyBtn"), msg=$("rebuildMsg");
  btn.disabled=true; btn.textContent="Rebuilding…";
  if(msg) msg.textContent="Running — please don't close this page…";
  try{
    const r=await send("/api/admin/rebuild-energy-daily","POST",{});
    if(msg) msg.textContent=`Done in ${r.seconds}s. Reload the page to check.`;
    toast("kWh history rebuilt.");
  }catch(e){
    if(msg) msg.textContent="";
    toast(e.message||"Rebuild failed","err");
  }finally{
    btn.disabled=false; btn.textContent="Rebuild kWh history";
  }
}

/* ---------------- boot ---------------- */
(async function init(){
  applyTheme();
  wireNavToggle();
  if(!(await loadMe())) return;                     // non-admin / logged-out -> redirect
  try{                                              // branding (naam/label/logo har page par)
    const b = await (await fetch("/api/branding")).json();
    if($("brandNameSide")) $("brandNameSide").textContent = b.name || "HUB Amp-Temp";
    if($("brandLabelSide")) $("brandLabelSide").textContent = b.label || "Plant Monitoring";
    const ic = $("brandIcon");
    if(ic && b.logo) ic.innerHTML = `<img src="${b.logo}" style="width:100%;height:100%;object-fit:cover">`;
  }catch(e){}
  await deInit();
})();

