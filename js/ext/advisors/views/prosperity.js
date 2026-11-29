// Prosperity & Homes advisor: income per resident against the development index, the development groups,
// unemployment, and empty and holiday homes.
import { esc, fin, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, dollars, pct, int, count3, fmtShort, fmtValue } from "../core/fmt.js";
import { barList, histogram, rampLegend, stackedBars } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, sourcesHtml, topBy, frameBtn } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";

const BIG_METRO = 10000; // towns in the unemployment rankings (as the yield report)
const GROUP_RAMP = ["#7a1f2b", "#b0452f", "#d98a4a", "#e8c46a", "#c9d77a", "#7fbf8a", "#3f9c82", "#1f6f6a"];

export function mount(ctx) {
  const { app, data, el, link } = ctx;
  const n = data.nat;
  const { states, metros, counties } = data.levels;
  const has = (id) => !!app.lensById?.get(id);
  const wavg = (k) => {
    if (!counties) return null;
    let a = 0, w = 0;
    for (const r of counties.rows) if (fin(r.v[k]) && fin(r.v.population)) { a += r.v[k] * r.v.population; w += r.v.population; }
    return w ? a / w : null;
  };

  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Income per resident", value: dollars(n.median_income), sub: "taxable, a year, 2020–22" },
    { label: "Unemployment", value: pct(n.unemployment), sub: data.vintage },
    ...(counties ? [{ label: "Empty homes ≈", value: pct(wavg("empty_homes"), 0), sub: "of permanent dwellings" }] : []),
  ]));

  // --- map colour -----------------------------------------------------------------------------------------------
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const picker = mapPicker(ctx, mapRow, {
    value: has("income") ? "income" : "terrain",
    options: [
      ...[["income", "Income", "income"], ["development", "Development", "development"], ["unemployment", "Unemployment", "unemployment"], ["empty", "Empty homes", "empty_homes"], ["holiday", "Holiday homes", "holiday_homes"]]
        .filter(([, , id]) => has(id)).map(([value, label, id]) => ({ value, label, lens: () => id })),
      { value: "terrain", label: "Terrain", lens: () => null },
    ],
  });

  // --- income vs development ------------------------------------------------------------------------------------
  const aBody = section(el, { title: "Income and development", note: "Taxable income per resident against the 2024 development index (100 = Croatian average), which mixes income, local budgets, unemployment, population change, ageing and education. Colour = unemployment. Drag a rectangle to select places; hover the map to find one here." });
  const aCtl = document.createElement("div");
  aCtl.className = "adv-row";
  aBody.appendChild(aCtl);
  let level = counties ? "counties" : "metros";
  segmented(aCtl, { label: "Places", value: level, options: [...(counties ? [{ value: "counties", label: "Municipalities" }] : []), { value: "metros", label: "Towns" }, { value: "states", label: "Counties" }], onChange: (v) => { level = v; drawIncome(); } });
  const lv = () => data.levels[level];
  const inc = (r) => (level === "counties" ? r.v.income : r.v.median_income);
  const uDom = robustDomain((counties || metros).rows.map((r) => r.v.unemployment), 0.03) || [0.02, 0.15];
  const uColor = colorScale({ type: "seq", domain: uDom, ramp: RAMPS.heat });
  const scatter = createScatter(aBody, {
    height: 310, points: [],
    x: { label: "Income per resident (€ a year)", fmt: money },
    y: { label: "Development index", fmt: (v) => String(+v.toFixed(0)) },
    size: { label: "Population", fmt: count3, max: 14, min: 1.4 },
    refY: [{ v: 100, label: "Croatian average" }],
    color: (c) => uColor(c), colorLabel: "Unemployment", colorFmt: (v) => pct(v),
    onHover: (p) => { link.hover(p ? rowsHighlight(lv(), [p.row]) : null); incTable.setHot(p ? p.key : null, false); },
    onClick: (p) => lv().focus(p.row),
    onBrush: (set) => {
      const sel = set ? lv().rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(lv(), sel, { dim: true }) : null, { frame: sel.length > 1 });
      incTable.setSelected(set);
      selInfo.innerHTML = sel.length ? `<b>${int(sel.length)}</b> ${esc(lv().label.toLowerCase())} selected · ${count3(sel.reduce((a, r) => a + (r.v.population || 0), 0))} people ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>` : "";
    },
  });
  aBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.heat, domain: uDom, fmt: (v) => fmtShort("pct", v), label: "Unemployment" }));
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  aBody.appendChild(selInfo);
  const clearSel = () => { scatter.setSelected(null); incTable.setSelected(null); link.base(null); selInfo.innerHTML = ""; };
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearSel(); });
  const incTable = createTable(aBody, {
    caption: "Income and development", rank: true, maxHeight: 260, rows: [], search: "Search places",
    columns: [
      { key: "name", label: "Place", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)}${r.level !== "states" ? ` <span class="sub">${esc(r.sub)}</span>` : ""}` },
      { key: "inc", label: "Income", value: inc, text: (r) => dollars(inc(r)), title: "Taxable income per resident, € a year (2020–22)" },
      { key: "dev", label: "Index", value: (r) => r.v.dev_index, text: (r) => fmtValue("float", r.v.dev_index), title: "Development index 2024 (100 = Croatian average)" },
      { key: "grp", label: "Group", value: (r) => r.v.dev_group, html: (r) => (fin(r.v.dev_group) ? `<span class="dot" style="background:${GROUP_RAMP[Math.min(7, Math.round((r.v.dev_group - 1) * (level === "states" ? 7 / 3 : 1)))]}"></span>${r.v.dev_group}` : "–"), title: "Development group (1 = least developed)" },
    ],
    sort: { key: "dev", dir: "asc" },
    onHover: (r) => { link.hover(r ? rowsHighlight(lv(), [r]) : null); scatter.setHot(r ? r.key : null); },
    onClick: (r) => lv().focus(r),
  });
  function drawIncome() {
    clearSel();
    const rows = lv().rows.filter((r) => fin(inc(r)) && fin(r.v.dev_index));
    scatter.update({
      points: rows.map((r) => ({ key: r.key, x: inc(r), y: r.v.dev_index, s: r.v.population, c: r.v.unemployment, label: r.name, sub: r.sub, row: r })),
      labels: topBy(rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key),
    });
    incTable.setRows(rows);
  }
  drawIncome();

  // --- development groups ---------------------------------------------------------------------------------------
  if (counties) {
    const gBody = section(el, { title: "The development groups", note: "The 2024 index sorts towns and municipalities into eight groups of equal size by rank: group 1 is the least developed eighth, group 8 the most developed. Each row shows how many places and how many people are in the group. Hover a group to outline its places." });
    const groups = new Map();
    for (const r of counties.rows) {
      const g = r.v.dev_group;
      if (!fin(g)) continue;
      if (!groups.has(g)) groups.set(g, { rows: [], pop: 0 });
      const x = groups.get(g);
      x.rows.push(r);
      x.pop += r.v.population || 0;
    }
    const gKeys = [...groups.keys()].sort((a, b) => a - b);
    const keys = [{ key: "pop", label: "Residents", color: "#3f9c82" }];
    stackedBars(gBody, {
      rows: gKeys.map((g) => ({ key: String(g), label: `Group ${g}`, sub: `${int(groups.get(g).rows.length)} places`, parts: { pop: groups.get(g).pop }, total: groups.get(g).pop, text: count3(groups.get(g).pop) })),
      keys, fmt: (v) => `${count3(v)} people`, ariaLabel: "Residents by development group",
      onHover: (x) => link.hover(x ? rowsHighlight(counties, groups.get(+x.row.key).rows, { dim: true, color: GROUP_RAMP[+x.row.key - 1], label: `Development group ${x.row.key}` }) : null),
      onClick: (x) => { link.base(rowsHighlight(counties, groups.get(+x.row.key).rows, { dim: true, color: GROUP_RAMP[+x.row.key - 1], label: `Development group ${x.row.key}` }), { frame: true }); if (has("development")) picker.set("development"); },
    });
    gBody.insertAdjacentHTML("beforeend", `<p class="adv-note">The groups have equal numbers of places, not of people: the big towns sit in the top groups.</p>`);
  }

  // --- unemployment ---------------------------------------------------------------------------------------------
  const uBody = section(el, { title: "Unemployment", note: `Unemployed ÷ economically active residents (${esc(data.vintage)}). Towns of ${int(BIG_METRO)}+ people.` });
  const uHost = document.createElement("div");
  let uLevel = "states";
  segmented(uBody, { label: "Areas", value: uLevel, options: [{ value: "states", label: "Counties" }, { value: "metros", label: "Towns" }], onChange: (v) => { uLevel = v; drawU(); } });
  uBody.appendChild(uHost);
  function drawU() {
    uHost.innerHTML = "";
    const lvU = uLevel === "states" ? states : metros;
    const min = uLevel === "states" ? 0 : BIG_METRO;
    const high = topBy(lvU.rows, (r) => r.v.unemployment, { n: 8, min });
    const low = topBy(lvU.rows, (r) => r.v.unemployment, { n: 8, min, asc: true });
    const max = Math.max(...high.map((x) => x.v));
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: uLevel === "metros" ? x.r.sub : "", value: x.v, text: pct(x.v), tone: x.v > n.unemployment * 1.03 ? "bad" : x.v < n.unemployment * 0.97 ? "good" : null, row: x.r }));
    const o = { max, onHover: (r) => link.hover(r ? rowsHighlight(lvU, [r.row]) : null), onClick: (r) => lvU.focus(r.row) };
    uHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Highest</h4>`);
    barList(uHost, { ...o, rows: mk(high) });
    uHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Lowest</h4>`);
    barList(uHost, { ...o, rows: mk(low) });
    uHost.insertAdjacentHTML("beforeend", `<p class="adv-note">Croatia: ${pct(n.unemployment)}.</p>`);
  }
  drawU();

  // --- empty and holiday homes ----------------------------------------------------------------------------------
  let homeHist = null, homeTable = null, hKey = "empty_homes";
  if (counties) {
    const hBody = section(el, { title: "Empty and holiday homes", note: "Empty homes: unoccupied dwellings ÷ dwellings for permanent living. Holiday homes: dwellings used only for rest and recreation ÷ all dwellings. Both from the Census 2021. Hover a bar to outline those places." });
    const hCtl = document.createElement("div");
    hCtl.className = "adv-row";
    hBody.appendChild(hCtl);
    const hHost = document.createElement("div");
    hBody.appendChild(hHost);
    segmented(hCtl, {
      label: "Measure", value: hKey,
      options: [{ value: "empty_homes", label: "Empty homes" }, { value: "vacation_homes", label: "Holiday homes" }],
      onChange: (v) => { hKey = v; drawHomes(); const id = v === "empty_homes" ? "empty" : "holiday"; if (has(v === "empty_homes" ? "empty_homes" : "holiday_homes")) picker.set(id); },
    });
    function drawHomes() {
      hHost.innerHTML = "";
      const avg = wavg(hKey);
      homeHist = histogram(hHost, {
        values: counties.rows.map((r) => ({ key: r.key, v: r.v[hKey], w: r.v.population })), bins: 30, domain: hKey === "empty_homes" ? [0, 0.8] : [0, 0.6], height: 120,
        fmt: (v) => fmtShort("pct", v), unitLabel: "municipalities", label: `Histogram of municipal ${hKey === "empty_homes" ? "empty" : "holiday"} home shares`,
        colorOf: (_, t) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.heat })(t),
        markers: fin(avg) ? [{ v: avg, label: `Croatia ≈ ${pct(avg, 0)}` }] : [],
        onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
      });
      if (homeTable) homeTable.setColumns(homeCols(), { key: hKey, dir: "desc" });
    }
    const homeCols = () => [
      { key: "name", label: "Municipality", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
      { key: "population", label: "People", value: (r) => r.v.population, text: (r) => count3(r.v.population) },
      { key: "empty_homes", label: "Empty", value: (r) => r.v.empty_homes, text: (r) => pct(r.v.empty_homes, 0), bar: hKey === "empty_homes" ? { max: 1, color: "rgba(232,119,74,.4)" } : null, title: "Empty homes: share of permanent dwellings" },
      { key: "vacation_homes", label: "Holiday", value: (r) => r.v.vacation_homes, text: (r) => pct(r.v.vacation_homes, 0), bar: hKey === "vacation_homes" ? { max: 1, color: "rgba(201,164,92,.4)" } : null, title: "Holiday homes: share of all dwellings" },
    ];
    drawHomes();
    homeTable = createTable(hBody, {
      caption: "Empty and holiday homes", rank: true, maxHeight: 240, rows: counties.rows.filter((r) => fin(r.v.empty_homes) || fin(r.v.vacation_homes)), search: "Search municipalities",
      columns: homeCols(),
      sort: { key: hKey, dir: "desc" },
      onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
      onClick: (r) => counties.focus(r),
    });
    ctx.cleanup(() => homeTable.destroy());
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["mrrfeu_index2024", "dzs_census2021"], [
    "Income is the average taxable income per resident (2020–22), not per household and not after tax. It predates the 2023 change to the euro and the recent rise in wages, and was converted from kuna at 7.5345.",
    "The development index ranks places against each other; a small change in the index can move a place into another group.",
    "Unemployment is from the Census 2021 (people's own answers), not the register of the employment service.",
    "Empty and holiday homes use the census dwelling count: an empty home can be a ruin, a home for sale or a home left by emigrants.",
    "County figures marked ≈ are population-weighted means of their municipalities.",
    ...(data.countiesOffMap ? [`${int(data.countiesOffMap)} of the smallest municipalities are smaller than one hex, so selecting them outlines nothing on the map.`] : []),
  ]));

  return {
    onMapHover(h) {
      const l = lv();
      const r = h.cell >= 0 ? l.rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      incTable.setHot(r ? r.key : null);
      if (counties) {
        const c = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
        homeTable?.setHot(c ? c.key : null, false);
        homeHist?.setHot(c ? homeHist.binOf(c.v[hKey])?.i ?? null : null);
      }
    },
    onEscape() {
      if (scatter.selected) { clearSel(); return true; }
      return false;
    },
  };
}
