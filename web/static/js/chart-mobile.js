/* 🔔 patch87/90 — Chart legends: portrait dropdown, landscape native.
   Orientation change par BINA refresh ke switch hota hai. */
(function(){
  if(!window.Chart) return;
  const portrait=()=>!!(window.matchMedia&&window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<600);
  function swatch(c){ return c==="transparent"?"#888":(String(c||"#888").slice(0,7)); }

  function removeDropdown(chart){
    if(!chart.__mobileLegend) return;
    try{ chart.__mobileLegend.remove(); }catch(e){}
    chart.__mobileLegend=null; chart.__mobileLegendSig=null;
  }
  function addDropdown(chart){
    /* Series/slices badal jayein (mppt metric switch, plant/dept change)
       to purani list STALE ho jati thi (16 series the magar 3 rows) —
       signature se check kar ke naya banao. */
    const _cv0=chart.canvas;
    if(chart.__mobileLegend){
      const _ds0=chart.data.datasets||[], _lb0=chart.data.labels||[];
      const _pie0=(chart.config&&chart.config.type==="doughnut")||(chart.config&&chart.config.type==="pie");
      const _it0=_ds0.length>1 ? _ds0.map(d=>d.label||"") : (_pie0&&_lb0.length>1 ? _lb0.map(String) : []);
      const _sig0=_it0.join("|");
      if(_sig0 && _sig0===chart.__mobileLegendSig) return true;
      removeDropdown(chart);
    }
    const cv=chart.canvas; if(!cv||!cv.parentElement) return;
    const box=cv.parentElement;
    if(getComputedStyle(box).position==='static') box.style.position='relative';
    const ds=chart.data.datasets||[], labels=chart.data.labels||[];
    /* Single-dataset LINE/BAR charts (jaise tag charts) par labels fallback
       TIME-STAMPS ki deewar bana deta tha — wo kisi kaam ka nahi. Sirf
       doughnut/pie ke liye slice-fallback meaningful hai. Baaki single-dataset
       charts native legend par hi rehte hain. */
    const isPie=(chart.config&&chart.config.type==="doughnut")||(chart.config&&chart.config.type==="pie");
    const items=ds.length>1
      ? ds.map((d,i)=>({label:d.label||("Series "+(i+1)),color:d.borderColor||d.backgroundColor,i,kind:"ds"}))
      : (isPie && labels.length>1)
        ? labels.map((l,i)=>({label:String(l),color:(ds[0]&&(ds[0].backgroundColor&&ds[0].backgroundColor[i]||ds[0].borderColor))||"#888",i,kind:"data"}))
        : [];
    if(!items.length){ return false; }
    const det=document.createElement("details");
    det.className="chart-legend-dd hdr";
    det.innerHTML="<summary>Legend ▾</summary><div class='chart-legend-body'></div>";
    const body=det.querySelector(".chart-legend-body");
    items.forEach(it=>{
      const row=document.createElement("label");
      const cb=document.createElement("input"); cb.type="checkbox";
      /* checked = visible. getDataVisibility TRUE = slice/data VISIBLE hai
         (pehle ! laga tha -> ulte checkboxes default unchecked dikhte the). */
      cb.checked=it.kind==="ds"?!ds[it.i].hidden:!!chart.getDataVisibility(it.i);
      /* 🔔 Box ka VISUAL ek plain SPAN par hai (input form-control har device
         par alag paint hota tha — kuch phones par portrait me bilkul flat!
         Input sirf tap ke liye chhupa rehta hai; span hamesha paint hota hai). */
      const bx=document.createElement("span"); bx.className="lg-cbx";
      const sp=document.createElement("span"); sp.className="chart-legend-sw"; sp.style.background=swatch(it.color);
      const tx=document.createElement("span"); tx.textContent=it.label;
      cb.addEventListener("change",()=>{
        if(it.kind==="ds") ds[it.i].hidden=!cb.checked;
        else chart.toggleDataVisibility(it.i);
        chart.update("none");
      });
      row.appendChild(cb);row.appendChild(bx);row.appendChild(sp);row.appendChild(tx);body.appendChild(row);
    });
    /* 🔔 Legend dropdown ko chart ke HEADER me rakho — period select / export
       button (doosre dropdowns) ke saath EK hi line me. Har chart par same
       jagah; plot area par ab float nahi karta. Header na mile (koi badi
       structure) to purana in-chart position fallback. */
    let host=null;
    try{
      /* SIRF apna card: canvas se upar pehli card-like element jo is ke
         siwa koi doosra canvas NA rakhti ho. Shared wrapper (jaise #tagCharts
         ka bada card) chhod do — warna doosre charts ke dropdowns ghalat
         header me chale jate the. */
      let el=cv.parentElement;
      while(el && el!==document.body){
        var cls=String(el.className||"");
        if(/chart-card|chartcard|surface/.test(cls)){
          if(el.querySelectorAll("canvas").length<=1){
            host=el.querySelector(":scope > .flex") || el.querySelector(".flex.flex-wrap");
          }
          break;   // shared wrapper -> host null -> in-chart fallback
        }
        el=el.parentElement;
      }
    }catch(e){}
    (host||box).appendChild(det); chart.__mobileLegend=det;
    try{ chart.__mobileLegendSig=items.map(function(x){return x.label;}).join("|"); }catch(e){}
    /* 🔔 Panel hamesha viewport ke ANDAR khule:
       - Neeche jagah na ho (fold ke paas) -> UPAR kholo
       - Portrait me header wrap hone se dd left me hota hai aur panel
         right:0 anchor se viewport se BAHAR (left) nikal jata tha —
         checkbox har row ka pehla element hai, wo screen se kat jata tha
         (text dikhta tha, box nahi!). Ab left/right clamp bhi. */
    det.addEventListener("toggle",function(){
      if(!det.open) return;
      try{
        body.style.top="100%"; body.style.bottom="auto";
        body.style.right="0";   body.style.left="auto";
        var rb=body.getBoundingClientRect();
        if(rb.bottom>window.innerHeight-8){ body.style.top="auto"; body.style.bottom="100%"; }
        if(rb.left<4){ body.style.left="0"; body.style.right="auto"; }
        else if(rb.right>window.innerWidth-4){ body.style.right="0"; body.style.left="auto"; }
      }catch(e){}
    });
    return true;
  }

  // 🔔 patch94 — har chart ki ORIGINAL (desktop) tick settings pehle save karo.
  // Portrait me compact apply; landscape/desktop me EXACT wapas restore —
  // is se line charts ke labels rotate (50°) karke clear dikhte hain.
  function snapTicks(chart){
    if(chart.__tickOrig) return;
    const xs=(chart.config&&chart.config.options&&chart.config.options.scales&&chart.config.options.scales.x)||{};
    const ys=(chart.config&&chart.config.options&&chart.config.options.scales&&chart.config.options.scales.y)||{};
    const xt=xs.ticks||{}, yt=ys.ticks||{};
    chart.__tickOrig={
      x:{autoSkip:xt.autoSkip,maxTicksLimit:xt.maxTicksLimit,maxRotation:xt.maxRotation,
         minRotation:xt.minRotation,padding:xt.padding,font:xt.font,callback:xt.callback},
      y:{maxTicksLimit:yt.maxTicksLimit,font:yt.font}
    };
  }
  function putTick(t,o){
    Object.keys(o).forEach(k=>{
      if(o[k]===undefined){ try{ delete t[k]; }catch(e){ t[k]=undefined; } }
      else t[k]=o[k];
    });
  }
  function sync(chart){
    if(!chart.canvas) return;
    snapTicks(chart);
    const p=portrait();
    const orig=(chart.__legendOrig===undefined)?(chart.options&&chart.options.plugins&&chart.options.plugins.legend&&chart.options.plugins.legend.display!==false):chart.__legendOrig;
    chart.__legendOrig=orig;
    const xs=(chart.config&&chart.config.options&&chart.config.options.scales&&chart.config.options.scales.x)||{};
    const xt=xs.ticks||{};
    const ys=(chart.config&&chart.config.options&&chart.config.options.scales&&chart.config.options.scales.y)||{};
    const yt=ys.ticks||{};
    /* 🔔 Mobile landscape: SAB charts (bar/line/doughnut/pie) ka legend
       dropdown me — native legend ki lambi list chart ki height kha jati thi.
       Line charts (gen/eff/wx/trends) bhi ab isi tarah. Default saare select. */
    const lp=!p && !!window.matchMedia
      && window.matchMedia("(orientation: landscape)").matches
      && window.innerHeight<=500;
    if(p||lp){
      const added=orig?addDropdown(chart):false;
      if(added && chart.options&&chart.options.plugins&&chart.options.plugins.legend) chart.options.plugins.legend.display=false;
      // 🔔 patch97b — portrait LINE charts ki plot area chhoti (~170-260px) hoti hai;
      // 6 time-labels overlap karte the. Type ke hisaab se 3 (line) / 6 (bar).
      // afterInit se hi apply hota hai (chartArea tab available nahi hota).
      if(p){
      xt.maxTicksLimit=(chart.config&&chart.config.type==='line')?3:6;
      xt.autoSkip=true; xt.maxRotation=45; xt.minRotation=0;
      xt.padding=4; xt.font={size:8,family:"'IBM Plex Sans', system-ui, sans-serif"};
      // 🔔 patch98 — weather jaise charts ke "Nov 28, 12:01 AM" labels portrait me
      // time-only karo. Landscape/desktop par snapshot se ORIGINAL wapas aa jayega.
      xt.callback=function(v){ const z=String(this.getLabelForValue(v));
        return z.replace(/^[A-Za-z]{3}\s+\d{1,2},\s*/,""); };
      yt.maxTicksLimit=5; yt.font={size:8,family:"'IBM Plex Sans', system-ui, sans-serif"};
      }
    }else{
      removeDropdown(chart);
      if(chart.options&&chart.options.plugins&&chart.options.plugins.legend) chart.options.plugins.legend.display=orig;
      putTick(xt,chart.__tickOrig.x);
      putTick(yt,chart.__tickOrig.y);
    }
  }
  Chart.register({
    id:"mobileChartHelper",
    afterInit(chart){ try{ sync(chart); }catch(e){} },
    beforeUpdate(chart){ try{ sync(chart); }catch(e){} },
    beforeDestroy(chart){ removeDropdown(chart); }
  });

  let t=null;
  function rotate(){
    try{
      const list=Chart.instances?Object.values(Chart.instances):[];
      list.forEach(c=>{ try{ sync(c); c.update("none"); }catch(e){} });
    }catch(e){}
  }
  const schedule=()=>{ clearTimeout(t); t=setTimeout(rotate,180); };
  window.addEventListener("resize",schedule);
  window.addEventListener("orientationchange",schedule);
})();
