// Military advisor ("General"): the Croatian Armed Forces' installations and training ranges (OpenStreetMap + MORH
// lists, military.json), installations by county, and the national personnel and defence budget (MORH, NATO).
// No personnel or spending is published by county or base, so none is shown.
import { esc, fin, el as mk } from "../core/util.js";
import { int, count3 } from "../core/fmt.js";
import { stackedBars, sizeLegend, swatchLegend, columnChart } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { section, tiles, chips, segmented, sourcesHtml } from "../core/view.js";
import { extendData } from "../core/data.js";
import { frameBox, focusPoint } from "../core/frame.js";

// Original colours per component (branch hues).
const COMP_COLOR = { army: "#7d9a46", navy: "#3f6fc2", air_force: "#6fb3e0", other: "#9a9aa8" };
const COMP_SHORT = { army: "Army", navy: "Navy", air_force: "Air Force", other: "Joint / other" };
const TIER_LABEL = { major: "Major", base: "Base", site: "Site" };
const AREA_CAP = 250; // km²: circles stop growing here (the largest range is about 240 km²)
const meur = (v) => (fin(v) ? `€${v >= 1000 ? (v / 1000).toFixed(2) + "B" : int(v) + "M"}` : "–"); // million euros

export async function mount(ctx) {
  const { app, data, el, link } = ctx;
  await extendData(data, ["military"]);
  const mil = app.data.military;
  if (!mil) {
    el.innerHTML = `<p class="adv-empty pad">military.json is not built, so the General has nothing to report.</p>`;
    return {};
  }
  const { states: stLevel } = data.levels;
  const comps = (mil.components || []).map((c) => ({ ...c, color: COMP_COLOR[c.id] || "#9a9aa8", short: COMP_SHORT[c.id] || c.name }));
  const compById = new Map(comps.map((c) => [c.id, c]));
  const insts = (mil.installations || []).map((it, i) => ({ ...it, key: it.id || String(i) }));
  const instByKey = new Map(insts.map((it) => [it.key, it]));
  const nat = mil.national || {};
  const vint = mil.vintage || {};
  const stateIdx = (abbr) => stLevel.byKey.get(abbr)?.ref ?? null;
  const stateName = (abbr) => stLevel.byKey.get(abbr)?.name || abbr;
  const instCells = (it) => (it.cells && it.cells.length ? it.cells : it.cell != null ? [it.cell] : []);
  // cell → the installation boundaries covering it (largest first), for map → dashboard.
  const cellInst = new Map();
  for (const it of insts) for (const c of instCells(it)) if (!cellInst.has(c)) cellInst.set(c, it);
  const cellRange = new Map();
  for (const r of mil.ranges || []) for (const c of r.cells || []) if (!cellRange.has(c)) cellRange.set(c, r);

  const st = { comps: new Set(comps.map((c) => c.id)), tier: "all", state: null };

  // --- headline -------------------------------------------------------------------------------------------------
  const ap = nat.active_personnel;
  const nato = (nat.nato_by_year || []).filter((y) => fin(y.expenditure_meur)).sort((a, b) => a.year - b.year);
  const lastNato = nato[nato.length - 1];
  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Active military", value: ap ? int(ap.value) : "–", sub: ap ? `MORH, ${esc(ap.date || "")}` : "" },
    { label: `Defence ${lastNato?.year || ""}`, value: lastNato ? meur(lastNato.expenditure_meur) : "–", sub: lastNato ? `${lastNato.pct_gdp}% of GDP · NATO${lastNato.estimate ? " estimate" : ""}` : "" },
    { label: "Installations", value: int(insts.length), sub: `${int((mil.ranges || []).length)} training ranges` },
  ]) + `<p class="adv-callout">${esc(mil.caveats || "No headcount is published for individual bases.")} The map sizes each site by its mapped area.</p>`);

  // --- installations --------------------------------------------------------------------------------------------
  const iBody = section(el, {
    title: "Installations", kicker: esc(vint.installations || ""),
    note: `Every Croatian Armed Forces site mapped in OpenStreetMap or listed by MORH: circle area follows its mapped area (capped at ${int(AREA_CAP)} km²). ${esc(mil.rules?.tier || "")}`,
  });
  const counts = new Map();
  for (const it of insts) counts.set(it.component, (counts.get(it.component) || 0) + 1);
  const compChips = chips(iBody, {
    label: "Branches",
    items: comps.filter((c) => counts.get(c.id)).map((c) => ({ key: c.id, label: c.short, color: c.color, count: counts.get(c.id) })),
    onChange: (on) => { st.comps = on; apply(); },
  });
  const tRow = mk("div", "adv-row");
  iBody.appendChild(tRow);
  segmented(tRow, {
    label: "Size", value: st.tier,
    options: [{ value: "major", label: "Major" }, { value: "big", label: "Major & bases" }, { value: "all", label: "Every site" }],
    onChange: (v) => { st.tier = v; apply(); },
  });
  const allBtn = mk("button", "adv-mini");
  allBtn.type = "button";
  allBtn.textContent = "All branches";
  allBtn.addEventListener("click", () => { st.comps = new Set(comps.map((c) => c.id)); compChips.set(st.comps); apply(); });
  tRow.appendChild(allBtn);
  const stateChip = mk("div", "adv-row adv-filterbar");
  iBody.appendChild(stateChip);
  stateChip.addEventListener("click", (e) => { if (e.target.closest("[data-clear-state]")) setState(null); });
  const legend = mk("div");
  legend.innerHTML = sizeLegend([5, 50, AREA_CAP], (v) => 14 * Math.sqrt(v / AREA_CAP), (v) => `${int(v)} km²`, "Circle area = mapped area");
  iBody.appendChild(legend);
  const instTable = createTable(iBody, {
    caption: "Croatian Armed Forces installations", search: "Search installations, counties", rank: true, maxHeight: 280,
    searchText: (r) => `${r.name} ${r.state} ${stateName(r.state)} ${compById.get(r.component)?.name || ""} ${r.detail || ""}`,
    columns: [
      { key: "name", label: "Installation", align: "l", width: "minmax(0,1.9fr)", value: (r) => r.name, html: (r) => `<i class="dot" style="background:${esc(compById.get(r.component)?.color || "#999")}"></i>${esc(r.name)}${r.joint ? ` <span class="sub">joint</span>` : ""}`, tip: (r) => `${r.name} · ${compById.get(r.component)?.name || r.component}${r.detail ? ` · ${r.detail}` : ""}` },
      { key: "component", label: "Branch", align: "l", width: "minmax(0,.9fr)", hideBelow: 400, value: (r) => compById.get(r.component)?.short, text: (r) => compById.get(r.component)?.short || r.component },
      { key: "tier", label: "Tier", align: "l", width: "46px", value: (r) => ({ major: 0, base: 1, site: 2 })[r.tier], text: (r) => TIER_LABEL[r.tier] || r.tier },
      { key: "state", label: "County", align: "l", width: "50px", value: (r) => r.state, text: (r) => r.state || "–", tip: (r) => stateName(r.state) },
      { key: "area", label: "Area", width: "minmax(0,.8fr)", value: (r) => r.area_km2, text: (r) => (fin(r.area_km2) ? `${r.area_km2 >= 10 ? int(r.area_km2) : r.area_km2.toFixed(1)} km²` : "–"), title: "Mapped area of the site (OpenStreetMap)" },
    ],
    rows: [], sort: { key: "area", dir: "desc" },
    onHover: (r) => {
      link.hover(r ? { cells: new Set(instCells(r)), label: r.name } : null);
      bubbles.setHot(r ? r.key : null);
    },
    onClick: (r) => flyTo(r),
  });
  function flyTo(r) {
    if (r.cells && r.cells.length > 2) {
      const b = app.highlightBounds({ cells: new Set(r.cells) });
      if (b) return frameBox(app, b, { pad: 60, maxScale: 3 });
    }
    focusPoint(app, r.x, r.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3)));
  }

  // --- by county ------------------------------------------------------------------------------------------------
  const sBody = section(el, {
    title: "Installations by county",
    note: "Mapped installations per county, by branch. Click a county to see its sites and filter the table to it; click it again to clear.",
  });
  const sHost = mk("div");
  sBody.appendChild(sHost);
  sBody.insertAdjacentHTML("beforeend", swatchLegend(comps.filter((c) => counts.get(c.id)).map((c) => ({ label: c.short, color: c.color }))));
  const detail = mk("div", "adv-detail");
  sBody.appendChild(detail);
  const byState = new Map();
  for (const it of insts) {
    if (!it.state) continue;
    if (!byState.has(it.state)) byState.set(it.state, {});
    const o = byState.get(it.state);
    o[it.component] = (o[it.component] || 0) + 1;
  }
  const sRows = [...byState].map(([abbr, parts]) => ({ key: abbr, label: stateName(abbr), parts, total: Object.values(parts).reduce((a, v) => a + v, 0) }))
    .map((r) => ({ ...r, text: int(r.total) })).sort((a, b) => b.total - a.total);
  const stacks = stackedBars(sHost, {
    rows: sRows, keys: comps.map((c) => ({ key: c.id, label: c.short, color: c.color })), fmt: (v) => `${int(v)} sites`, ariaLabel: "Installations by county",
    onHover: (x) => {
      if (!x) return link.hover(null);
      const i = stateIdx(x.row.key);
      link.hover(i != null ? { states: new Set([i]), dimOthers: true, label: x.row.label } : null);
    },
    onClick: (x) => setState(st.state === x.row.key ? null : x.row.key, true),
  });
  const none = stLevel.rows.filter((r) => !byState.has(r.key)).map((r) => r.name);
  if (none.length) sBody.insertAdjacentHTML("beforeend", `<p class="adv-note">No mapped installation: ${esc(none.join(", "))}.</p>`);

  function drawDetail() {
    const abbr = st.state;
    if (!abbr) { detail.innerHTML = ""; return; }
    const list = insts.filter((it) => it.state === abbr);
    const area = list.reduce((a, it) => a + (fin(it.area_km2) ? it.area_km2 : 0), 0);
    const nr = (mil.ranges || []).filter((r) => r.state === abbr).length;
    const by = comps.map((c) => [c.short, list.filter((it) => it.component === c.id).length]).filter(([, v]) => v > 0);
    detail.innerHTML = `<div class="adv-card-detail">
      <h4 class="adv-h4">${esc(stateName(abbr))}</h4>
      ${tiles([
        { label: "Installations", value: int(list.length), sub: by.map(([k, v]) => `${k} ${v}`).join(" · ") },
        { label: "Mapped area", value: `${area >= 10 ? int(area) : area.toFixed(1)} km²`, sub: "all its sites" },
        { label: "Training ranges", value: int(nr), sub: "in the county" },
      ])}
      ${list.length ? `<p class="adv-note"><b>Largest:</b> ${[...list].sort((a, b) => (b.area_km2 || 0) - (a.area_km2 || 0)).slice(0, 4).map((it) => esc(it.name)).join(" · ")}</p>` : ""}
    </div>`;
  }

  // --- ranges ---------------------------------------------------------------------------------------------------
  const ranges = (mil.ranges || []).map((r) => ({ ...r, key: r.id }));
  let rTable = null;
  if (ranges.length) {
    const rBody = section(el, { title: "Training ranges", note: esc(mil.rules?.ranges || "") });
    rTable = createTable(rBody, {
      caption: "Military training ranges", rank: true, maxHeight: 240,
      columns: [
        { key: "name", label: "Range", align: "l", width: "minmax(0,2fr)", value: (r) => r.name, html: (r) => `<i class="dot" style="background:${esc(compById.get(r.component)?.color || "#999")}"></i>${esc(r.name)}` },
        { key: "state", label: "County", align: "l", width: "50px", value: (r) => r.state, text: (r) => r.state || "–", tip: (r) => stateName(r.state) },
        { key: "area", label: "Area", width: "minmax(0,.9fr)", value: (r) => r.area_km2, text: (r) => `${r.area_km2 >= 10 ? int(r.area_km2) : r.area_km2.toFixed(1)} km²`, bar: { max: Math.max(...ranges.map((r) => r.area_km2 || 0), 1), color: "rgba(194,74,62,.3)" } },
      ],
      rows: ranges, sort: { key: "area", dir: "desc" },
      onHover: (r) => link.hover(r ? { cells: new Set(r.cells || []), dimOthers: true, color: "#f09a7f", label: r.name } : null),
      onClick: (r) => { const b = app.highlightBounds({ cells: new Set(r.cells || []) }); if (b) frameBox(app, b, { pad: 60, maxScale: 2.6 }); },
    });
  }

  // --- personnel and budget -------------------------------------------------------------------------------------
  if (nato.length) {
    const pBody = section(el, { title: "Spending and troops over time", kicker: "Croatia, NATO figures", note: esc(nat.nato_note || "NATO definition of defence expenditure, current prices.") });
    let pMode = "spend";
    const pHost = mk("div");
    segmented(pBody, {
      label: "Show", value: pMode,
      options: [{ value: "spend", label: "Spending" }, { value: "pct", label: "% of GDP" }, { value: "troops", label: "Military personnel" }],
      onChange: (v) => { pMode = v; drawNato(); },
    });
    pBody.appendChild(pHost);
    function drawNato() {
      pHost.innerHTML = "";
      const M = {
        spend: { v: (y) => y.expenditure_meur, f: meur, label: "Defence spending" },
        pct: { v: (y) => y.pct_gdp, f: (v) => `${(+v).toFixed(2)}%`, label: "Share of GDP" },
        troops: { v: (y) => y.military_personnel, f: (v) => int(v), label: "Military personnel" },
      }[pMode];
      const list = nato.filter((y) => fin(M.v(y)));
      pHost.appendChild(columnChart(list, {
        value: M.v, label: (y) => `${y.year}: ${M.f(M.v(y))}${y.estimate ? " (estimate)" : ""}`, max: (m) => `${M.f(m)} max`,
        colorOf: (y) => (y.estimate ? "#a9c3d6" : "#6f91ad"), ariaLabel: `${M.label} by year`,
      }));
      const a = list[0], b = list[list.length - 1];
      if (a && b) pHost.insertAdjacentHTML("beforeend", `<p class="adv-note">${a.year}: <b>${M.f(M.v(a))}</b> → ${b.year}: <b>${M.f(M.v(b))}</b>. Light columns are NATO estimates.</p>`);
    }
    drawNato();
    const bud = (nat.morh_budget || []).filter((x) => fin(x.value_eur));
    if (bud.length) pBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">The ministry's own budget (MORH)</h4><ul class="adv-olist">${bud.map((x) => `<li><b>${esc(x.year)}</b>: ${meur(x.value_eur / 1e6)} <span class="sub">${esc(x.kind || "")}</span></li>`).join("")}</ul>`);
    if (ap?.detail) pBody.insertAdjacentHTML("beforeend", `<p class="adv-note">Active military personnel ${esc(ap.date || "")}: ${int(ap.value)} (${esc(ap.detail)}).</p>`);
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, [...(mil.sources || []), "osm_overpass", "morh_defence_report_2025", "nato_def_exp_2025", "morh_financial_plan_2026"], [
    esc(mil.caveats || ""),
    "Installations are the military areas in OpenStreetMap plus MORH lists. The branch comes from a short list of known bases, else from the name; a few sites can be filed under the wrong branch.",
    "Tiers come from mapped area and type, never headcount: a 'major' range can have few people, a small headquarters many.",
    "NATO's definition of defence spending is not the ministry's budget, so the NATO series and the MORH budget do not match.",
  ].filter(Boolean)));

  // --- map ------------------------------------------------------------------------------------------------------
  const bubbles = ctx.bubbles("bases", {
    rMax: 14, minR: 2.6, alpha: 0.6,
    tip: (b) => {
      const it = b.it, c = compById.get(it.component);
      return `<b>${esc(it.name)}</b><br>${esc(c?.name || it.component)} · ${esc(TIER_LABEL[it.tier] || it.tier)}${fin(it.area_km2) ? ` · ${it.area_km2 >= 10 ? int(it.area_km2) : it.area_km2.toFixed(1)} km²` : ""}${it.state ? ` · ${esc(stateName(it.state))}` : ""}${it.detail ? `<br><span class="sub">${esc(it.detail)}</span>` : ""}`;
    },
    onHover: (b) => {
      instTable.setHot(b ? b.key : null);
      link.hover(b && b.it.cells?.length ? { cells: new Set(b.it.cells), noBeacon: true } : null);
    },
    onClick: (b) => { instTable.setHot(b.key); flyTo(b.it); },
  });

  function visible() {
    return insts.filter((it) => st.comps.has(it.component) && (st.tier === "all" || it.tier === "major" || (st.tier === "big" && it.tier === "base")) && (!st.state || it.state === st.state));
  }
  function setState(abbr, fly = false) {
    st.state = abbr;
    stacks.setSelected(abbr);
    apply();
    drawDetail();
    const i = abbr ? stateIdx(abbr) : null;
    if (i != null && fly) {
      const b = app.highlightBounds({ states: new Set([i]) });
      if (b) frameBox(app, b, { pad: 30, maxScale: 2.6 });
    }
  }
  function apply() {
    const vis = visible();
    instTable.setRows(vis);
    bubbles.set(vis.map((it) => ({ key: it.key, x: it.x, y: it.y, value: fin(it.area_km2) ? Math.min(AREA_CAP, it.area_km2) : 0, color: compById.get(it.component)?.color || "#999", it })), { vMax: AREA_CAP });
    const i = st.state ? stateIdx(st.state) : null;
    link.base(i != null ? { states: new Set([i]), dimOthers: true } : null);
    stateChip.innerHTML = st.state
      ? `<span class="adv-fchip">County: <b>${esc(stateName(st.state))}</b> · ${int(vis.length)} sites<button type="button" data-clear-state aria-label="Clear the county filter">✕</button></span>`
      : "";
  }
  apply();

  return {
    onMapHover(h) {
      const owner = h.cell >= 0 ? app.w.raw.owner[h.cell] : -1;
      const abbr = owner >= 0 ? stLevel.rows[owner]?.key : null;
      stacks.setHot(abbr || null);
      const r = h.cell >= 0 ? cellRange.get(h.cell) : null;
      rTable?.setHot(r ? r.id : null, !!r);
      // A fort or range drawn by the map-art layer names its record; otherwise the site under the pointer.
      const inst = h.item?.kind === "fort" ? instByKey.get(h.item.data?.id) : h.cell >= 0 ? cellInst.get(h.cell) : null;
      if (inst) instTable.setHot(inst.key);
      if (h.item?.kind === "range") rTable?.setHot(h.item.data?.id ?? null);
    },
    onMapClick(ev) {
      const fort = ev.item?.kind === "fort" ? instByKey.get(ev.item.data?.id) : null;
      if (fort) { instTable.setHot(fort.key); flyTo(fort); return true; }
      // A click on a county (not a town) filters the General's view to it; a second click clears it.
      if (ev.city || ev.state == null) return false;
      const abbr = stLevel.rows[ev.state]?.key;
      if (!abbr) return false;
      setState(st.state === abbr ? null : abbr);
      return true;
    },
    onEscape() {
      if (st.state) { setState(null); return true; }
      return false;
    },
  };
}
