// Economy advisor: GDP by industry and by county, the GDP series, town GDP (an estimate) on the map, leaders,
// specialisation and growth vs output.
import { esc, fin, ratio, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, dollars, pct, int, signedPct, count3, fmtShort } from "../core/fmt.js";
import { barList, rampLegend, sizeLegend, columnChart } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, selectBox, sourcesHtml, frameBtn } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { icon } from "../../../ui/icon.js";
import { hasIcon } from "../../../icons.js";

export const METRO_MIN = 10000; // towns in the per-person, growth and specialisation rankings (as the yield report)
const short = (s) => String(s || "").replace(/\s*\(.*\)\s*$/, "");
// Eurostat GDP industries (A*10) → the census job industry that best stands for each (for icons and specialisation).
const GDP2JOB = {
  agriculture: "agriculture", industry: "manufacturing", construction: "construction", trade_tourism: "tourism", information: "information",
  finance: "finance", real_estate: "real_estate", professional: "professional", public: "public_admin", arts_other: "arts",
};
const JOB2GDP = Object.fromEntries(Object.entries(GDP2JOB).map(([g, j]) => [j, g]));
const indIcon = (k) => (hasIcon(`i-${k}`) ? icon(`i-${k}`, "•", { size: 14 }) : hasIcon(`i-${GDP2JOB[k]}`) ? icon(`i-${GDP2JOB[k]}`, "•", { size: 14 }) : "");
const meur = (v) => money(v * 1e6); // gdp_series values are million euros

export function mount(ctx) {
  const { app, data, el, link, params } = ctx;
  const nation = app.data.nation;
  const n = nation.nation || {};
  const metros = data.levels.metros;
  const rows = metros.rows;
  const gdpInd = n.gdp_by_industry || {};
  const gvaTotal = Object.values(gdpInd).reduce((a, v) => a + (fin(v) ? v : 0), 0);
  const jobInd = Object.keys(nation.industries || {});

  // --- headline -------------------------------------------------------------------------------------------------
  const topInd = Object.entries(gdpInd).filter(([, v]) => fin(v)).sort((a, b) => b[1] - a[1])[0];
  el.insertAdjacentHTML("beforeend", tiles([
    { label: `GDP ${n.gdp_year || ""}`, value: money(n.gdp), sub: "current euros (Eurostat)" },
    { label: "Per person", value: money(n.gdp_per_capita ?? ratio(n.gdp, n.population)), sub: "GDP per inhabitant" },
    { label: "Top industry", value: topInd ? short(nation.gdp_industries?.[topInd[0]] || topInd[0]) : "–", sub: topInd && gvaTotal ? `${pct(topInd[1] / gvaTotal)} of value added` : "" },
  ]));

  // --- GDP over time --------------------------------------------------------------------------------------------
  const series = Object.entries(n.gdp_series || {}).map(([y, v]) => ({ year: +y, v })).filter((x) => fin(x.v)).sort((a, b) => a.year - b.year);
  if (series.length > 1) {
    const first = series[0], last = series[series.length - 1];
    const tBody = section(el, { title: "GDP over time", kicker: "Croatia", note: `GDP in current euros, ${first.year}–${last.year} (Eurostat). Not adjusted for inflation: prices rose fast after 2021. Hover a column for its value.` });
    tBody.appendChild(columnChart(series, {
      value: (x) => x.v, label: (x) => `${x.year}: ${meur(x.v)}`, max: (m) => `${meur(m)} max`, color: "#c9a43a", ariaLabel: "GDP by year",
    }));
    tBody.insertAdjacentHTML("beforeend", `<p class="adv-note">${meur(first.v)} in ${first.year} → ${meur(last.v)} in ${last.year} (${signedPct(last.v / first.v - 1, 0)} in current euros). The dip is 2020, the pandemic year.</p>`);
  }

  // --- GDP by industry ------------------------------------------------------------------------------------------
  const indBody = section(el, { title: "GDP by industry", kicker: "Croatia", note: "Gross value added by each industry, where the work is done (Eurostat). Hover an industry to light up the counties where it is the biggest share of the economy; click it to rank the towns that specialise in it." });
  const indRows = Object.entries(gdpInd).filter(([, v]) => fin(v)).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({
    key: k, label: short(nation.gdp_industries?.[k] || k), full: nation.gdp_industries?.[k], value: v, text: money(v), sub: gvaTotal ? pct(v / gvaTotal) : "", icon: indIcon(k),
  }));
  const states = app.data.states || [];
  const stGva = (s) => Object.values(s.gdp_by_industry || {}).reduce((a, v) => a + (fin(v) ? v : 0), 0);
  const indBars = barList(indBody, {
    rows: indRows, ariaLabel: "GDP by industry",
    onHover: (r) => {
      if (!r) return link.hover(null);
      const top = states.map((s, i) => ({ i, v: ratio(s.gdp_by_industry?.[r.key], stGva(s)) })).filter((x) => fin(x.v)).sort((a, b) => b.v - a.v).slice(0, 5);
      link.hover({ states: new Set(top.map((x) => x.i)), dimOthers: true, label: `Largest ${short(nation.gdp_industries?.[r.key] || r.key).toLowerCase()} share` });
    },
    onClick: (r) => { if (GDP2JOB[r.key]) { setIndustry(GDP2JOB[r.key]); specBody.scrollIntoView({ behavior: "smooth", block: "start" }); } },
  });
  indBody.insertAdjacentHTML("beforeend", `<p class="adv-note">Shares of gross value added (GDP before taxes on products). A click ranks towns by workers in the closest census industry (trade, transport, accommodation &amp; food → accommodation &amp; food).</p>`);

  // --- GDP by county --------------------------------------------------------------------------------------------
  const stLevel = data.levels.states;
  const cBody = section(el, { title: "GDP by county", note: `${esc(data.gdpVintage)}. Hover a county to outline it; click to open it.` });
  let cMode = "gdp";
  const cHost = document.createElement("div");
  segmented(cBody, { label: "Rank by", value: cMode, options: [{ value: "gdp", label: "GDP" }, { value: "gdp_pc", label: "Per person" }, { value: "grow", label: "Growth since 2015" }], onChange: (v) => { cMode = v; drawCounties(); } });
  cBody.appendChild(cHost);
  const growOf = (r) => {
    const s = states[r.ref]?.gdp_series || {};
    const ys = Object.keys(s).map(Number).filter((y) => fin(s[y])).sort((a, b) => a - b);
    return ys.length > 1 ? s[ys[ys.length - 1]] / s[ys[0]] - 1 : null;
  };
  function drawCounties() {
    cHost.innerHTML = "";
    const val = (r) => (cMode === "grow" ? growOf(r) : r.v[cMode]);
    const list = stLevel.rows.filter((r) => fin(val(r))).sort((a, b) => val(b) - val(a));
    barList(cHost, {
      rank: true, compact: true, ariaLabel: "Counties by GDP",
      rows: list.map((r) => ({
        key: r.key, label: r.name, value: val(r), color: "rgba(224,181,76,.55)",
        text: cMode === "gdp" ? money(r.v.gdp) : cMode === "gdp_pc" ? money(r.v.gdp_pc) : signedPct(val(r), 0),
        sub: cMode === "gdp" && fin(r.v.gdp) && n.gdp ? pct(r.v.gdp / n.gdp) : "",
      })),
      onHover: (x) => link.hover(x ? rowsHighlight(stLevel, [stLevel.byKey.get(x.key)], { dim: true }) : null),
      onClick: (x) => stLevel.focus(stLevel.byKey.get(x.key)),
    });
    if (cMode === "grow") cHost.insertAdjacentHTML("beforeend", `<p class="adv-note">Change in GDP in current euros from the first to the last year of each county's series (not adjusted for inflation).</p>`);
  }
  drawCounties();

  // --- map: town GDP circles ------------------------------------------------------------------------------------
  const mapBody = section(el, { title: "Town economies on the map", note: "Each circle is a town: its area is the town's estimated GDP (≈), its colour GDP per person ≈. Croatia publishes GDP only for counties, so each county's GDP is split by its towns' share of the county's taxable income. Hover a circle for numbers; click to open the town." });
  const ppDomain = robustDomain(rows.filter((r) => r.v.population >= 5000).map((r) => r.v.gdp_pc), 0.03, true) || [10000, 40000];
  const ppColor = colorScale({ type: "seq", domain: ppDomain, ramp: RAMPS.gold });
  const gMax = Math.max(...rows.map((r) => r.v.gdp || 0));
  const bubbles = ctx.bubbles("gdp", {
    rMax: 30, minR: 1.5, alpha: 0.6,
    tip: (b) => `<b>${esc(b.row.name)}</b> <span class="sub">${esc(b.row.v.states || b.row.sub)}</span><br>GDP ≈ <b>${money(b.row.v.gdp)}</b> · per person ≈ <b>${money(b.row.v.gdp_pc)}</b><br>${count3(b.row.v.population)} people`,
    onHover: (b) => { table.setHot(b ? b.key : null); scatter.setHot(b ? b.key : null); link.hover(b ? rowsHighlight(metros, [b.row]) : null); },
    onClick: (b) => app.selectCity(b.row.ref),
  });
  const bubbleItems = rows.filter((r) => fin(r.v.gdp)).map((r) => ({ key: r.key, x: app.w.grid.cx(r.ref.cell), y: app.w.grid.cy(r.ref.cell), value: r.v.gdp, color: ppColor(r.v.gdp_pc), row: r }));
  bubbles.set(bubbleItems, { vMax: gMax });
  const showBubbles = document.createElement("label");
  showBubbles.className = "adv-check";
  showBubbles.innerHTML = `<input type="checkbox" checked> Show GDP circles`;
  showBubbles.querySelector("input").addEventListener("change", (e) => bubbles.set(e.target.checked ? bubbleItems : [], { vMax: gMax }));
  mapBody.appendChild(showBubbles);
  mapBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.gold, domain: ppDomain, fmt: money, label: "GDP per person ≈" })
    + sizeLegend([1e8, 1e9, 1e10].filter((v) => v <= gMax), (v) => 30 * Math.sqrt(v / gMax), money, "Circle area = GDP ≈ (at the home zoom)"));

  // --- leaders --------------------------------------------------------------------------------------------------
  const lBody = section(el, { title: "Leading towns", note: `All figures are estimates (≈). GDP per person and growth rank only towns of ${int(METRO_MIN)}+ people.` });
  const big = rows.filter((r) => (r.v.population || 0) >= METRO_MIN);
  segmented(lBody, {
    label: "Rank by", value: "gdp",
    options: [{ value: "gdp", label: "Largest GDP" }, { value: "gdp_pc", label: "GDP per person" }, { value: "growth", label: "Population growth" }],
    onChange: (v) => { table.setRows(v === "gdp" ? rows : big); table.setColumns(cols, { key: v, dir: "desc" }); },
  });
  const cols = [
    { key: "name", label: "Town", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
    { key: "gdp", label: "GDP ≈", value: (r) => r.v.gdp, text: (r) => money(r.v.gdp), bar: { max: gMax, color: "rgba(224,181,76,.35)" } },
    { key: "gdp_pc", label: "Per person ≈", value: (r) => r.v.gdp_pc, text: (r) => money(r.v.gdp_pc) },
    { key: "growth", label: "Growth", value: (r) => r.v.growth, text: (r) => signedPct(r.v.growth), title: "Population change 2011–2021" },
  ];
  const table = createTable(lBody, {
    caption: "Towns by GDP", columns: cols, rows, sort: { key: "gdp", dir: "desc" }, rank: true, maxHeight: 280,
    search: "Search towns",
    onHover: (r) => { link.hover(r ? rowsHighlight(metros, [r]) : null); bubbles.setHot(r ? r.key : null); scatter.setHot(r ? r.key : null); },
    onClick: (r) => app.selectCity(r.ref),
  });

  // --- specialisation -------------------------------------------------------------------------------------------
  const specBody = section(el, { title: "Who specialises in what", note: `Location quotient: the share of a town's employed residents in the industry ÷ the Croatian share. ×2 means twice as concentrated as the country. Towns of ${int(METRO_MIN)}+ people; the 15 most specialised are outlined on the map.` });
  let industry = params.industry && jobInd.includes(params.industry) ? params.industry : "manufacturing";
  const indSel = selectBox(specBody, {
    label: "Industry", value: industry,
    options: jobInd.map((k) => ({ value: k, label: short(nation.industries[k]) })),
    onChange: (v) => setIndustry(v),
  });
  const specInfo = document.createElement("p");
  specInfo.className = "adv-note";
  specBody.appendChild(specInfo);
  const lq = (r, k = industry) => {
    const o = r.ref;
    const hr = ratio(n.jobs?.[k], n.employed);
    return hr ? ratio(ratio(o.jobs?.[k], o.employed), hr) : null;
  };
  const specCols = (maxLq) => [
    { key: "name", label: "Town", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
    { key: "share", label: "Share of jobs", value: (r) => ratio(r.ref.jobs?.[industry], r.ref.employed), text: (r) => pct(ratio(r.ref.jobs?.[industry], r.ref.employed)) },
    { key: "lq", label: "LQ", value: (r) => lq(r), text: (r) => (fin(lq(r)) ? `×${lq(r).toFixed(2)}` : "–"), bar: { max: maxLq, color: "rgba(74,134,214,.45)" } },
    { key: "workers", label: "Workers", value: (r) => r.ref.jobs?.[industry], text: (r) => count3(r.ref.jobs?.[industry]) },
  ];
  const specTable = createTable(specBody, {
    caption: "Most specialised towns", rank: true, maxHeight: 260, rows: [],
    columns: specCols(1),
    sort: { key: "lq", dir: "desc" },
    onHover: (r) => { link.hover(r ? rowsHighlight(metros, [r]) : null); scatter.setHot(r ? r.key : null); bubbles.setHot(r ? r.key : null); },
    onClick: (r) => app.selectCity(r.ref),
  });

  // --- scatter --------------------------------------------------------------------------------------------------
  const scBody = section(el, { title: "Growth vs output", note: "Each dot is a town: estimated GDP per person across, population growth 2011–2021 up, size = population. Drag a rectangle to select towns and outline them on the map." });
  const scCtl = document.createElement("div");
  scCtl.className = "adv-row";
  scBody.appendChild(scCtl);
  let colorBy = "lq", allMetros = false;
  selectBox(scCtl, {
    label: "Colour", value: colorBy,
    options: [{ value: "lq", label: "Specialisation (chosen industry)" }, { value: "unemployment", label: "Unemployment" }, { value: "median_income", label: "Income per resident" }, { value: "none", label: "None" }],
    onChange: (v) => { colorBy = v; drawScatter(); },
  });
  segmented(scCtl, { label: "Towns", value: "big", options: [{ value: "big", label: `${int(METRO_MIN)}+` }, { value: "all", label: "All" }], onChange: (v) => { allMetros = v === "all"; drawScatter(); } });
  const legendEl = document.createElement("div");
  const scatter = createScatter(scBody, {
    points: [], height: 300,
    x: { label: "GDP per person ≈", fmt: (v) => money(v), log: true },
    y: { label: "Population growth", fmt: (v) => fmtShort("signed", v) },
    size: { label: "Population", fmt: count3, max: 15, min: 2 },
    refY: [{ v: n.growth ?? 0, label: `Croatia ${signedPct(n.growth)}` }],
    onHover: (p) => { link.hover(p ? rowsHighlight(metros, [p.row]) : null); bubbles.setHot(p ? p.key : null); table.setHot(p ? p.key : null, false); },
    onClick: (p) => app.selectCity(p.row.ref),
    onBrush: (set) => {
      const sel = set ? rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(metros, sel, { dim: true }) : specHighlight(), { frame: sel.length > 1 });
      bubbles.setSelected(set);
      brushInfo.innerHTML = sel.length ? brushSummary(sel) : "";
    },
  });
  scBody.appendChild(legendEl);
  const brushInfo = document.createElement("div");
  brushInfo.className = "adv-brushinfo";
  scBody.appendChild(brushInfo);
  function brushSummary(sel) {
    const pop = sel.reduce((a, r) => a + (r.v.population || 0), 0);
    const gdp = sel.reduce((a, r) => a + (r.v.gdp || 0), 0);
    return `<b>${sel.length}</b> towns selected · ${count3(pop)} people · ${money(gdp)} GDP ≈ (${pct(gdp / n.gdp)} of Croatia) ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>`;
  }
  brushInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { scatter.setSelected(null); link.base(specHighlight()); bubbles.setSelected(null); brushInfo.innerHTML = ""; } });

  function drawScatter() {
    const list = rows.filter((r) => allMetros || (r.v.population || 0) >= METRO_MIN);
    const cv = (r) => (colorBy === "lq" ? lq(r) : colorBy === "none" ? null : r.v[colorBy]);
    let color = null, legend = "";
    if (colorBy !== "none") {
      const dom = robustDomain(list.map(cv), 0.03, colorBy === "lq") || [0, 1];
      const spec = colorBy === "lq" ? { type: "seq", domain: [Math.max(0.2, dom[0]), Math.max(1.5, dom[1])], log: true, ramp: RAMPS.seq } : { type: "seq", domain: dom, ramp: colorBy === "unemployment" ? RAMPS.heat : RAMPS.gold };
      const cs = colorScale(spec);
      color = (c) => cs(c);
      const f = colorBy === "lq" ? (v) => `×${v.toFixed(1)}` : colorBy === "unemployment" ? (v) => pct(v) : money;
      legend = rampLegend({ ramp: spec.ramp, domain: spec.domain, fmt: f, log: spec.log, label: colorBy === "lq" ? `Specialisation in ${short(nation.industries[industry]).toLowerCase()}` : colorBy === "unemployment" ? "Unemployment" : "Income per resident" });
    }
    const labels = [...list].sort((a, b) => (b.v.population || 0) - (a.v.population || 0)).slice(0, 8).map((r) => r.key);
    scatter.update({
      points: list.filter((r) => fin(r.v.gdp_pc) && fin(r.v.growth)).map((r) => ({ key: r.key, x: r.v.gdp_pc, y: r.v.growth, s: r.v.population, c: cv(r), label: r.name, sub: r.sub, row: r })),
      color, labels, colorLabel: colorBy === "none" ? null : colorBy === "lq" ? "LQ" : colorBy === "unemployment" ? "Unemployment" : "Income",
      colorFmt: colorBy === "lq" ? (v) => `×${(+v).toFixed(2)}` : colorBy === "unemployment" ? pct : dollars,
    });
    legendEl.innerHTML = legend;
  }

  let specTop = [];
  const specHighlight = () => (specTop.length ? rowsHighlight(metros, specTop, { ringMax: 15 }) : null);
  function setIndustry(k) {
    industry = k;
    indSel.set(k);
    const list = big.filter((r) => fin(lq(r))).sort((a, b) => lq(b) - lq(a));
    specTop = list.slice(0, 15);
    const maxLq = Math.max(1, ...list.slice(0, 40).map((r) => lq(r)));
    specTable.setColumns(specCols(maxLq), { key: "lq", dir: "desc" });
    specTable.setRows(list);
    const hr = ratio(n.jobs?.[k], n.employed);
    specInfo.innerHTML = `Croatia: <b>${pct(hr)}</b> of employed residents (${count3(n.jobs?.[k])} people) work in ${esc(short(nation.industries[k]).toLowerCase())}.`;
    if (!scatter.selected) link.base(specHighlight());
    indBars.setSelected(JOB2GDP[k] ?? null);
    drawScatter();
  }
  setIndustry(industry);

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["eurostat_regional", "mrrfeu_index2024", "dzs_census2021", "dzs_census2011"], [
    "GDP is counted where the work is done (Eurostat); jobs and specialisation are counted where workers live (census), so a commuter town's workers count in their own town.",
    `Town GDP is an estimate (≈): Croatia publishes GDP only for its 21 counties. Each county's GDP is split by the town's share of the county's taxable income (2020–22). Do not read it as a measured figure.`,
    `GDP is ${esc(data.gdpVintage)}, while jobs and population are from the Census 2021: town per-person figures divide numbers three years apart.`,
    "GDP by industry is gross value added (before taxes on products), so the industries add up to less than GDP.",
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? metros.rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      specTable.setHot(r ? r.key : null);
    },
    onEscape() {
      if (scatter.selected) { scatter.setSelected(null); link.base(specHighlight()); bubbles.setSelected(null); brushInfo.innerHTML = ""; return true; }
      return false;
    },
  };
}
