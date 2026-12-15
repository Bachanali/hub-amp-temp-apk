/* =============================================================================
   alarm-popup.js — universal Live Faults popup button + popup.
   Har page (index, inverter, department, weather, report, data-editor) par
   aapne aap popup inject karta hai aur [data-alarm-popup] buttons ko wire karta hai.
   ============================================================================= */
(function () {
  "use strict";
  var MODAL_ID = "alarmsPopupModal";
  var CSS_ID = "alarmsPopupCss";
  var allowed = false;

  var CSS = `
    .dashAlarmBtn{display:inline-flex;align-items:center;gap:.4rem;padding:.42rem .7rem;
      border:1px solid var(--border,var(--line,#dde3ea));border-radius:9px;
      background:var(--surface-2,#f3f6f9);color:var(--ok,#22c55e);
      font-size:.78rem;font-weight:700;white-space:nowrap;text-decoration:none;cursor:pointer;
      transition:all .2s}
    .dashAlarmBtn:hover{filter:brightness(.98)}
    .dashAlarmBtn .dashAlarmDot{width:8px;height:8px;border-radius:50%;background:var(--ok,#22c55e);box-shadow:0 0 0 3px color-mix(in srgb,var(--ok,#22c55e) 15%,transparent)}
    .dashAlarmBtn .dashAlarmCnt{background:var(--ok,#22c55e);color:#fff;border-radius:999px;
      font-size:10px;padding:1px 6px;font-weight:800;min-width:18px;text-align:center;line-height:1.4}
    .dashAlarmBtn.has{color:var(--danger,#ef4444);border-color:color-mix(in srgb,var(--danger,#ef4444) 45%,var(--border,transparent));
      background:color-mix(in srgb,var(--danger,#ef4444) 6%,var(--surface-2,#f3f6f9))}
    .dashAlarmBtn.has .dashAlarmDot{background:var(--danger,#ef4444);box-shadow:0 0 0 4px color-mix(in srgb,var(--danger,#ef4444) 18%,transparent);animation:apRing 1.6s infinite}
    .dashAlarmBtn.has .dashAlarmCnt{background:var(--danger,#ef4444)}

    #alarmsPopupModal{position:fixed;inset:0;z-index:9000;display:none;align-items:center;justify-content:center;
      background:rgba(7,12,20,.68);padding:1rem;}
    #alarmsPopupModal.open{display:flex}
    .ap-shell{background:var(--surface,#fff);border:1px solid color-mix(in srgb,var(--danger,#ef4444) 18%,var(--border,var(--line,#dde3ea)));
      box-shadow:0 20px 60px rgba(0,0,0,.45);max-height:92vh;overflow:hidden;width:100%;max-width:72rem;border-radius:18px;
      display:flex;flex-direction:column;animation:apIn .12s ease-out;will-change:transform}
    @keyframes apIn{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}

    .ap-hero{padding:0;border-bottom:1px solid var(--border,var(--line,#dde3ea));
      background:linear-gradient(135deg,#1a1215 0%,#231417 35%,#1a1f2a 100%);color:#f8fafc;position:relative;overflow:hidden}
    .ap-hero:before{content:"";position:absolute;inset:-40% auto auto -10%;width:320px;height:320px;border-radius:50%;
      background:radial-gradient(circle,color-mix(in srgb,var(--danger,#ef4444) 35%,transparent) 0%,transparent 70%);pointer-events:none}
    .ap-hero:after{content:"";position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,var(--danger,#ef4444),#f97316,var(--danger,#ef4444));}
    .ap-hero-inner{padding:1.25rem 1.6rem;display:flex;align-items:center;gap:1rem;position:relative}
    .ap-head-icon{width:3.25rem;height:3.25rem;border-radius:14px;display:flex;align-items:center;justify-content:center;
      font-size:1.55rem;background:linear-gradient(180deg,rgba(239,68,68,.28),rgba(239,68,68,.10));
      border:1px solid rgba(239,68,68,.35);box-shadow:0 8px 24px rgba(239,68,68,.18);flex-shrink:0}
    .ap-eyebrow{font-size:.64rem;text-transform:uppercase;letter-spacing:.14em;font-weight:800;color:#fca5a5;display:flex;align-items:center;gap:.5rem}
    .ap-livepill{display:inline-flex;align-items:center;gap:.35rem;padding:.18rem .55rem;border-radius:999px;
      background:rgba(239,68,68,.18);border:1px solid rgba(239,68,68,.35);color:#fecaca;font-size:.6rem;font-weight:800;letter-spacing:.06em}
    .ap-livepill .dot{width:6px;height:6px;border-radius:50%;background:#ef4444;box-shadow:0 0 0 4px rgba(239,68,68,.18);animation:apRing 1.4s infinite}
    .ap-title{font-size:1.45rem;font-weight:800;margin:.2rem 0 .15rem;letter-spacing:-.01em;color:#fff}
    .ap-sub{font-size:.76rem;color:#cbd5e1}
    .ap-hero-actions{margin-left:auto;display:flex;align-items:center;gap:.6rem;flex-shrink:0}
    .ap-close{width:2.2rem;height:2.2rem;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);
      color:#e2e8f0;font-size:1.3rem;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1}
    .ap-close:hover{background:rgba(239,68,68,.2);border-color:rgba(239,68,68,.4);color:#fff}

    .ap-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--border,var(--line,#dde3ea));border-bottom:1px solid var(--border,var(--line,#dde3ea))}
    .ap-kpi{background:var(--surface,#fff);padding:1rem 1.4rem;display:flex;align-items:center;gap:.9rem;min-width:0}
    .ap-kpi .ico{width:2.6rem;height:2.6rem;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:1.15rem;flex-shrink:0;
      background:var(--surface-2,#f3f6f9);border:1px solid var(--border,var(--line,#dde3ea))}
    .ap-kpi .meta{min-width:0}
    .ap-kpi .lbl{font-size:.64rem;text-transform:uppercase;letter-spacing:.09em;color:var(--text-dim,#64748b);font-weight:800}
    .ap-kpi .val{font-size:1.7rem;font-weight:800;line-height:1.1;margin-top:.2rem;color:var(--text,#16202b);font-variant-numeric:tabular-nums}
    .ap-kpi.danger .ico{background:color-mix(in srgb,var(--danger,#ef4444) 12%,var(--surface,#fff));border-color:color-mix(in srgb,var(--danger,#ef4444) 25%,var(--border,transparent));color:var(--danger,#ef4444)}
    .ap-kpi.danger .val{color:var(--danger,#ef4444)}
    .ap-kpi.warn .ico{background:color-mix(in srgb,#f59e0b 12%,var(--surface,#fff));border-color:color-mix(in srgb,#f59e0b 25%,var(--border,transparent))}
    .ap-kpi.info .ico{background:color-mix(in srgb,var(--accent,#0e968a) 12%,var(--surface,#fff));border-color:color-mix(in srgb,var(--accent,#0e968a) 25%,var(--border,transparent))}

    .ap-body{padding:1rem 1.4rem 1.25rem;overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
    .ap-tools{display:flex;align-items:center;gap:.65rem;flex-wrap:wrap;margin-bottom:1rem;padding-bottom:1rem;border-bottom:1px solid var(--border,var(--line,#dde3ea))}
    .ap-btn{display:inline-flex;align-items:center;gap:.45rem;padding:.58rem 1rem;border-radius:10px;font-size:.78rem;font-weight:700;
      border:1px solid var(--border,var(--line,#dde3ea));background:var(--surface-2,#f3f6f9);color:var(--text,#16202b);cursor:pointer;transition:all .15s}
    .ap-btn:hover{filter:brightness(.97)}
    .ap-btn.primary{background:linear-gradient(180deg,color-mix(in srgb,var(--accent,#0e968a) 92%,#fff),var(--accent,#0e968a));border-color:var(--accent,#0e968a);color:var(--accent-ink,#fff);box-shadow:0 6px 16px color-mix(in srgb,var(--accent,#0e968a) 25%,transparent)}
    .ap-btn.ghost{background:transparent}
    .ap-foot{font-size:.72rem;color:var(--text-dim,#64748b);margin-left:auto;display:flex;align-items:center;gap:.5rem}
    .ap-foot:before{content:"";width:7px;height:7px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 4px rgba(34,197,94,.14)}

    .ap-table-wrap{overflow:auto;max-height:52vh;border:1px solid var(--border,var(--line,#dde3ea));border-radius:14px;background:var(--surface,#fff);overscroll-behavior:contain;-webkit-overflow-scrolling:touch;transform:translateZ(0)}
    .ap-table{width:100%;border-collapse:separate;border-spacing:0;font-size:.8rem;min-width:860px}
    .ap-table th{position:sticky;top:0;z-index:1;background:linear-gradient(180deg,var(--surface-2,#f3f6f9),color-mix(in srgb,var(--surface-2,#f3f6f9) 92%,var(--surface,#fff)));
      font-size:.63rem;text-transform:uppercase;letter-spacing:.1em;color:var(--text-dim,#64748b);font-weight:800;padding:.85rem 1rem;text-align:left;
      border-bottom:1px solid var(--border,var(--line,#dde3ea));white-space:nowrap}
    .ap-table td{padding:.8rem 1rem;border-bottom:1px solid color-mix(in srgb,var(--border,var(--line,#dde3ea)) 70%,transparent);vertical-align:middle;color:var(--text,#16202b)}
    .ap-table tbody tr{cursor:pointer}
    .ap-table tbody tr:hover{background:color-mix(in srgb,var(--accent,#0e968a) 6%,transparent)}
    .ap-table tbody tr:last-child td{border-bottom:none}
    .ap-pill{display:inline-flex;align-items:center;gap:.35rem;padding:.28rem .65rem;border-radius:999px;font-size:.66rem;font-weight:800;white-space:nowrap;letter-spacing:.01em}
    .ap-pill.live{background:color-mix(in srgb,var(--danger,#ef4444) 12%,transparent);color:var(--danger,#ef4444);border:1px solid color-mix(in srgb,var(--danger,#ef4444) 22%,transparent)}
    .ap-pill.live .pdot{width:6px;height:6px;border-radius:50%;background:currentColor;animation:apRing 1.4s infinite}
    .ap-pill.kind{background:var(--surface-2,#f3f6f9);color:var(--text-dim,#64748b);border:1px solid var(--border,var(--line,#dde3ea))}
    .ap-pill.kind.fault{background:color-mix(in srgb,#f59e0b 12%,transparent);color:#b45309;border-color:color-mix(in srgb,#f59e0b 25%,transparent)}
    .ap-avatar{width:2.1rem;height:2.1rem;border-radius:10px;display:flex;align-items:center;justify-content:center;
      font-size:1rem;background:linear-gradient(180deg,color-mix(in srgb,var(--danger,#ef4444) 14%,var(--surface,#fff)),color-mix(in srgb,var(--danger,#ef4444) 6%,var(--surface,#fff)));
      border:1px solid color-mix(in srgb,var(--danger,#ef4444) 18%,var(--border,transparent));flex-shrink:0}
    .ap-devname{font-weight:700;color:var(--text,#16202b);font-size:.84rem}
    .ap-devmeta{font-size:.67rem;color:var(--text-dim,#64748b);margin-top:2px;text-transform:capitalize}
    .ap-loc{font-size:.75rem;color:var(--text-dim,#64748b);line-height:1.45}
    .ap-loc strong{color:var(--text,#16202b);font-weight:600}
    .ap-msg{font-size:.78rem;color:var(--text,#16202b);line-height:1.45}
    .ap-msg .code{display:inline-block;margin-left:.35rem;font-size:.67rem;color:var(--text-dim,#64748b);font-family:ui-monospace,SFMono-Regular,monospace}
    .ap-time{font-size:.74rem;color:var(--text-dim,#64748b);white-space:nowrap;font-variant-numeric:tabular-nums}
    .ap-empty{padding:3.5rem 1rem;text-align:center;color:var(--text-dim,#64748b)}
    .ap-empty .ico{width:4rem;height:4rem;border-radius:16px;margin:0 auto .9rem;display:flex;align-items:center;justify-content:center;
      font-size:1.8rem;background:color-mix(in srgb,var(--ok,#22c55e) 12%,var(--surface,#fff));border:1px solid color-mix(in srgb,var(--ok,#22c55e) 25%,transparent)}
    .ap-empty .t{font-weight:700;color:var(--text,#16202b);margin-bottom:.25rem}
    @keyframes apRing{0%,100%{opacity:1}50%{opacity:.25}}
    @media (max-width:800px){.ap-kpis{grid-template-columns:1fr}.ap-hero-inner{flex-wrap:wrap}.ap-hero-actions{margin-left:0}}
  `;

  var MODAL_HTML = `
    <div class="ap-shell">
      <div class="ap-hero">
        <div class="ap-hero-inner">
          <div class="ap-head-icon">🚨</div>
          <div style="min-width:0;flex:1">
            <div class="ap-eyebrow">Live monitoring <span class="ap-livepill"><span class="dot"></span>LIVE</span></div>
            <h3 class="ap-title">Active Faults</h3>
            <div class="ap-sub">Abhi chal rahe faults — device par click karke uska inverter page kholein</div>
          </div>
          <div class="ap-hero-actions">
            <button id="apClose" class="ap-close" title="Close">×</button>
          </div>
        </div>
      </div>
      <div class="ap-kpis">
        <div class="ap-kpi danger"><div class="ico">⚡</div><div class="meta"><div class="lbl">Active faults</div><div class="val" id="apKpiFaults">—</div></div></div>
        <div class="ap-kpi warn"><div class="ico">🖥️</div><div class="meta"><div class="lbl">Devices affected</div><div class="val" id="apKpiDevs">—</div></div></div>
        <div class="ap-kpi info"><div class="ico">🏷️</div><div class="meta"><div class="lbl">Fault codes</div><div class="val" id="apKpiCodes">—</div></div></div>
      </div>
      <div class="ap-body">
        <div class="ap-tools">
          <button id="apHistory" class="ap-btn primary">📜 Fault History</button>
          <button id="apRefresh" class="ap-btn ghost">↻ Refresh</button>
          <span id="apFoot" class="ap-foot">Loading…</span>
        </div>
        <div class="ap-table-wrap">
          <table class="ap-table">
            <thead><tr><th>Device</th><th>Location</th><th>Fault type</th><th>Detail</th><th>Started</th><th>Duration</th><th style="text-align:right">Action</th></tr></thead>
            <tbody id="apRows"><tr><td colspan="7"><div class="ap-empty"><div class="ico">⏳</div><div class="t">Loading live faults…</div></div></td></tr></tbody>
          </table>
        </div>
      </div>
    </div>`;

  function inject() {
    if (!document.getElementById(CSS_ID)) {
      var st = document.createElement("style");
      st.id = CSS_ID; st.textContent = CSS;
      document.head.appendChild(st);
    }
    if (!document.getElementById(MODAL_ID)) {
      var m = document.createElement("div");
      m.id = MODAL_ID; m.className = "modal-wrap";
      m.innerHTML = MODAL_HTML;
      document.body.appendChild(m);
      m.addEventListener("click", function (e) {
        if (e.target.id === MODAL_ID) close();
      });
    }
  }

  function el(id) { return document.getElementById(id); }
  function open() { inject(); el(MODAL_ID).classList.add("open"); load(); }
  function close() { var m = el(MODAL_ID); if (m) m.classList.remove("open"); }
  function apTime(v) {
    if (!v) return "—";
    try { return new Date(v).toLocaleString(); } catch (e) { return String(v).slice(0, 16); }
  }
  function apDuration(ts) {
    if (!ts) return "—";
    var ms = Date.now() - new Date(ts).getTime();
    if (!isFinite(ms) || ms < 0) return "—";
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60);
    return h ? h + "h " + (m % 60) + "m" : m + "m";
  }

  async function load() {
    var box = el("apRows"); if (!box) return;
    try {
      var r = await fetch("/api/alarms?limit=500&state=live", { cache: "no-store" });
      if (r.status === 401) { location.href = "/login"; return; }
      var d = await r.json();
      var list = (d.alarms || []).filter(function (a) { return !a.end; });
      var devs = {}, codes = {};
      list.forEach(function (a) { devs[a.inverter_id] = 1; if (a.value != null) codes[String(a.value)] = 1; });
      if (el("apKpiFaults")) el("apKpiFaults").textContent = list.length;
      if (el("apKpiDevs")) el("apKpiDevs").textContent = Object.keys(devs).length;
      if (el("apKpiCodes")) el("apKpiCodes").textContent = Object.keys(codes).length;
      if (el("apFoot")) el("apFoot").textContent = list.length + " active fault" + (list.length === 1 ? "" : "s") + " · updated " + new Date().toLocaleTimeString();
      if (!list.length) {
        box.innerHTML = '<tr><td colspan="7"><div class="ap-empty"><div class="ico">✅</div><div class="t">No active faults</div><div>Sab devices normal chal rahe hain.</div></div></td></tr>';
        return;
      }
      var kinds = { fault: ["⚡","Fault","fault"], disconnect: ["❌","Disconnect",""], disable: ["⏸","Disable",""],
        enable: ["✅","Enable",""], connect: ["🔌","Connect",""], value_high: ["⬆","High value",""], value_low: ["⬇","Low value",""] };
      box.innerHTML = list.map(function (a) {
        var k = kinds[a.kind] || ["•", a.kind || "Event", ""];
        var msg = a.message || a.fault_desc || "—";
        var code = (a.value != null && a.value !== "") ? ('<span class="code">Code: ' + a.value + '</span>') : "";
        var locPlant = (a.plant || "—");
        var locDept = (a.department || "—");
        return '<tr data-inv="' + a.inverter_id + '">' +
          '<td><div style="display:flex;align-items:center;gap:.7rem">' +
            '<div class="ap-avatar">' + (a.device_type === "weather" ? "⛅" : "⚡") + '</div><div style="min-width:0">' +
            '<div class="ap-devname">' + a.inverter + '</div>' +
            '<div class="ap-devmeta">' + (a.device_type || "inverter") + '</div>' +
          '</div></div></td>' +
          '<td><div class="ap-loc"><strong>' + locPlant + '</strong><br>' + locDept + '</div></td>' +
          '<td><span class="ap-pill kind ' + k[2] + '">' + k[0] + ' ' + k[1] + '</span></td>' +
          '<td style="max-width:26rem"><div class="ap-msg">' + msg + code + '</div></td>' +
          '<td><div class="ap-time">' + apTime(a.ts) + '</div></td>' +
          '<td><span class="ap-pill live"><span class="pdot"></span>' + apDuration(a.ts) + '</span></td>' +
          '<td style="text-align:right"><button class="ap-btn ghost" style="padding:.35rem .7rem;font-size:.72rem">Open ↗</button></td></tr>';
      }).join("");
      box.querySelectorAll("tr[data-inv]").forEach(function (tr) {
        tr.addEventListener("click", function () {
          var id = parseInt(tr.getAttribute("data-inv"), 10);
          if (!id) return;
          close();
          location.href = "/inverter?id=" + id;   // 100% wahi inverter page
        });
      });
    } catch (e) {
      box.innerHTML = '<tr><td colspan="7"><div class="ap-empty"><div class="ico">⚠️</div><div class="t">Failed to load faults</div><div>Refresh karke dobara try karein.</div></div></td></tr>';
    }
  }

  async function gate() {
    try {
      var me = await fetch("/api/me", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; });
      if (!me) return;
      var perms = Array.isArray(me.perms) ? me.perms : String(me.perms || "").split(",");
      var on = true;
      try { on = !!(await fetch("/api/settings", { cache: "no-store" }).then(function (r) { return r.json(); })).alarm_enabled; } catch (e) {}
      allowed = (me.role === "admin") || (perms.indexOf("alarm") >= 0 && on);
    } catch (e) { allowed = false; }
    document.querySelectorAll("[data-alarm-popup]").forEach(function (b) {
      b.style.display = allowed ? "" : "none";
    });
    if (!allowed) close();
  }

  async function badge() {
    if (!allowed) return;
    try {
      var d = await fetch("/api/alarms?state=live&limit=200", { cache: "no-store" }).then(function (r) { return r.json(); });
      var n = (d.alarms || []).length;
      document.querySelectorAll("[data-alarm-popup]").forEach(function (b) {
        var c = b.querySelector(".dashAlarmCnt");
        if (c) c.textContent = n > 99 ? "99+" : String(n);
        b.classList.toggle("has", n > 0);
      });
    } catch (e) {}
  }

  function wire() {
    document.querySelectorAll("[data-alarm-popup]").forEach(function (b) {
      if (b.dataset.apWired) return;
      b.dataset.apWired = "1";
      b.addEventListener("click", function (e) { e.preventDefault(); open(); });
    });
    var c = el("apClose"); if (c) c.onclick = close;
    var r = el("apRefresh"); if (r) r.onclick = load;
    var h = el("apHistory");
    if (h) h.onclick = function () {
      try { localStorage.setItem("almTab", "history"); } catch (e) {}
      close();
      location.href = "/alarms";
    };
  }

  document.addEventListener("DOMContentLoaded", function () {
    inject();
    gate().then(function () { wire(); badge(); });
  });
  setInterval(badge, 15000);
  window.openAlarmsPopup = open;
})();
