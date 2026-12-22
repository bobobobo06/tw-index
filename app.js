// 台股頁、美股頁共用：圖表、控制列、歷年表、持有年數表、排除五年比較
"use strict";
const $ = id => document.getElementById(id);
const DAY = 864e5, YEAR = 365.25 * DAY;
const fmt = (v, d = 2) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const sgn = v => (v >= 0 ? "+" : "") + fmt(v) + "%";
const fmtDate = t => new Date(t).toISOString().slice(0, 10);
const yearOf = t => new Date(t).getUTCFullYear();
const yearMonth = t => `${yearOf(t)} 年 ${new Date(t).getUTCMonth() + 1} 月`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const parsePts = a => a.map(([d, v]) => [Date.parse(d + "T00:00:00Z"), v]);
const swatch = s => `<span class="sw${s.of ? " dash" : ""}" style="background:var(${s.color})"></span>`;

// 第一個 >= t 的點、最後一個 <= t 的點
function baseAt(pts, t) { let lo = 0, hi = pts.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m][0] < t) lo = m + 1; else hi = m; } return pts[lo]; }
function lastAt(pts, t) { let lo = 0, hi = pts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pts[m][0] > t) hi = m - 1; else lo = m; } return pts[lo]; }
const cagr = (a, b) => (Math.pow(b[1] / a[1], YEAR / (b[0] - a[0])) - 1) * 100;

// t0 買進後，最後一次收盤低於成本的日期；沒有就是 null
function lastBelow(pts, t0) {
  const base = baseAt(pts, t0)[1];
  for (let i = pts.length - 1; i >= 0 && pts[i][0] > t0; i--) if (pts[i][1] < base) return pts[i][0];
  return null;
}
// t0 起每月第一個交易日投入固定金額，最後一次市值低於累積本金的日期
function lastBelowDca(pts, t0) {
  let sh = 0, inv = 0, m = -1, last = null;
  for (const [t, v] of pts) {
    if (t < t0) continue;
    const d = new Date(t), mm = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (mm !== m) { m = mm; sh += 1 / v; inv += 1; }
    if (sh * v < inv - 1e-9) last = t;
  }
  return last;
}
const recov = (tr, px, t0) => {
  const f = t => t == null ? "一開始" : `${yearOf(t)} 年`;
  return { px: f(lastBelow(px, t0)), tr: f(lastBelow(tr, t0)), dca: f(lastBelowDca(tr, t0)) };
};

function yearTable({ S, minT, maxT, estEnd }) {
  const ends = S.map(s => { const m = {}; s.pts.forEach(p => m[yearOf(p[0])] = p); return m; });
  const y0 = yearOf(minT), y1 = yearOf(maxT), estY = yearOf(estEnd), rows = [];
  for (let y = y1; y >= y0; y--) {
    const r = ends.map((m, i) => {
      const prev = m[y - 1] || (y === yearOf(S[i].pts[0][0]) ? S[i].pts[0] : null);
      return m[y] && prev ? (m[y][1] / prev[1] - 1) * 100 : null;
    });
    const have = r.filter(v => v != null), best = have.length > 1 ? r.indexOf(Math.max(...have)) : -1;
    const cell = (v, i) => v == null ? "<td>–</td>" : `<td class="${v >= 0 ? "pos" : "neg"}${best === i ? " win" : ""}">${sgn(v)}</td>`;
    const lbl = y === y1 ? `${y}（至 ${fmtDate(maxT).slice(5)}）` : y === y0 ? `${y}（自 ${fmtDate(minT).slice(5)}）` : y;
    rows.push(`<tr${y < estY ? ' class="est"' : ""}><td>${lbl}</td>${r.map(cell).join("")}</tr>`);
  }
  $("ytab").innerHTML = `<tr><th>年度</th>${S.map(s => `<th>${swatch(s)} ${esc(s.short)}</th>`).join("")}</tr>` + rows.join("");
}

// 全期間／排除最近五年／最近五年；後兩段首尾相接，中間不漏日子
function periods({ S, maxT }, t0) {
  const c = new Date(maxT); c.setUTCFullYear(c.getUTCFullYear() - 5); const cut = +c;
  const stat = (s, A, b) => { const B = lastAt(s.pts, b); return { A, B, cum: (B[1] / A[1] - 1) * 100, cg: cagr(A, B) }; };
  const pers = [
    { t: "全期間", v: S.map(s => stat(s, baseAt(s.pts, t0), maxT)) },
    { t: "排除最近五年", v: S.map(s => stat(s, baseAt(s.pts, t0), cut)) },
    { t: "最近五年", v: S.map(s => stat(s, lastAt(s.pts, cut), maxT)) },
  ];
  const mx = Math.max(...pers.flatMap(p => p.v.map(v => v.cg)));
  $("x5").innerHTML = pers.map(p =>
    `<div class="per"><h3>${p.t}</h3><div class="rg">${fmtDate(p.v[0].A[0])} → ${fmtDate(p.v[0].B[0])}</div>` +
    p.v.map((v, i) => `<div class="row"><span>${swatch(S[i])} ${esc(S[i].short)}</span>` +
      `<span class="bar2"><i style="width:${Math.max(0, v.cg) / mx * 100}%;background:var(${S[i].color})"></i></span>` +
      `<span class="num"><b>${fmt(v.cg)}%</b><small>累積 ${sgn(v.cum)}</small></span></div>`).join("") + "</div>").join("");
  return { all: pers[0].v, ex: pers[1].v, last: pers[2].v, cut };
}

// 每個交易日都當一次買進日。row[N]：持有 N 年的賠錢比例、最差與最好年化；dur：最久多長時間才不再跌破成本
function rolling({ S, maxT }, Ns) {
  return S.map(s => {
    const P = s.pts, row = {};
    for (const N of Ns) {
      let neg = 0, cnt = 0, worst = Infinity, best = -Infinity;
      for (const a of P) {
        const d = new Date(a[0]); d.setUTCFullYear(d.getUTCFullYear() + N);
        if (+d > maxT) break;
        const b = lastAt(P, +d), g = cagr(a, b); cnt++;
        if (b[1] < a[1]) neg++;
        worst = Math.min(worst, g); best = Math.max(best, g);
      }
      row[N] = cnt ? { neg: neg / cnt * 100, worst, best } : null;
    }
    const suf = new Array(P.length); suf[P.length - 1] = P.at(-1)[1];
    for (let j = P.length - 2; j >= 0; j--) suf[j] = Math.min(P[j][1], suf[j + 1]);
    let dur = null, maxDur = -1;
    P.forEach((a, i) => {
      if (suf[i] >= a[1]) return;
      let lo = i, hi = P.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (suf[m] < a[1]) lo = m; else hi = m - 1; }
      const end = lo + 1 < P.length ? P[lo + 1][0] : null, len = (end ?? maxT) - a[0];
      if (len > maxDur) { maxDur = len; dur = [a[0], end]; }
    });
    return { row, dur };
  });
}
function rollTable({ S }, res, Ns, withBest) {
  const rows = Ns.filter(N => res.some(r => r.row[N]));
  const rate = v => `<td class="opt ${v >= 0 ? "pos" : "neg"}">${sgn(v)}</td>`;
  const none = `<td>–</td><td class="opt">–</td>` + (withBest ? `<td class="opt">–</td>` : "");
  $("rl").innerHTML = `<tr><th><span class="nb">持有年數</span></th>${S.map(s => `<th>${swatch(s)} <span class="nb">${esc(s.short)}</span> <span class="nb">賠錢比例</span></th><th class="opt">最差年化</th>${withBest ? '<th class="opt">最好年化</th>' : ""}`).join("")}</tr>` +
    rows.map(N => `<tr><td>${N} 年</td>${res.map(({ row: { [N]: x } }) => !x ? none :
      (x.neg === 0 ? `<td class="zero"><b>0%</b></td>` : `<td>${x.neg < 0.05 ? "<0.1" : fmt(x.neg, 1)}%</td>`) + rate(x.worst) + (withBest ? rate(x.best) : "")).join("")}</tr>`).join("");
}

// ---------- 圖表 ----------
// cfg：data、S（含息序列）、PX（不含息序列）、key（偏好儲存名稱）、range（預設區間）、peak(ctx)（「高點」按鈕的起算日）、page(ctx)（各頁自己的文字）
function start(cfg) {
  const probe = document.createElement("i"); probe.style.display = "none"; document.body.append(probe);
  const css = n => { probe.style.color = `var(${n})`; return getComputedStyle(probe).color; };
  const touch = matchMedia("(pointer: coarse)").matches;
  const D = cfg.data;
  if (!D) { $("load").textContent = "資料載入失敗，請重新整理。"; return; }
  if (!window.echarts) { $("load").textContent = "圖表程式載入失敗，請重新整理。"; }

  const S = cfg.S.map(s => ({ ...s, pts: parsePts(D[s.key]) }));
  const PX = cfg.PX.map(p => ({ ...p, color: "--px", pts: parsePts(D[p.key]) }));
  const minT = Math.min(...S.map(s => s.pts[0][0])), maxT = Math.max(...S.map(s => s.pts.at(-1)[0]));
  const estEnd = Math.max(minT, Date.parse(D.officialStart + "T00:00:00Z"));
  const ctx = { D, S, PX, minT, maxT, estEnd };
  ctx.peak = cfg.peak(ctx);
  $("asof").textContent = fmtDate(maxT);
  cfg.page(ctx);
  yearTable(ctx);
  if (!window.echarts) return;

  let mode = "mult", scale = "log", pair = PX[0].of, view = [minT, maxT], range = null, off = {}, prog = false, pend = 0;
  const shown = () => pair ? [S.find(s => s.key === pair), PX.find(p => p.of === pair)] : S;
  const valuesOf = s => { if (mode === "level") return s.pts; const b = baseAt(s.pts, view[0])[1]; return s.pts.map(([t, v]) => [t, v / b]); };

  $("chart").innerHTML = "";
  const chart = echarts.init($("chart"));
  const narrow = () => chart.getWidth() < 520;

  // Y 軸範圍只看目前區間內看得到的線
  function yRange(data) {
    let lo = Infinity, hi = -Infinity;
    data.forEach((pts, i) => {
      if (off[shown()[i].short]) return;
      for (const [t, v] of pts) if (t >= view[0] - 7 * DAY && t <= view[1]) { if (v < lo) lo = v; if (v > hi) hi = v; }
    });
    if (lo > hi) { lo = 0.5; hi = 2; }
    if (mode === "mult") { lo = Math.min(lo, 1); hi = Math.max(hi, 1); }
    if (scale === "log") { const p = Math.pow(hi / lo, 0.06); return [lo / p, hi * p]; }
    const p = (hi - lo) * 0.06; return [Math.max(0, lo - p), hi + p];
  }
  function ticks([lo, hi]) {
    const f = scale === "log" ? Math.log : v => v, span = f(hi) - f(lo);
    let out = [];
    if (scale === "log") for (let k = Math.floor(Math.log10(lo)); k <= Math.log10(hi); k++) for (const m of [1, 2, 5]) out.push(+(m * 10 ** k).toPrecision(1));
    out = out.filter(v => v >= lo && v <= hi);
    if (out.length < 4) {
      const raw = (hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find(m => m * mag >= raw) * mag;
      out = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toPrecision(12));
    }
    if (mode === "mult") out = out.filter(v => Math.abs(f(v) - f(1)) > span * 0.05).concat(1);
    return out;
  }
  const tickText = v => mode === "level" ? v.toLocaleString("en-US") : v === 1 ? "成本" : `${+v.toFixed(3)} 倍`;

  // 含息與不含息之間塗色；兩條線的資料日期相同
  function gapSeries([tr, px]) {
    return {
      name: "_gap", type: "custom", silent: true, clip: true, z: 1, data: [[view[0], 1]], tooltip: { show: false },
      renderItem: (_, api) => {
        const i0 = Math.max(0, tr.findIndex(p => p[0] >= view[0])), n = tr.length - i0, step = Math.max(1, Math.floor(n / 800));
        const up = [], dn = [];
        for (let i = i0; i < tr.length; i += step) { up.push(api.coord(tr[i])); dn.push(api.coord(px[i])); }
        up.push(api.coord(tr.at(-1))); dn.push(api.coord(px.at(-1)));
        return { type: "polygon", shape: { points: up.concat(dn.reverse()) }, style: { fill: css(shown()[0].color), opacity: 0.16 } };
      },
    };
  }
  // 兩條線各自「之後不再跌破成本」的位置；等不到兩年的不標
  function markSeries() {
    const data = shown().map((s, i) => {
      const t = lastBelow(s.pts, view[0]);
      if (t == null || off[s.short] || t - view[0] < 2 * YEAR) return null;
      const next = baseAt(s.pts, t + 1);
      if (next[0] <= t || next[0] > view[1]) return null;
      return {
        value: [next[0], 1], itemStyle: { color: css(s.color), borderColor: css("--card"), borderWidth: 2 },
        label: { show: true, formatter: `${i ? "不含息" : "含息"} ${yearOf(t)} 年回本`, position: i ? "bottom" : "top", align: "right", offset: [10, i ? 34 : -22], color: css("--ink"), fontWeight: 700, fontSize: 13, backgroundColor: css("--card"), padding: [3, 6], borderRadius: 4, borderColor: css("--line"), borderWidth: 1 },
      };
    }).filter(Boolean);
    return { name: "_mark", type: "scatter", silent: true, symbolSize: 11, z: 6, data, tooltip: { show: false } };
  }
  // 刻度和格線自己畫在 _grid，對數座標才能有 1、2、5、10 的好讀刻度
  const yAxis = ([min, max]) => ({ type: scale === "log" ? "log" : "value", logBase: 10, min, max, axisLabel: { show: false }, axisTick: { show: false }, axisLine: { show: false }, splitLine: { show: false } });
  function draw() {
    const list = shown(), data = list.map(valuesOf), yr = yRange(data), mute = css("--mute");
    const est = estEnd > view[0] && estEnd > minT;
    chart.setOption({
      grid: { left: mode === "level" ? 64 : 54, right: 16, top: 14, bottom: 106 },
      legend: { data: list.map(s => s.short), selected: Object.fromEntries(list.map(s => [s.short, !off[s.short]])) },
      yAxis: yAxis(yr),
      series: [
        ...list.map((s, i) => ({
          name: s.short, type: "line", data: data[i], showSymbol: false, z: s.of ? 3 : 4, emphasis: { disabled: true },
          lineStyle: { width: 2, type: s.of ? [6, 4] : "solid", color: css(s.color) }, itemStyle: { color: css(s.color) },
        })),
        {
          name: "_grid", type: "line", data: [], silent: true, z: 0, tooltip: { show: false },
          markLine: {
            silent: true, symbol: "none", animation: false, data: ticks(yr).map(v => ({
              yAxis: v, lineStyle: { type: "solid", width: mode === "mult" && v === 1 ? 1.5 : 1, color: css(mode === "mult" && v === 1 ? "--mute" : "--grid") },
              label: { position: "start", distance: 6, formatter: tickText(v), color: css(mode === "mult" && v === 1 ? "--ink" : "--mute"), fontWeight: mode === "mult" && v === 1 ? 700 : 400, fontSize: 12 },
            })),
          },
          markArea: est ? {
            silent: true, itemStyle: { color: css("--est") }, label: { color: css("--brown"), fontSize: 12, position: "insideTopLeft", distance: 8 },
            data: [[{ name: estEnd - view[0] > 0.15 * (view[1] - view[0]) ? "估算區段" : "", xAxis: Math.max(minT, view[0]) }, { xAxis: estEnd }]],
          } : { data: [] },
        },
        ...(pair && !list.some(s => off[s.short]) ? [gapSeries(data)] : []),
        ...(pair && mode === "mult" ? [markSeries()] : []),
      ],
    }, { replaceMerge: ["series"] });
    info();
  }
  function theme() {
    const mute = css("--mute");
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
      legend: { bottom: 48, itemWidth: 22, itemHeight: 3, itemGap: 18, icon: "roundRect", textStyle: { color: css("--ink"), fontSize: 13 }, inactiveColor: css("--line") },
      tooltip: {
        trigger: "axis", confine: true, triggerOn: touch ? "click" : "mousemove|click", backgroundColor: css("--card"), borderColor: css("--line"), textStyle: { color: css("--ink"), fontSize: 13 },
        axisPointer: { type: "cross", lineStyle: { color: mute, type: "solid", width: 1 }, crossStyle: { color: mute, type: "solid", width: 1 }, label: { backgroundColor: mute, color: css("--card"), formatter: p => p.axisDimension === "x" ? fmtDate(p.value) : mode === "level" ? fmt(p.value, 0) : `${fmt(p.value)} 倍` } },
        formatter: ps => {
          ps = ps.filter(p => !p.seriesName.startsWith("_"));
          if (!ps.length) return "";
          const t = ps[0].value[0], line = (c, n, v) => `<div style="display:flex;gap:14px;justify-content:space-between;align-items:center"><span><span style="display:inline-block;width:14px;height:3px;border-radius:2px;background:${c};margin-right:6px;vertical-align:middle"></span>${esc(n)}</span><b style="font-variant-numeric:tabular-nums">${v}</b></div>`;
          let h = `<div style="color:${mute};margin-bottom:4px">${fmtDate(t)}${t < estEnd ? "（估算）" : ""}</div>`;
          ps.forEach(p => h += line(p.color, p.seriesName, mode === "level" ? fmt(p.value[1]) : `${fmt(p.value[1])} 倍（${sgn((p.value[1] - 1) * 100)}）`));
          if (pair && ps.length === 2 && mode === "mult") h += line("transparent", "股息多賺", `本金的 ${fmt(ps[0].value[1] - ps[1].value[1])} 倍`);
          return h;
        },
      },
      xAxis: { type: "time", min: minT, max: maxT, axisLine: { onZero: false, lineStyle: { color: css("--line") } }, axisTick: { show: false }, axisLabel: { color: mute, hideOverlap: true }, splitLine: { show: false } },
      yAxis: yAxis([0.5, 2]),
      dataZoom: [
        { type: "inside", filterMode: "none", startValue: view[0], endValue: view[1], moveOnMouseMove: !touch, preventDefaultMouseMove: !touch, zoomOnMouseWheel: true },
        { type: "slider", filterMode: "none", height: 28, bottom: 8, startValue: view[0], endValue: view[1], borderColor: css("--line"), showDetail: !narrow(),
          fillerColor: "rgba(37,125,224,0.12)", handleStyle: { color: css("--card"), borderColor: mute },
          dataBackground: { lineStyle: { color: mute, width: 1 }, areaStyle: { color: css("--grid") } },
          textStyle: { color: mute }, labelFormatter: v => fmtDate(v) },
      ],
    });
    draw();
  }
  function info() {
    const ends = shown().map(s => [baseAt(s.pts, view[0]), lastAt(s.pts, view[1])]);
    const long = ([a, b]) => b[0] - a[0] > 0.99 * YEAR;
    const parts = shown().map((s, i) => {
      const [a, b] = ends[i];
      if (b[0] <= a[0]) return "";
      const from = a[0] > view[0] + 7 * DAY ? `（自 ${fmtDate(a[0])}）` : "";
      return `<span>${swatch(s)} ${esc(s.short)}${from} <b>${sgn((b[1] / a[1] - 1) * 100)}</b>${long(ends[i]) ? `，年化 ${fmt(cagr(a, b))}%` : ""}</span>`;
    });
    if (pair && long(ends[0])) parts.push(`<span>股息每年多貢獻 <b>${fmt(cagr(...ends[0]) - cagr(...ends[1]))}</b> 個百分點</span>`);
    $("rinfo").innerHTML = `<span>${fmtDate(view[0])} → ${fmtDate(view[1])}</span>` + parts.join("");
  }

  const load = () => { try { return JSON.parse(localStorage.getItem(cfg.key)) || {}; } catch { return {}; } };
  const save = p => { try { localStorage.setItem(cfg.key, JSON.stringify({ ...load(), ...p })); } catch {} };
  const light = (box, attr, v) => document.querySelectorAll(`#${box} button`).forEach(b => { const on = b.dataset[attr] === (v ?? ""); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  function setRange(r) {
    let t = minT; const d = new Date(maxT);
    if (r === "peak") t = ctx.peak;
    else if (r === "ytd") t = Date.UTC(d.getUTCFullYear(), 0, 1) - DAY;           // 從去年最後一個交易日起算，和歷年表一致
    else if (r !== "all") { r.endsWith("m") ? d.setUTCMonth(d.getUTCMonth() - parseInt(r)) : d.setUTCFullYear(d.getUTCFullYear() - parseInt(r)); t = +d; }
    view = [t <= minT ? minT : lastAt(S[0].pts, t)[0], maxT]; range = r;
    prog = true; chart.dispatchAction({ type: "dataZoom", startValue: view[0], endValue: view[1] }); prog = false;
    light("zoom", "r", r); draw();
  }
  const setPair = k => {
    pair = k || null; off = {}; light("pxg", "x", pair);
    $("pairnote").textContent = pair ? "實線：股息再投入（含息）。虛線：新聞上看到的指數（不含息）。中間塗色：股息多賺的部分。" : "";
  };
  const setMode = m => { mode = m; light("mode", "m", m); };
  const setScale = s => { scale = s; light("scale", "s", s); };

  $("pxg").insertAdjacentHTML("beforeend", PX.map(p => `<button data-x="${p.of}">${esc(p.btn)}</button>`).join(""));
  $("hint").textContent = (touch ? "點圖看當日數值 · 雙指縮放或拖曳下方滑桿 · 雙擊回到全部" : "滑鼠移到圖上看當日數值 · 滾輪縮放、拖曳平移 · 雙擊回到全部") + " · 點圖例可開關線條";
  document.querySelectorAll("#zoom button").forEach(b => b.onclick = () => { setRange(b.dataset.r); save({ range }); });
  document.querySelectorAll("#mode button").forEach(b => b.onclick = () => { setMode(b.dataset.m); draw(); save({ mode }); });
  document.querySelectorAll("#scale button").forEach(b => b.onclick = () => { setScale(b.dataset.s); draw(); save({ scale }); });
  document.querySelectorAll("#pxg button").forEach(b => b.onclick = () => { setPair(b.dataset.x); draw(); save({ pair }); });
  $("optBtn").onclick = () => $("optBtn").setAttribute("aria-expanded", $("opts").classList.toggle("open"));

  const pref = load();
  setMode(["mult", "level"].includes(pref.mode) ? pref.mode : mode);
  setScale(["log", "linear"].includes(pref.scale) ? pref.scale : scale);
  setPair("pair" in pref && (pref.pair === null || PX.some(p => p.of === pref.pair)) ? pref.pair : pair);
  theme();
  setRange(document.querySelector(`#zoom button[data-r="${pref.range}"]`) ? pref.range : cfg.range);
  const zb = document.querySelector("#zoom .on"); if (zb) $("zoom").scrollLeft = zb.offsetLeft - $("zoom").offsetLeft - 40;

  chart.on("dataZoom", () => {
    if (prog) return;
    const o = chart.getOption().dataZoom[0];
    view = [Math.max(minT, o.startValue), Math.min(maxT, o.endValue)]; range = null;
    light("zoom", "r", "-");
    cancelAnimationFrame(pend); pend = requestAnimationFrame(draw);
  });
  chart.on("legendselectchanged", e => { off = Object.fromEntries(Object.entries(e.selected).map(([k, v]) => [k, !v])); draw(); });
  chart.getZr().on("dblclick", () => { setRange("all"); save({ range }); });
  new ResizeObserver(() => chart.resize()).observe($("chart"));
  new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", theme);
}
