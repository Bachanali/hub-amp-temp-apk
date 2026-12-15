/* 🔔 patch78 — common sidebar alarm badge (sab pages, index.html chhor kar).
   Permission + global alarm switch dono respect karta hai; 15s me refresh. */
(function(){
  let allowed=false, ready=false;
  const badge=()=>document.getElementById("navAlarmBadge");
  const nav=()=>document.querySelector(".nav-alarm, #navAlarms");
  function ensureBadge(){
    const n=nav(); if(!n) return;
    if(!badge()){
      const s=document.createElement("span");
      s.id="navAlarmBadge"; s.className="ml-auto hidden";
      s.style.cssText="background:var(--danger);color:#fff;border-radius:9px;font-size:10px;padding:0 6px;font-weight:600";
      n.appendChild(s);
    }
    ready=true;
  }
  async function gate(){
    try{
      const me=await fetch("/api/me",{cache:"no-store"}).then(r=>r.ok?r.json():null);
      if(!me) return;
      const perms=Array.isArray(me.perms)?me.perms:String(me.perms||"").split(",").map(s=>s.trim());
      let on=true; try{ on=!!(await fetch("/api/settings",{cache:"no-store"}).then(r=>r.json())).alarm_enabled; }catch(e){}
      allowed=(me.role==="admin")||(perms.includes("alarm")&&on);
    }catch(e){ allowed=false; }
    const n=nav(); if(n) n.classList.toggle("perm-gated",!allowed);
    if(!allowed){ const b=badge(); if(b) b.classList.add("hidden"); }
  }
  async function tick(){
    ensureBadge();
    if(!allowed || !ready) return;
    try{
      const d=await fetch("/api/alarms?state=live&limit=200",{cache:"no-store"}).then(r=>r.json());
      const n=(d.alarms||[]).length, b=badge();
      if(b){ b.textContent=n>99?"99+":String(n); b.classList.toggle("hidden",!n); }
      document.querySelectorAll(".dashAlarmBtn").forEach(el=>{
        el.classList.toggle("has",n>0);
        const c=el.querySelector(".dashAlarmCnt"); if(c) c.textContent=n>99?"99+":String(n);
      });
    }catch(e){}
  }
  document.addEventListener("DOMContentLoaded",()=>{ ensureBadge(); gate().finally(tick); });
  setInterval(tick,15000);
})();
