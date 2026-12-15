/* Floating chart tooltip — right of the cursor; at chart end → above cursor.
   Built-in canvas tooltip is clamped inside the canvas (Chart.js La/J fit),
   so near the chart edge it lands on the cursor. This external HTML tip can
   leave the chart box and only clamps to the browser viewport.

   NOTE: Chart.Tooltip here is the PLUGIN object (not the Va element class),
   so Chart.Tooltip.prototype is undefined — never touch it. */
(function () {
  var TIP_ID = "__sunCursorTip";

  function ensureEl() {
    var el = document.getElementById(TIP_ID);
    if (el) return el;
    el = document.createElement("div");
    el.id = TIP_ID;
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = [
      "position:fixed",
      "z-index:99999",
      "pointer-events:none",
      "display:none",
      "max-width:300px",
      "padding:8px 10px",
      "border-radius:8px",
      "border:1px solid #d7dee8",
      "background:#ffffff",
      "box-shadow:0 8px 24px rgba(15,23,42,.16)",
      "color:#1f2937",
      "font:11px/1.45 'IBM Plex Mono',ui-monospace,monospace",
      "white-space:nowrap",
      "box-sizing:border-box"
    ].join(";");
    document.body.appendChild(el);
    return el;
  }

  function hideEl(el) {
    el.style.display = "none";
    el.innerHTML = "";
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hasHover(chart, tip) {
    try {
      if (chart && typeof chart.getActiveElements === "function") {
        var a = chart.getActiveElements();
        if (a && a.length) return true;
      }
    } catch (e) {}
    try {
      if (tip && tip._active && tip._active.length) return true;
    } catch (e) {}
    return !!(tip && tip.opacity > 0 && tip.body && tip.body.length);
  }

  function externalTooltip(context) {
    var chart = context && context.chart;
    var tip = context && context.tooltip;
    var el;
    try {
      el = ensureEl();
      if (!tip || !tip.body || !tip.body.length || !hasHover(chart, tip)) {
        hideEl(el);
        return;
      }

      /* Bahut tags (jaise inverter ke 30+ strings/MPPT) par lambi single-column
         list viewport se bahar chali jati thi — values parh nahi sakte the.
         10+ items par 2-3 column grid me compact kar do (sab values dikhti
         hain, tip chhota rehta hai). */
      var nBody = (tip.body || []).length;
      var multi = nBody > 10;
      /* Mobile landscape (chhoti height ~390px): utni hi rows dikhao jitni
         screen me fit hongi, baaki values columns me baant do — tag values
         viewport se bahar nahi jayengi. Desktop par pehle jaisa hi. */
      var vh = window.innerHeight || 900;
      var maxRows = vh < 500 ? Math.max(8, Math.floor((vh - 90) / 15)) : 40;
      var cols = 1;
      if (multi) cols = Math.min(4, Math.max(2, Math.ceil(nBody / maxRows)));
      el.style.maxWidth = ["300px", "300px", "380px", "560px", "700px"][cols] || "300px";
      el.style.font = (multi && vh < 500)
        ? "10px/1.3 'IBM Plex Mono',ui-monospace,monospace"
        : "11px/1.45 'IBM Plex Mono',ui-monospace,monospace";

      var html = "";
      if (tip.title && tip.title.length) {
        html += '<div style="font:600 12px/1.3 \'IBM Plex Sans\',system-ui,sans-serif;margin:0 0 6px;color:#111827">' +
          tip.title.map(esc).join("<br>") + "</div>";
      }
      if (tip.beforeBody && tip.beforeBody.length) {
        html += '<div style="margin:0 0 4px;color:#6b7280">' +
          tip.beforeBody.map(esc).join("<br>") + "</div>";
      }
      if (multi) {
        html += '<div style="display:grid;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));column-gap:16px">';
      }
      tip.body.forEach(function (line, i) {
        var cols = (tip.labelColors && tip.labelColors[i]) || null;
        /* Tip card always white (#fff) — never use light/white body text. */
        var txt = "#374151";
        /* Prefer fill color: donut borderColor is often #fff, bar border is
           rgba(0,0,0,.1) — both invisible on the white card. */
        var dot = "#9ca3af";
        /* alphaOf: "#rrggbb" / "#rrggbbaa" / "rgb(a)" se opacity nikaalo.
           visible: rang safed/pardarshi to nahi. (Gradient object string nahi hota.) */
        function alphaOf(c) {
          if (!c || typeof c !== "string") return null;
          var m = c.match(/rgba?\(([^)]+)\)/);
          if (m) {
            var p = m[1].split(",");
            if (p.length > 3) { var a = parseFloat(p[3]); return isNaN(a) ? 1 : a; }
            return 1;
          }
          if (/^#[0-9a-f]{8}$/i.test(c)) return parseInt(c.slice(7, 9), 16) / 255;
          if (/^#[0-9a-f]{3,8}$/i.test(c)) return 1;
          return null;
        }
        function visible(c) {
          if (!c || typeof c !== "string") return false;
          var lc = c.toLowerCase();
          if (lc === "transparent") return false;
          if (/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(\.0+)?\s*\)$/.test(lc)) return false;
          if (lc === "#fff" || lc === "#ffffff" || lc === "white") return false;
          return true;
        }
        function solid(c) { var a = alphaOf(c); return a === null || a >= 0.45; }
        if (cols) {
          var bg = cols.backgroundColor;
          var bd = cols.borderColor;
          if (visible(bg) && solid(bg)) {
            dot = bg;                     // opaq / solid fill — behtareen
          } else if (visible(bd) && solid(bd)) {
            dot = bd;                     // halka fill -> line ka solid border colour
          } else if (visible(bg)) {
            dot = bg;                     // koi aur option nahi
          }
        }
        var lines = (line && line.lines) || (typeof line === "string" ? [line] : []);
        lines.forEach(function (s) {
          html += '<div style="display:flex;align-items:center;gap:6px;margin:' + (multi ? 1 : 2) + 'px 0">' +
            '<span style="width:8px;height:8px;border-radius:50%;background:' + esc(dot) +
            ';flex:0 0 auto;box-shadow:0 0 0 1px rgba(0,0,0,.06)"></span>' +
            '<span style="color:' + esc(txt) + '">' + esc(s) + "</span></div>";
        });
        if (line && line.after && line.after.length) {
          html += '<div style="color:#6b7280">' + line.after.map(esc).join("<br>") + "</div>";
        }
      });
      if (multi) html += "</div>";
      if (tip.afterBody && tip.afterBody.length) {
        html += '<div style="margin-top:4px;color:#6b7280">' +
          tip.afterBody.map(esc).join("<br>") + "</div>";
      }
      if (tip.footer && tip.footer.length) {
        html += '<div style="margin-top:6px;font-weight:600;color:#111827">' +
          tip.footer.map(esc).join("<br>") + "</div>";
      }
      if (!html) {
        hideEl(el);
        return;
      }

      el.innerHTML = html;
      el.style.display = "block";
      el.style.left = "0px";
      el.style.top = "0px";

      var rect = chart && chart.canvas ? chart.canvas.getBoundingClientRect() : null;
      if (!rect) {
        hideEl(el);
        return;
      }

      /* Live update caret ko reset kar sakta hai — pointer se anchor lo. */
      var ptr = window.__sunLastPointer;
      var ax, ay;
      if (ptr && ptr.clientX != null) {
        ax = ptr.clientX - rect.left;
        ay = ptr.clientY - rect.top;
        if (ax < -20 || ax > rect.width + 20 || ay < -40 || ay > rect.height + 40) {
          ax = tip.caretX != null ? tip.caretX : (tip.x || 0);
          ay = tip.caretY != null ? tip.caretY : (tip.y || 0);
        }
      } else {
        ax = tip.caretX != null ? tip.caretX : (tip.x || 0);
        ay = tip.caretY != null ? tip.caretY : (tip.y || 0);
      }
      var ep = tip._eventPosition;
      if ((!ptr || ptr.clientX == null) && ep && ep.x != null) {
        ax = ep.x;
        ay = ep.y;
      }
      var anchorX = rect.left + ax;
      var anchorY = rect.top + ay;
      var w = el.offsetWidth;
      var h = el.offsetHeight;
      var vw = window.innerWidth;
      var vh = window.innerHeight;
      var pad = 6;
      var gap = 14;
      var protect = 10;

      var nearEnd = (ax >= rect.width - 100) || (anchorX + gap + w > vw - pad);
      var left, top;
      var allowNegTop = false;

      if (nearEnd) {
        left = anchorX - w / 2;
        if (left < pad) left = pad;
        /* End par tip point ke theek UPAR (bottom = anchorY - gap). Top negative
           ho sakta hai — point cover nahi hona chahiye. */
        top = anchorY - h - gap;
        allowNegTop = true;
        if (top + h > vh - pad) top = vh - pad - h;
        if (top + h > anchorY - protect && anchorY + gap + h <= vh - pad) {
          top = anchorY + gap;
          allowNegTop = false;
        }
      } else {
        left = anchorX + gap;
        top = anchorY - h / 2;
        if (left + w > vw - pad) {
          left = anchorX - w / 2;
          if (left < pad) left = pad;
        }
        if (top < pad) top = pad;
        if (top + h > vh - pad) top = Math.max(pad, vh - h - pad);
        if (top + h > anchorY - protect && top < anchorY + protect) {
          if (anchorY - h - gap + pad <= vh) {
            top = anchorY - h - gap;
            allowNegTop = true;
          } else {
            top = anchorY + gap;
          }
        }
      }

      if (left + w > vw - pad) left = Math.max(pad, vw - w - pad);
      if (left < pad) left = pad;
      if (top + h > vh - pad) top = vh - pad - h;
      if (!allowNegTop && top < pad) top = pad;

      var covers = (left < anchorX + protect) && (left + w > anchorX - protect) &&
                   (top < anchorY + protect) && (top + h > anchorY - protect);
      if (covers) {
        if (anchorX - w - gap >= pad) {
          left = anchorX - w - gap;
          top = anchorY - h / 2;
          allowNegTop = false;
        } else if (anchorY - h - gap + pad <= vh) {
          left = Math.min(Math.max(pad, anchorX - w / 2), vw - w - pad);
          top = anchorY - h - gap;
          allowNegTop = true;
        } else {
          left = Math.min(Math.max(pad, anchorX - w / 2), vw - w - pad);
          top = anchorY + gap;
          allowNegTop = false;
        }
        if (left < pad) left = pad;
        if (top + h > vh - pad) top = vh - pad - h;
        if (!allowNegTop && top < pad) top = pad;
      }

      el.style.left = Math.round(left) + "px";
      el.style.top = Math.round(top) + "px";
    } catch (e) {
      try { if (el) hideEl(el); } catch (e2) {}
    }
  }

  /* Export FIRST so proTooltip() can pick it up even if Chart is not ready. */
  window.__sunExternalTooltip = externalTooltip;

  /* Overview par chart .update() caret hila deta hai — hamesha fresh pointer rakho. */
  window.__sunLastPointer = null;
  if (window.addEventListener) {
    window.addEventListener("pointermove", function (e) {
      window.__sunLastPointer = { clientX: e.clientX, clientY: e.clientY, t: Date.now() };
    }, true);
    window.addEventListener("pointerdown", function (e) {
      window.__sunLastPointer = { clientX: e.clientX, clientY: e.clientY, t: Date.now() };
    }, true);
    document.addEventListener("mouseleave", function () {
      window.__sunLastPointer = null;
    }, true);
  }

  function register() {
    try {
      if (!window.Chart || !Chart.Tooltip || !Chart.Tooltip.positioners) return;
      Chart.Tooltip.positioners.cursorSide = function (items, evt) {
        if (evt && evt.x != null && evt.y != null) {
          this.__sunLastEvt = evt;
          return { x: evt.x + 2, y: evt.y, xAlign: "left", yAlign: "center" };
        }
        if (this.__sunLastEvt && this.__sunLastEvt.x != null) {
          return {
            x: this.__sunLastEvt.x + 2, y: this.__sunLastEvt.y,
            xAlign: "left", yAlign: "center"
          };
        }
        if (items && items.length && items[0].element) {
          return {
            x: items[0].element.x, y: items[0].element.y,
            xAlign: "left", yAlign: "center"
          };
        }
        return false;
      };
      Chart.defaults.plugins = Chart.defaults.plugins || {};
      Chart.defaults.plugins.tooltip = Chart.defaults.plugins.tooltip || {};
      var t = Chart.defaults.plugins.tooltip;
      t.position = "cursorSide";
      t.xAlign = "left";
      t.yAlign = "center";
      t.caretPadding = 8;
      t.animation = false;
      /* enabled:false -> canvas draw skipped (e.enabled); external still runs. */
      t.enabled = false;
      t.external = externalTooltip;
    } catch (e) {}
  }

  if (window.Chart) register();
  else document.addEventListener("DOMContentLoaded", register);
})();
