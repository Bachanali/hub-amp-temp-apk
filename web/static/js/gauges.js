/* ===========================================================================
   HubGauge — lightweight, dependency-free interactive SVG gauges
   ---------------------------------------------------------------------------
   Features:
     • 270° radial dial with graduated ticks + numeric scale
     • coloured zone bands (Low / Ideal / High … per-metric)
     • animated needle that eases toward the target every frame
     • live value + unit in the centre, colour follows the active zone
     • hover: tooltip with exact reading, zone name and full range + soft glow
     • compass mode (0–360°) for wind direction with N/E/S/W rose
   No canvas resize loops — pure SVG with a fixed viewBox stays rock-stable.
   =========================================================================== */
(function (global) {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const cvar = (n, fb) =>
    (getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fb);

  // one shared tooltip for every gauge on the page
  let tip = null;
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement("div");
    tip.className = "hg-tip";
    document.body.appendChild(tip);
    return tip;
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const el = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const k in (attrs || {})) n.setAttribute(k, attrs[k]);
    return n;
  };
  // 0° = top, angle grows clockwise (screen coords, y-down)
  function polar(cx, cy, r, deg) {
    const a = (deg - 90) * Math.PI / 180;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  }
  function arcPath(cx, cy, r, a0, a1) {
    const p0 = polar(cx, cy, r, a0), p1 = polar(cx, cy, r, a1);
    const large = (a1 - a0) > 180 ? 1 : 0;
    return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} `
         + `A ${r} ${r} 0 ${large} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }
  const fmt = (v, d) => (v === null || v === undefined || isNaN(v))
    ? "—" : Number(v).toLocaleString(undefined,
        { minimumFractionDigits: d, maximumFractionDigits: d });

  const COMPASS = ["N","NNE","NE","ENE","E","ESE","SE","SSE",
                   "S","SSW","SW","WSW","W","WNW","NW","NNW"];
  const compassPt = (deg) => (deg == null || isNaN(deg))
    ? "—" : COMPASS[Math.round(((deg % 360) / 22.5)) % 16];

  /* ---------------------------------------------------------------- radial */
  function RadialGauge(mount, cfg) {
    const A0 = 225, SWEEP = 270;                 // opening centred at bottom
    const W = 220, H = 176, CX = 110, CY = 104, R = 74;
    const min = cfg.min, max = cfg.max, dec = cfg.decimals || 0;
    const zones = cfg.zones || [];
    const valToAng = (v) => A0 + (clamp(v, min, max) - min) / (max - min) * SWEEP;
    const zoneOf = (v) => {
      for (const z of zones) if (v <= z.to) return z;
      return zones[zones.length - 1] || { color: cfg.color, name: "" };
    };

    mount.classList.add("hg");
    mount.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "hg-svg" });

    // track
    svg.appendChild(el("path", {
      d: arcPath(CX, CY, R, A0, A0 + SWEEP), class: "hg-track",
      fill: "none", "stroke-width": 13, "stroke-linecap": "round"
    }));
    // zone band (thin, sits just outside the track)
    let prev = min;
    for (const z of zones) {
      svg.appendChild(el("path", {
        d: arcPath(CX, CY, R + 11, valToAng(prev), valToAng(z.to)),
        fill: "none", stroke: z.color, "stroke-width": 3, opacity: .9,
        "stroke-linecap": "butt"
      }));
      prev = z.to;
    }
    // ticks + scale labels
    const majors = 6;
    for (let i = 0; i <= majors; i++) {
      const ang = A0 + (SWEEP * i / majors);
      const o = polar(CX, CY, R + 4, ang), inn = polar(CX, CY, R - 6, ang);
      svg.appendChild(el("line", {
        x1: o.x, y1: o.y, x2: inn.x, y2: inn.y, class: "hg-tick", "stroke-width": 1.6
      }));
      const lp = polar(CX, CY, R - 15, ang);
      const t = el("text", { x: lp.x, y: lp.y + 3, class: "hg-scale",
        "text-anchor": "middle" });
      t.textContent = fmt(min + (max - min) * i / majors, (max - min) >= 10 ? 0 : dec);
      svg.appendChild(t);
      // minor ticks
      if (i < majors) for (let j = 1; j < 5; j++) {
        const ma = ang + (SWEEP / majors) * (j / 5);
        const p1 = polar(CX, CY, R + 3, ma), p2 = polar(CX, CY, R - 2, ma);
        svg.appendChild(el("line", {
          x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, class: "hg-tick-m", "stroke-width": .8
        }));
      }
    }
    // progress arc (coloured fill up to value) — drawn on top of the track
    const prog = el("path", { class: "hg-prog", fill: "none",
      "stroke-width": 13, "stroke-linecap": "round" });
    svg.appendChild(prog);

    // needle + hub
    const needle = el("path", { class: "hg-needle" });
    const hub = el("circle", { cx: CX, cy: CY, r: 7, class: "hg-hub" });
    const hub2 = el("circle", { cx: CX, cy: CY, r: 2.6, class: "hg-hub2" });
    svg.appendChild(needle); svg.appendChild(hub); svg.appendChild(hub2);

    // centre value + unit
    const valT = el("text", { x: CX, y: CY + 44, class: "hg-val", "text-anchor": "middle" });
    const unitT = el("text", { x: CX, y: CY + 60, class: "hg-unit", "text-anchor": "middle" });
    valT.textContent = "—"; unitT.textContent = cfg.unit || "";
    svg.appendChild(valT); svg.appendChild(unitT);

    mount.appendChild(svg);

    const cap = document.createElement("div");
    cap.className = "hg-cap"; cap.textContent = cfg.label || "";
    mount.appendChild(cap);

    const badge = document.createElement("div");
    badge.className = "hg-badge";
    badge.innerHTML = `<span class="hg-badge-dot"></span><span class="hg-badge-txt">—</span>`;
    mount.appendChild(badge);

    function needlePath(ang) {
      const tipP = polar(CX, CY, R - 8, ang);
      const bl = polar(CX, CY, 5, ang - 90);
      const br = polar(CX, CY, 5, ang + 90);
      const tail = polar(CX, CY, 14, ang + 180);
      return `M ${bl.x.toFixed(2)} ${bl.y.toFixed(2)} `
           + `L ${tipP.x.toFixed(2)} ${tipP.y.toFixed(2)} `
           + `L ${br.x.toFixed(2)} ${br.y.toFixed(2)} `
           + `L ${tail.x.toFixed(2)} ${tail.y.toFixed(2)} Z`;
    }

    let curAng = A0, curVal = min, target = null, raf = null;
    function render(ang, val) {
      needle.setAttribute("d", needlePath(ang));
      prog.setAttribute("d", arcPath(CX, CY, R, A0, ang));
      const z = zoneOf(val);
      prog.setAttribute("stroke", z.color);
      needle.setAttribute("fill", z.color);
      valT.setAttribute("fill", z.color);
      valT.textContent = fmt(val, dec);
    }
    function step() {
      const angTgt = valToAng(target);
      curAng += (angTgt - curAng) * 0.18;
      curVal += (target - curVal) * 0.18;
      if (Math.abs(angTgt - curAng) < 0.15) { curAng = angTgt; curVal = target; }
      render(curAng, curVal);
      if (curAng !== angTgt) raf = requestAnimationFrame(step);
      else raf = null;
    }

    // hover tooltip
    mount.addEventListener("mousemove", (e) => {
      const t = ensureTip();
      const z = zoneOf(target == null ? min : target);
      const shown = target == null ? "—" : fmt(target, dec);
      t.innerHTML =
        `<b>${cfg.label}</b><span class="hg-tip-v" style="color:${z.color}">`
        + `${shown} ${cfg.unit || ""}</span>`
        + `<span class="hg-tip-s">${z.name ? "Status: " + z.name : ""}</span>`
        + `<span class="hg-tip-r">Range ${fmt(min, 0)}–${fmt(max, 0)} ${cfg.unit || ""}</span>`;
      t.style.display = "block";
      t.style.left = (e.clientX + 14) + "px";
      t.style.top = (e.clientY + 14) + "px";
      mount.classList.add("hg-hot");
    });
    mount.addEventListener("mouseleave", () => {
      if (tip) tip.style.display = "none";
      mount.classList.remove("hg-hot");
    });

    render(A0, min);
    return {
      set(v) {
        if (v === null || v === undefined || isNaN(v)) {
          valT.textContent = "—";
          badge.querySelector(".hg-badge-txt").textContent = "no data";
          badge.querySelector(".hg-badge-dot").style.background = cvar("--offline", "#94a3b8");
          badge.style.color = cvar("--text-dim", "#64748b");
          return;
        }
        target = clamp(v, min, max);
        const z = zoneOf(target);
        badge.querySelector(".hg-badge-txt").textContent = z.name || "";
        badge.querySelector(".hg-badge-dot").style.background = z.color;
        badge.style.color = z.color;
        if (!raf) raf = requestAnimationFrame(step);
      }
    };
  }

  /* --------------------------------------------------------------- compass */
  function CompassGauge(mount, cfg) {
    const W = 220, H = 176, CX = 110, CY = 92, R = 72;
    mount.classList.add("hg");
    mount.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "hg-svg" });

    svg.appendChild(el("circle", { cx: CX, cy: CY, r: R, class: "hg-track",
      fill: "none", "stroke-width": 11 }));

    // cardinal + inter-cardinal ticks & letters
    const labels = { 0: "N", 90: "E", 180: "S", 270: "W" };
    for (let d = 0; d < 360; d += 15) {
      const major = d % 45 === 0;
      const o = polar(CX, CY, R + 3, d);
      const inn = polar(CX, CY, R - (major ? 10 : 5), d);
      svg.appendChild(el("line", {
        x1: o.x, y1: o.y, x2: inn.x, y2: inn.y,
        class: major ? "hg-tick" : "hg-tick-m", "stroke-width": major ? 1.6 : .8
      }));
      if (labels[d]) {
        const lp = polar(CX, CY, R - 21, d);
        const t = el("text", { x: lp.x, y: lp.y + 4, class: "hg-rose",
          "text-anchor": "middle" });
        t.textContent = labels[d];
        svg.appendChild(t);
      }
    }
    // Compass needle: DO hisse — pointing wala hissa (arrowhead + shaft) accent
    // rang me, ulta (tail) halka grey. Is se saaf pata chalta hai ke hawa kis
    // taraf ka rukh kar rahi hai. valT ko center se neeche kar diya taake needle
    // ke beech na aaye.
    const tail = el("path", { class: "hg-arrow-tail" });
    const arrow = el("path", { class: "hg-arrow" });
    const hub = el("circle", { cx: CX, cy: CY, r: 7, class: "hg-hub" });
    const hub2 = el("circle", { cx: CX, cy: CY, r: 2.6, class: "hg-hub2" });
    svg.appendChild(tail); svg.appendChild(arrow);
    svg.appendChild(hub); svg.appendChild(hub2);
    mount.appendChild(svg);

    const cap = document.createElement("div");
    cap.className = "hg-cap"; cap.textContent = cfg.label || "Wind Direction";
    mount.appendChild(cap);
    const badge = document.createElement("div");
    badge.className = "hg-badge";
    badge.innerHTML = `<span class="hg-badge-dot"></span><span class="hg-badge-txt">—</span>`;
    mount.appendChild(badge);

    // deg frame me point: `along` = center se needle-axis par doori, `perp` =
    // axis ke 90° par doori. Is se saaf arrowhead + patli shaft banti hai.
    function pt(deg, along, perp) {
      const a = (deg - 90) * Math.PI / 180;
      const ux = Math.cos(a), uy = Math.sin(a);   // needle axis (deg ki taraf)
      const px = -uy, py = ux;                     // 90° perpendicular
      return { x: CX + along * ux + perp * px, y: CY + along * uy + perp * py };
    }
    const P = (deg, a, pp) => { const q = pt(deg, a, pp); return `${q.x.toFixed(2)} ${q.y.toFixed(2)}`; };

    // Pointing hissa: nukeela arrowhead + patli shaft (deg ki taraf).
    function headPath(deg) {
      return `M ${P(deg, R - 12, 0)} `        // sharp tip
           + `L ${P(deg, R - 34, 9)} `        // arrowhead right base
           + `L ${P(deg, R - 34, 3)} `        // shaft right (top)
           + `L ${P(deg, 2, 3)} `             // shaft right (bottom)
           + `L ${P(deg, 2, -3)} `            // shaft left (bottom)
           + `L ${P(deg, R - 34, -3)} `       // shaft left (top)
           + `L ${P(deg, R - 34, -9)} Z`;     // arrowhead left base
    }
    // Ulta hissa: chhota grey tail — balance ke liye; direction hamesha head.
    function tailPath(deg) {
      return `M ${P(deg, 2, 3)} L ${P(deg, 2, -3)} L ${P(deg, -(R - 40), 0)} Z`;
    }
    let cur = 0, target = null, raf = null;
    function draw(deg) {
      arrow.setAttribute("d", headPath(deg));
      tail.setAttribute("d", tailPath(deg));
    }
    function step() {
      // shortest-path rotation
      let diff = ((target - cur + 540) % 360) - 180;
      cur += diff * 0.16;
      if (Math.abs(diff) < 0.3) cur = target;
      draw(cur);
      if (cur !== target) raf = requestAnimationFrame(step);
      else raf = null;
    }
    draw(0);
    arrow.setAttribute("fill", cfg.color || "#9333ea");

    mount.addEventListener("mousemove", (e) => {
      const t = ensureTip();
      const shown = target == null ? "—" : Math.round(target);
      t.innerHTML = `<b>${cfg.label || "Wind Direction"}</b>`
        + `<span class="hg-tip-v" style="color:${cfg.color}">${shown}° ${compassPt(target)}</span>`
        + `<span class="hg-tip-r">0–360°</span>`;
      t.style.display = "block";
      t.style.left = (e.clientX + 14) + "px";
      t.style.top = (e.clientY + 14) + "px";
      mount.classList.add("hg-hot");
    });
    mount.addEventListener("mouseleave", () => {
      if (tip) tip.style.display = "none";
      mount.classList.remove("hg-hot");
    });

    return {
      set(v) {
        if (v === null || v === undefined || isNaN(v)) {
          badge.querySelector(".hg-badge-txt").textContent = "no data";
          badge.querySelector(".hg-badge-dot").style.background = cvar("--offline", "#94a3b8");
          badge.style.color = cvar("--text-dim", "#64748b");
          return;
        }
        target = ((v % 360) + 360) % 360;
        const pt = compassPt(target);
        badge.querySelector(".hg-badge-txt").textContent = `${Math.round(target)}° ${pt}`;
        badge.querySelector(".hg-badge-dot").style.background = cfg.color || "#9333ea";
        badge.style.color = cfg.color || "#9333ea";
        if (!raf) raf = requestAnimationFrame(step);
      }
    };
  }

  global.HubGauge = {
    create(mount, cfg) {
      if (typeof mount === "string") mount = document.getElementById(mount);
      if (!mount) return { set() {} };
      return cfg.compass ? CompassGauge(mount, cfg) : RadialGauge(mount, cfg);
    },
    compassPoint: compassPt
  };
})(window);
