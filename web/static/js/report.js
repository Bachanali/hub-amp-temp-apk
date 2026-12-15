/* HUB Amp-Temp — professional report renderer (table only, print to PDF) */
function $(id){ return document.getElementById(id); }
function fmt(n,d=2){ return (n==null?0:n).toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d}); }
async function getJSON(u){ const r=await fetch(u); if(r.status===401){ location.href="/login"; throw new Error("auth"); } if(!r.ok) throw new Error(u+" "+r.status); return r.json(); }

const Q=new URLSearchParams(location.search).toString();

async function run(){
  let d;
  try{ d=await getJSON("/api/report?"+Q); }
  catch(e){ $("rBody").innerHTML=`<div style="color:#b91c1c">Failed to load report: ${e.message}</div>`; return; }

  $("rTitle").textContent=`${d.title} — All Tags (${d.period_word})`;
  $("rGen").innerHTML=`Period: <b>${d.period_label}</b><br>Generated: ${new Date(d.generated_at).toLocaleString()}`;
  $("tStatus").textContent=`${d.title} · ${d.period_label}`;
  $("rFoot").textContent=`All tags · max values · ${d.period_label}`;

  const body=$("rBody"); body.innerHTML="";

  // ---- summary KPIs ----
  const eIdx=d.columns.findIndex(c=>c.key==="energy");
  const kpis=document.createElement("div"); kpis.className="kpis";
  if(eIdx>=0){
    const energyCol=d.rows.map(r=>r[eIdx]||0);
    const totalE=d.footer[eIdx]||0;
    const peakE=Math.max(0,...energyCol); const peakI=energyCol.indexOf(peakE);
    const pIdx=d.columns.findIndex(c=>c.key==="power_kw");
    kpis.appendChild(kpi("Total Energy", `${fmt(totalE,1)} kWh`));
    kpis.appendChild(kpi(`Peak ${d.period_word.replace('ly','')}`, `${fmt(peakE,1)} kWh`, d.short_labels[peakI]||""));
    if(pIdx>=0) kpis.appendChild(kpi("Peak Power", `${fmt(d.footer[pIdx],1)} kW`));
    else kpis.appendChild(kpi("Buckets", `${d.labels.length}`));
  }else{
    // no energy (e.g. weather station) — show peaks of first few tag columns
    d.columns.slice(0,3).forEach(c=>{
      const ci=d.columns.indexOf(c);
      kpis.appendChild(kpi(`Peak ${c.label}`, `${fmt(d.footer[ci],1)}${c.unit?` ${c.unit}`:""}`));
    });
    if(!d.columns.length) kpis.appendChild(kpi("Buckets", `${d.labels.length}`));
  }
  body.appendChild(kpis);

  // ---- table (all tags, max values + energy sum) ----
  renderTable(body,d);

  // direct-to-PDF: open print dialog automatically
  if(new URLSearchParams(location.search).get("autoprint")==="1"){
    setTimeout(()=>{ try{ window.print(); }catch(e){} }, 500);
  }
}

function kpi(l,v,sub){
  const e=document.createElement("div"); e.className="kpi";
  e.innerHTML=`<div class="l">${l}</div><div class="v metric">${v}</div>${sub?`<div class="metric" style="font-size:.7rem;color:var(--dim)">${sub}</div>`:""}`;
  return e;
}

function renderTable(body,d){
  const wrap=document.createElement("div"); wrap.className="report-table"; wrap.style.cssText="margin-top:1rem";
  const periodCol=d.period_word.replace("ly","").replace("Dai","Day"); // Daily->Day, Monthly->Month, Yearly->Year
  const colHead=d.columns.map(c=>`${c.label}${c.unit?` (${c.unit})`:""}${c.agg==="max"?" · max":""}`);
  let h=`<h2>Detailed Data — ${d.title} · All Tags (${d.period_word})</h2>`;
  h+=`<div style="font-size:.72rem;color:var(--dim);margin-bottom:.5rem">Energy column = total generated (sum); baqi har tag ki <b>maximum</b> value us ${periodCol.toLowerCase()} me.</div>`;
  h+=`<table><thead><tr><th>${periodCol}</th>${colHead.map(x=>`<th>${x}</th>`).join("")}</tr></thead><tbody>`;
  d.labels.forEach((lab,i)=>{
    h+=`<tr><td>${d.short_labels[i]}</td>`+
       d.columns.map((c,ci)=>`<td class="metric">${fmt(d.rows[i][ci], c.key==="energy"?1:2)}</td>`).join("")+
       `</tr>`;
  });
  h+=`</tbody><tfoot><tr><td>SUM / MAX</td>`+
     d.columns.map((c,ci)=>`<td class="metric">${fmt(d.footer[ci], c.key==="energy"?1:2)}${c.unit?` ${c.unit}`:""}</td>`).join("")+
     `</tr></tfoot></table>`;
  wrap.innerHTML=h; body.appendChild(wrap);
}

document.addEventListener("DOMContentLoaded",run);
