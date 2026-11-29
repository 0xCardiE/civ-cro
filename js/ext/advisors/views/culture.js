// Culture advisor ("Keeper of Wonders"): wonders by published rule (wonders.json: national and nature parks, UNESCO
// sites, universities, landmarks), faith from the Census 2021 (counties.json columns and the faith lenses), tourism,
// and the hazards places endure (the earthquakes and wildfire lenses: Croatia has no FEMA-style disaster file).
import { esc, fin, el as mk } from "../core/util.js";
import { int, pct, count3, fmtValue } from "../core/fmt.js";
import { barList, shareBar } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { section, tiles, segmented, mapPicker, sourcesHtml } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { frameBox, focusPoint } from "../core/frame.js";

// Wonder kinds as the map draws them; park kinds (natural, coastal, recreation, monument) share the Nature colour.
const KIND = {
  natural: { label: "Nature", color: "#6aa84f" },
  university: { label: "Universities", color: "#4a86d6" },
  landmark: { label: "Landmarks", color: "#e0b54c" },
};
const kindOf = (k) => (k === "university" || k === "landmark" ? k : "natural");
const RULE_TITLE = { national_park: "National parks", park_unit: "Nature parks", research_university: "Universities", unesco: "UNESCO World Heritage", landmark: "Landmarks" };
const RULE_COUNT = { national_park: "national parks", park_unit: "nature parks", research_university: "universities", unesco: "UNESCO sites", landmark: "landmarks" };
const FAITH = [
  { key: "catholic", label: "Catholic", color: "#c8643b", lens: "faith" },
  { key: "orthodox", label: "Orthodox", color: "#4f7cc0", lens: null },
  { key: "no_religion", label: "No religion", color: "#9a9aa8", lens: "secular" },
];
const HAZ = {
  earthquakes: { label: "Earthquakes", color: "#cf6a4a", unit: "M4+ quakes within 25 km, mean over the hexes", fmt: (v) => fmtValue("float", v) },
  wildfire: { label: "Wildfires", color: "#e8774a", unit: "land burnt since 2000 (share)", fmt: (v) => pct(v, 1) },
};

export async function mount(ctx) {
  const { app, data, el, link } = ctx;
  const won = await app.loadData("wonders").catch(() => null);
  const { states: stLevel, counties } = data.levels;
  const lens = (id) => app.lensById?.get(id) || null;
  const nation = app.data.nation?.nation || {};

  // --- headline -------------------------------------------------------------------------------------------------
  const wonders = (won?.wonders || []).map((w) => ({ ...w, key: w.id }));
  const byRule = (id) => wonders.filter((w) => w.rule === id).length;
  const ruleIds = (won?.rules || []).map((r) => r.id);
  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Wonders", value: int(wonders.length), sub: ruleIds.filter((id) => byRule(id)).map((id) => `${byRule(id)} ${RULE_COUNT[id] || (RULE_TITLE[id] || id).toLowerCase()}`).join(" · ") },
    { label: "Park visitors", value: count3(won?.national?.park_visits), sub: `national parks, ${won?.national?.park_visits_year || ""}` },
    { label: "Tourist nights", value: count3(nation.tourist_nights), sub: fin(nation.tourist_arrivals) ? `${count3(nation.tourist_arrivals)} arrivals a year (DZS)` : "a year (DZS)" },
  ]));

  // --- map colour -----------------------------------------------------------------------------------------------
  const mapRow = mk("div", "adv-sec adv-mapsec");
  el.appendChild(mapRow);
  const picker = mapPicker(ctx, mapRow, {
    value: "terrain",
    options: [
      { value: "terrain", label: "Terrain", lens: () => null },
      ...[["faith", "Catholic", "faith"], ["secular", "No religion", "secular"], ["trad", "Largest faith", "faith_tradition"], ["tourism", "Tourism", "tourism"], ["earthquakes", "Earthquakes", "earthquakes"], ["wildfire", "Wildfires", "wildfire"]]
        .filter(([, , id]) => lens(id)).map(([value, label, id]) => ({ value, label, lens: () => id })),
    ],
  });
  const pick = (v) => { if (lens(v === "trad" ? "faith_tradition" : v)) picker.set(v); };

  // --- wonders --------------------------------------------------------------------------------------------------
  let wonderBars = [];
  const bubbles = ctx.bubbles("wonders", {
    rMax: 9, minR: 9, alpha: 0.28,
    tip: (b) => `<b>${esc(b.it.name)}</b><br>${esc(RULE_TITLE[b.it.rule] || b.it.kind)}${b.it.curated ? "" : ` #${b.it.rank}`} · ${esc(metricText(b.it))}${b.it.metrics?.note ? `<br><span class="sub">${esc(b.it.metrics.note)}</span>` : ""}`,
    onHover: (b) => { for (const w of wonderBars) w.setHot(b ? b.key : null); },
    onClick: (b) => flyTo(b.it),
  });
  if (won && wonders.length) {
    const wBody = section(el, { title: "Wonders", kicker: "Each chosen by a published rule", note: "Parks are ranked by visitors, universities by students; UNESCO sites and landmarks are listed alphabetically. Hover a wonder to find it on the map; click to fly there." });
    let kind = "all";
    segmented(wBody, {
      label: "Kind", value: kind,
      options: [{ value: "all", label: "All" }, ...Object.entries(KIND).filter(([k]) => wonders.some((w) => kindOf(w.kind) === k)).map(([k, v]) => ({ value: k, label: v.label }))],
      onChange: (v) => { kind = v; drawWonders(); },
    });
    const wHost = mk("div");
    wBody.appendChild(wHost);
    function drawWonders() {
      wHost.innerHTML = "";
      wonderBars = [];
      const vis = wonders.filter((w) => kind === "all" || kindOf(w.kind) === kind);
      for (const rule of won.rules || []) {
        const list = vis.filter((w) => w.rule === rule.id);
        if (!list.length) continue;
        wHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(RULE_TITLE[rule.id] || rule.title || rule.id)}</h4><p class="adv-note adv-rule">${esc(rule.text)}</p>`);
        const host = mk("div");
        wHost.appendChild(host);
        wonderBars.push(barList(host, {
          rank: !rule.curated, compact: true, ariaLabel: RULE_TITLE[rule.id] || rule.id,
          rows: list.map((w) => ({ key: w.key, label: w.short || w.name, full: w.name, sub: w.state, value: valueOf(w), text: metricText(w), color: KIND[kindOf(w.kind)]?.color })),
          onHover: (r) => {
            const w = r ? wonders.find((x) => x.key === r.key) : null;
            link.hover(w ? { cells: new Set(w.cells && w.cells.length ? w.cells : w.cell != null ? [w.cell] : []), label: w.short || w.name } : null);
            bubbles.setHot(w ? w.key : null);
          },
          onClick: (r) => flyTo(wonders.find((x) => x.key === r.key)),
        }));
      }
      bubbles.set(vis.filter((w) => fin(w.x) && fin(w.y)).map((w) => ({ key: w.key, x: w.x, y: w.y, value: 1, color: KIND[kindOf(w.kind)]?.color || "#ccc", it: w })), { vMax: 1 });
    }
    drawWonders();
    wBody.insertAdjacentHTML("beforeend", `<p class="adv-note">Map markers: <i class="dot" style="background:${KIND.natural.color}"></i>parks · <i class="dot" style="background:${KIND.university.color}"></i>universities · <i class="dot" style="background:${KIND.landmark.color}"></i>UNESCO sites and landmarks.</p>`);
    const museums = (won.museums || []).filter((m) => fin(m.visits)).sort((a, b) => b.visits - a.visits);
    if (museums.length) {
      wBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">The most visited museums, ${esc(museums[0].year || "")}</h4>`);
      barList(wBody, {
        rank: true, compact: true, ariaLabel: "Most visited museums",
        rows: museums.slice(0, 10).map((m, i) => ({ key: `m${i}`, label: m.name, value: m.visits, text: `${count3(m.visits)} visitors`, color: "#c25b9a" })),
      });
    }
  } else el.insertAdjacentHTML("beforeend", `<p class="adv-empty pad">wonders.json is not built.</p>`);
  function flyTo(w) {
    if (!w) return;
    if (w.cells && w.cells.length > 2) {
      const b = app.highlightBounds({ cells: new Set(w.cells) });
      if (b) return frameBox(app, b, { pad: 60, maxScale: 3 });
    }
    focusPoint(app, w.x, w.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3.2)));
  }

  // --- faith ----------------------------------------------------------------------------------------------------
  let faithStates = null;
  if (counties && counties.field("catholic")) {
    const fBody = section(el, { title: "Faith", kicker: "DZS Census 2021" });
    const note = lens("faith")?.note;
    if (note) fBody.insertAdjacentHTML("beforeend", `<p class="adv-callout adv-caveat">${esc(note)}</p>`);
    let pop = 0;
    const sums = Object.fromEntries(FAITH.map((f) => [f.key, 0]));
    for (const r of counties.rows) {
      if (!fin(r.v.population)) continue;
      pop += r.v.population;
      for (const f of FAITH) if (fin(r.v[f.key])) sums[f.key] += r.v[f.key] * r.v.population;
    }
    const shares = Object.fromEntries(FAITH.map((f) => [f.key, pop ? sums[f.key] / pop : 0]));
    const rest = Math.max(0, 1 - FAITH.reduce((a, f) => a + shares[f.key], 0));
    fBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Residents by declared religion</h4>`);
    // Hover a faith: the 40 towns and municipalities where its share is highest.
    const topRows = (k) => [...counties.rows].filter((r) => fin(r.v[k])).sort((a, b) => b.v[k] - a.v[k]).slice(0, 40);
    shareBar(fBody, {
      parts: [...FAITH.map((f) => ({ key: f.key, label: f.label, value: shares[f.key], color: f.color, text: pct(shares[f.key]) })), { key: "other", label: "Other, undeclared or unknown", value: rest, color: "#5f5a52", text: pct(rest) }],
      onHover: (p) => link.hover(p && p.key !== "other" ? rowsHighlight(counties, topRows(p.key), { dim: true, label: `Highest ${p.label} share` }) : null),
      onClick: (p) => { const f = FAITH.find((x) => x.key === p.key); if (f?.lens) pick(f.lens); else if (p.key === "orthodox") pick("trad"); },
    });
    fBody.insertAdjacentHTML("beforeend", `<p class="adv-note">Hover a faith to light up the 40 places where its share is highest; click to colour the map by it.</p>`);
    let fKey = "orthodox";
    const sRow = mk("div", "adv-row");
    fBody.appendChild(sRow);
    sRow.insertAdjacentHTML("beforeend", `<span class="adv-note" style="margin:0">Counties by share of residents</span>`);
    segmented(sRow, { label: "Faith", value: fKey, options: FAITH.map((f) => ({ value: f.key, label: f.label })), onChange: (v) => { fKey = v; drawFaith(); } });
    const sHost = mk("div");
    fBody.appendChild(sHost);
    function drawFaith() {
      sHost.innerHTML = "";
      const f = FAITH.find((x) => x.key === fKey);
      const list = stLevel.rows.filter((r) => fin(r.v[fKey])).sort((a, b) => b.v[fKey] - a.v[fKey]).slice(0, 10);
      faithStates = barList(sHost, {
        rank: true, compact: true, ariaLabel: `Counties by ${f.label} share`,
        rows: list.map((r) => ({ key: r.key, label: r.name, value: r.v[fKey], text: pct(r.v[fKey]), color: f.color })),
        onHover: (x) => link.hover(x ? rowsHighlight(stLevel, [stLevel.byKey.get(x.key)], { dim: true }) : null),
        onClick: (x) => stLevel.focus(stLevel.byKey.get(x.key)),
      });
    }
    drawFaith();
    fBody.insertAdjacentHTML("beforeend", `<p class="adv-note">County shares are population-weighted means of their municipalities, which equals the county's own share of residents.</p>`);
  }

  // --- tourism --------------------------------------------------------------------------------------------------
  let tourTable = null;
  {
    const tl = lens("tourism");
    const tBody = section(el, { title: "Tourism", kicker: "DZS tourist arrivals and nights", note: `${esc(tl?.description || "Tourist overnight stays in a year.")} Hover a county or a place to outline it.` });
    const list = stLevel.rows.filter((r) => fin(r.v.tourist_nights)).sort((a, b) => b.v.tourist_nights - a.v.tourist_nights);
    if (list.length) {
      tBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Tourist nights by county</h4>`);
      barList(tBody, {
        rank: true, compact: true, ariaLabel: "Counties by tourist nights",
        rows: list.slice(0, 10).map((r) => ({ key: r.key, label: r.name, value: r.v.tourist_nights, text: count3(r.v.tourist_nights), sub: fin(r.v.nights_pr) ? `${fmtValue("float", r.v.nights_pr)} per resident` : "", color: "#2f8cbf" })),
        onHover: (x) => link.hover(x ? rowsHighlight(stLevel, [stLevel.byKey.get(x.key)], { dim: true }) : null),
        onClick: (x) => { pick("tourism"); stLevel.focus(stLevel.byKey.get(x.key)); },
      });
    }
    if (counties?.field("nights_per_resident")) {
      tBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Tourist nights per resident</h4>`);
      tourTable = createTable(tBody, {
        caption: "Towns and municipalities by tourist nights per resident", rank: true, maxHeight: 240, search: "Search municipalities",
        rows: counties.rows.filter((r) => fin(r.v.nights_per_resident)),
        columns: [
          { key: "name", label: "Municipality", align: "l", width: "minmax(0,1.6fr)", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
          { key: "nights_per_resident", label: "Per resident", value: (r) => r.v.nights_per_resident, text: (r) => fmtValue("float", r.v.nights_per_resident), bar: { max: Math.max(...counties.rows.map((r) => r.v.nights_per_resident || 0), 1), color: "rgba(47,140,191,.35)" } },
          { key: "tourist_nights", label: "Nights", value: (r) => r.v.tourist_nights, text: (r) => count3(r.v.tourist_nights) },
          { key: "vacation_homes", label: "Holiday homes", short: "Holiday homes", value: (r) => r.v.vacation_homes, text: (r) => pct(r.v.vacation_homes, 0), title: "Share of dwellings used only for holidays (Census 2021)", hideBelow: 400 },
        ],
        sort: { key: "nights_per_resident", dir: "desc" },
        onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
        onClick: (r) => { pick("tourism"); counties.focus(r); },
      });
      if (tl?.note) tBody.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(tl.note)}</p>`);
    }
  }

  // --- hazards (lenses) -----------------------------------------------------------------------------------------
  let hazBars = null, hazTable = null;
  const hazIds = Object.keys(HAZ).filter((id) => lens(id)?.values);
  if (hazIds.length) {
    const hBody = section(el, { title: "Hazards", kicker: "Earthquakes and wildfires", note: "Croatia publishes no register of declared disasters by place, so this view uses two measured hazards: earthquake epicentres (USGS) and land burnt by wildfires (EFFIS). Pick one to colour the map." });
    let hz = hazIds[0];
    segmented(hBody, { label: "Hazard", value: hz, options: hazIds.map((id) => ({ value: id, label: HAZ[id].label })), onChange: (v) => { hz = v; drawHaz(); pick(v); } });
    const hHost = mk("div");
    hBody.appendChild(hHost);
    // Mean of the lens over each county's and each municipality's hexes.
    const n = app.w.grid.size, owner = app.w.raw.owner;
    const means = {};
    for (const id of hazIds) {
      const vals = lens(id).values;
      const s = new Map(), c = new Map(), ms = new Map(), mc = new Map();
      for (let i = 0; i < n; i++) {
        const o = owner[i];
        if (!(o >= 0)) continue;
        const v = vals[i];
        if (!fin(v)) continue;
        s.set(o, (s.get(o) || 0) + v); c.set(o, (c.get(o) || 0) + 1);
        const m = counties?.rowAtCell(i);
        if (m) { ms.set(m.key, (ms.get(m.key) || 0) + v); mc.set(m.key, (mc.get(m.key) || 0) + 1); }
      }
      means[id] = {
        state: (r) => (c.get(r.ref) ? s.get(r.ref) / c.get(r.ref) : null),
        muni: (r) => (mc.get(r.key) ? ms.get(r.key) / mc.get(r.key) : null),
      };
    }
    function drawHaz() {
      hHost.innerHTML = "";
      const H = HAZ[hz], L = lens(hz), M = means[hz];
      hHost.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(L.description || "")}</p>${L.note ? `<p class="adv-callout adv-caveat">${esc(L.note)}</p>` : ""}<h4 class="adv-h4">Counties (${esc(H.unit)})</h4>`);
      const list = stLevel.rows.map((r) => ({ r, v: M.state(r) })).filter((x) => fin(x.v)).sort((a, b) => b.v - a.v).slice(0, 10);
      hazBars = barList(hHost, {
        rank: true, compact: true, ariaLabel: `Counties by ${H.label.toLowerCase()}`,
        rows: list.map((x) => ({ key: x.r.key, label: x.r.name, value: x.v, text: H.fmt(x.v), color: H.color })),
        onHover: (x) => link.hover(x ? rowsHighlight(stLevel, [stLevel.byKey.get(x.key)], { dim: true }) : null),
        onClick: (x) => stLevel.focus(stLevel.byKey.get(x.key)),
      });
      if (counties) {
        hHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Towns and municipalities</h4>`);
        const rows = counties.rows.map((r) => ({ ...r, hv: M.muni(r) })).filter((r) => fin(r.hv) && r.hv > 0);
        hazTable = createTable(hHost, {
          caption: `Towns and municipalities by ${H.label.toLowerCase()}`, rank: true, maxHeight: 240, search: "Search municipalities", rows,
          columns: [
            { key: "name", label: "Municipality", align: "l", width: "minmax(0,1.6fr)", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
            { key: "hv", label: H.label, value: (r) => r.hv, text: (r) => H.fmt(r.hv), bar: { max: Math.max(...rows.map((r) => r.hv), 1e-9), color: "rgba(207,106,74,.3)" } },
            { key: "population", label: "People", value: (r) => r.v.population, text: (r) => count3(r.v.population) },
          ],
          sort: { key: "hv", dir: "desc" },
          onHover: (r) => link.hover(r ? rowsHighlight(counties, [counties.byKey.get(r.key)]) : null),
          onClick: (r) => counties.focus(counties.byKey.get(r.key)),
        });
      }
    }
    drawHaz();
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, [...(won?.sources || []), "unesco_whc", "turizam_u_brojkama_2023", "seminar_atrakcije_2025", "dzs_students_2023_2024", "mdc_attendance_2025", "dzs_census2021", "dzs_tourism", "sites_hazards", "usgs_fdsn", "effis_burnt_areas"], [
    "Faith is the religion residents declared in the Census 2021, a voluntary answer; it says nothing about practice.",
    "Park visitors are counted by each park in its own way; nature-park counts are often rounded, so parks are ranked only within their own rule. Landmarks are an editorial choice.",
    "Tourist nights count overnight stays as DZS reports them; DZS hides very small counts, which stay blank.",
    "Earthquakes count epicentres within 25 km of a hex, not the shaking felt there; the USGS catalogue is incomplete for small early quakes.",
    "Wildfire figures are land burnt in fires mapped by satellite (EFFIS), mostly fires over about 30 ha; land that burnt twice counts twice.",
  ]));

  const api = {
    onMapHover(h) {
      const owner = h.cell >= 0 ? app.w.raw.owner[h.cell] : -1;
      const sr = owner >= 0 ? stLevel.rows[owner] : null;
      faithStates?.setHot(sr ? sr.key : null);
      hazBars?.setHot(sr ? sr.key : null);
      const c = h.cell >= 0 && counties ? counties.rowAtCell(h.cell) : null;
      tourTable?.setHot(c ? c.key : null, false);
      hazTable?.setHot(c ? c.key : null, false);
      if (h.item?.kind === "wonder") for (const w of wonderBars) w.setHot(h.item.data?.id ?? null);
    },
    onMapClick(ev) {
      if (ev.item?.kind !== "wonder") return false;
      flyTo(wonders.find((w) => w.id === ev.item.data?.id));
      return true;
    },
  };
  return api;
}

function valueOf(w) {
  const m = w.metrics || {};
  if (w.kind === "university") return m.enrollment ?? null;
  return m.visits ?? null;
}

function metricText(w) {
  const m = w.metrics || {};
  if (w.kind === "university") return fin(m.enrollment) ? `${count3(m.enrollment)} students` : "–";
  if (fin(m.visits)) return `${count3(m.visits)} visitors${m.year ? ` (${m.year})` : ""}`;
  if (w.rule === "unesco" && fin(m.designated)) return `UNESCO since ${m.designated}`;
  if (fin(m.designated)) return `listed ${m.designated}`;
  return w.kind === "landmark" ? "landmark" : "no published count";
}
