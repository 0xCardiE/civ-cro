// Knowledge advisor: higher education, the universities and the Science yield (information and professional services).
import { esc, fin, ratio, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, pct, int, count3, fmtShort, fmtValue } from "../core/fmt.js";
import { barList, histogram, rampLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, frameBtn, sourcesHtml, topBy } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { scienceLens } from "../core/lenses.js";
import { focusPoint } from "../core/frame.js";

const METRO_MIN = 10000; // towns in the science-share ranking (as the yield report)

export async function mount(ctx) {
  const { app, data, el, link } = ctx;
  const won = await app.loadData("wonders").catch(() => null);
  const n = data.nat;
  const nation = app.data.nation;
  const { metros, counties } = data.levels;
  const sci = nation.yields?.find((y) => y.key === "science");
  const hrSci = n.yields?.science;
  const hrShare = ratio(hrSci, n.employed);
  const wavg = (k) => {
    if (!counties) return null;
    let a = 0, w = 0;
    for (const r of counties.rows) if (fin(r.v[k]) && fin(r.v.population)) { a += r.v[k] * r.v.population; w += r.v.population; }
    return w ? a / w : null;
  };
  const unis = (won?.wonders || []).filter((w) => w.kind === "university" && fin(w.metrics?.enrollment)).map((w) => ({ ...w, key: w.id }));
  const students = unis.reduce((a, u) => a + u.metrics.enrollment, 0);

  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Science workers", value: count3(hrSci), sub: `${pct(hrShare)} of the employed`, color: sci?.color },
    { label: "Higher education ≈", value: pct(wavg("tertiary")), sub: "of residents 15+" },
    ...(unis.length ? [{ label: "University students", value: count3(students), sub: `${int(unis.length)} universities, ${esc(unis[0].metrics.enrollment_year || "")}` }] : []),
  ]));

  // --- the map: higher education by default (the scatter's x axis), or the Science yield's share by town ----------
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const hasDeg = !!app.lensById?.get("degrees");
  const picker = mapPicker(ctx, mapRow, {
    value: hasDeg ? "degrees" : "science",
    options: [
      ...(hasDeg ? [{ value: "degrees", label: "Higher education", lens: () => "degrees" }] : []),
      { value: "science", label: "Science jobs", lens: () => scienceLens(data) },
      { value: "terrain", label: "Terrain", lens: () => null },
    ],
  });

  // --- science yield --------------------------------------------------------------------------------------------
  const sBody = section(el, { title: "The Science yield", note: `${esc(sci?.description || "Workers in information & communication and in professional, scientific & technical services.")} Towns of ${int(METRO_MIN)}+ people for the share ranking.` });
  const sHost = document.createElement("div");
  let mode = "share";
  segmented(sBody, { label: "Rank by", value: mode, options: [{ value: "share", label: "Share of jobs" }, { value: "abs", label: "Most workers" }], onChange: (v) => { mode = v; drawSci(); } });
  const sMap = document.createElement("button");
  sMap.type = "button";
  sMap.className = "adv-mini";
  sMap.textContent = "Colour the map by science jobs";
  sMap.addEventListener("click", () => picker.set("science"));
  sBody.querySelector(".adv-seg")?.after(sMap);
  sBody.appendChild(sHost);
  const share = (r) => ratio(r.v.y_science, r.v.employed);
  function drawSci() {
    sHost.innerHTML = "";
    const list = mode === "abs" ? topBy(metros.rows, (r) => r.v.y_science, { n: 12 }) : topBy(metros.rows, share, { n: 12, min: METRO_MIN });
    barList(sHost, {
      rank: true, ariaLabel: "Science leaders",
      rows: list.map((x) => ({ key: x.r.key, label: x.r.name, sub: mode === "abs" ? pct(share(x.r)) : `×${(share(x.r) / hrShare).toFixed(2)} Croatia`, value: x.v, text: mode === "abs" ? count3(x.v) : pct(x.v), color: sci?.color, row: x.r })),
      onHover: (r) => link.hover(r ? rowsHighlight(metros, [r.row]) : null),
      onClick: (r) => metros.focus(r.row),
    });
  }
  drawSci();

  // --- universities ---------------------------------------------------------------------------------------------
  let uniBars = null;
  if (unis.length) {
    const rule = (won.rules || []).find((r) => r.id === unis[0].rule);
    const uBody = section(el, { title: "Universities", note: `${esc(rule?.text || "Croatia's universities by enrolled students.")} Hover a university to find it on the map; click to fly there.` });
    const uMax = Math.max(...unis.map((u) => u.metrics.enrollment));
    uniBars = barList(uBody, {
      rank: true, ariaLabel: "Universities by students",
      rows: [...unis].sort((a, b) => b.metrics.enrollment - a.metrics.enrollment).map((u) => ({ key: u.key, label: u.short || u.name, full: u.name, sub: u.state, value: u.metrics.enrollment, text: `${count3(u.metrics.enrollment)} students`, color: "#4a86d6" })),
      max: uMax,
      onHover: (r) => { const u = r ? unis.find((x) => x.key === r.key) : null; link.hover(u && u.cell != null ? { cells: new Set([u.cell]), label: u.short || u.name } : null); },
      onClick: (r) => { const u = unis.find((x) => x.key === r.key); if (u && fin(u.x)) focusPoint(app, u.x, u.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3))); },
    });
    const inst = won.national?.research_institute;
    if (inst) uBody.insertAdjacentHTML("beforeend", `<p class="adv-note">The largest research institute, <b>${esc(inst.name)}</b>, spent ${money(inst.expenditure_eur)} with ${int(inst.employees)} employees in ${esc(inst.year)}.</p>`);
  }

  if (!counties) {
    el.insertAdjacentHTML("beforeend", `<p class="adv-empty pad">counties.json is not built, so the municipal charts are missing.</p>`);
    el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["dzs_census2021"], []));
    return {};
  }

  // --- higher education vs income -------------------------------------------------------------------------------
  const dBody = section(el, { title: "Higher education and income", note: "Share of residents 15+ with a higher-education degree against taxable income per resident; colour = development index. Drag to select; hover the map to find a place." });
  const dCtl = document.createElement("div");
  dCtl.className = "adv-row";
  dBody.appendChild(dCtl);
  let level = "counties";
  segmented(dCtl, { label: "Places", value: level, options: [{ value: "counties", label: "Municipalities" }, { value: "metros", label: "Towns" }], onChange: (v) => { level = v; drawDeg(); } });
  const lv = () => data.levels[level];
  const inc = (r) => (level === "counties" ? r.v.income : r.v.median_income);
  const devDom = robustDomain(counties.rows.map((r) => r.v.dev_index), 0.02) || [80, 115];
  const devColor = colorScale({ type: "seq", domain: devDom, ramp: RAMPS.seq });
  const scatter = createScatter(dBody, {
    height: 300, points: [],
    x: { label: "Residents 15+ with a degree", fmt: (v) => fmtShort("pct", v) },
    y: { label: "Income per resident (€ a year)", fmt: money },
    size: { label: "Population", fmt: count3, max: 14, min: 1.4 },
    color: (c) => devColor(c), colorLabel: "Development index", colorFmt: (v) => fmtValue("float", v),
    onHover: (p) => link.hover(p ? rowsHighlight(lv(), [p.row]) : null),
    onClick: (p) => lv().focus(p.row),
    onBrush: (set) => {
      const sel = set ? lv().rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(lv(), sel, { dim: true }) : null, { frame: sel.length > 1 });
      selInfo.innerHTML = sel.length ? `<b>${int(sel.length)}</b> ${esc(lv().label.toLowerCase())} · ${count3(sel.reduce((a, r) => a + (r.v.population || 0), 0))} people ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>` : "";
    },
  });
  dBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.seq, domain: devDom, fmt: (v) => String(+v.toFixed(0)), label: "Development index (100 = average)" }));
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  dBody.appendChild(selInfo);
  const clearSel = () => { scatter.setSelected(null); link.base(null); selInfo.innerHTML = ""; };
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearSel(); });
  function drawDeg() {
    clearSel();
    const rows = lv().rows;
    scatter.update({
      points: rows.map((r) => ({ key: r.key, x: r.v.tertiary, y: inc(r), s: r.v.population, c: r.v.dev_index, label: r.name, sub: r.sub, row: r })),
      labels: topBy(rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key),
    });
  }
  drawDeg();

  // --- higher education by municipality ---------------------------------------------------------------------------
  const bBody = section(el, { title: "Where the graduates live", note: "Towns and municipalities by the share of residents 15+ who completed higher education (university, polytechnic or doctorate). Hover a bar to outline those places." });
  const bHost = document.createElement("div");
  bBody.appendChild(bHost);
  const avg = wavg("tertiary");
  const degHist = histogram(bHost, {
    values: counties.rows.map((r) => ({ key: r.key, v: r.v.tertiary })), bins: 30, domain: [0, 0.45], height: 120,
    fmt: (v) => fmtShort("pct", v), unitLabel: "municipalities", label: "Histogram of municipal higher-education shares",
    colorOf: (_, t) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.seq })(t),
    markers: fin(avg) ? [{ v: avg, label: `Croatia ≈ ${pct(avg, 0)}` }] : [],
    onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
  });
  createTable(bBody, {
    caption: "Higher education by municipality", rank: true, maxHeight: 240, search: "Search municipalities",
    rows: counties.rows.filter((r) => fin(r.v.tertiary)),
    columns: [
      { key: "name", label: "Municipality", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
      { key: "population", label: "People", value: (r) => r.v.population, text: (r) => count3(r.v.population) },
      { key: "tertiary", label: "Degree", value: (r) => r.v.tertiary, text: (r) => pct(r.v.tertiary), bar: { max: 0.5, color: "rgba(74,134,214,.4)" }, title: "Residents 15+ with higher education" },
      { key: "income", label: "Income", value: (r) => r.v.income, text: (r) => money(r.v.income), title: "Taxable income per resident, € a year" },
    ],
    sort: { key: "tertiary", dir: "desc" },
    onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
    onClick: (r) => counties.focus(r),
  });

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["dzs_census2021", "mrrfeu_index2024", ...(won?.sources || []), "dzs_students_2023_2024", "revizija_irb_2024"], [
    "Science workers are counted where they live (census), not where they work, and cover whole industries (a software firm's receptionist counts; a hospital's researcher does not).",
    "Higher education is the share of residents aged 15 or more, so places with many students or young adults read lower than their adults alone would.",
    "The Science jobs map colours the towns only (grey hexes are outside them).",
    "University students are enrolled students in 2023/24 (DZS). The map point is the university's seat; some of its faculties are in other towns.",
    ...(data.countiesOffMap ? [`${int(data.countiesOffMap)} of the smallest municipalities are smaller than one hex, so selecting them outlines nothing on the map.`] : []),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? lv().rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      const c = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
      degHist.setHot(c ? degHist.binOf(c.v.tertiary)?.i ?? null : null);
      if (h.item?.kind === "wonder") uniBars?.setHot(h.item.data?.id ?? null);
    },
    onEscape() {
      if (scatter.selected) { clearSel(); return true; }
      return false;
    },
  };
}
