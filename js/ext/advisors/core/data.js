// The advisors' data model: three "levels" of rows with typed fields, plus the links between rows and the hex map
// (row → highlight, cell → row). Built once from app.data (counties.json optional).
//
// The level ids keep the engine's names; for Croatia they hold:
//   states   = the 21 counties (županije, states.json)
//   metros   = the 128 towns (gradovi, cities.json)
//   counties = the 556 towns and municipalities (LAU, counties.json)
//
//   level = {id, label, noun, rows: [row], fields: [field], field(key), value(row, key),
//            highlight(rows, opts) → app.state.highlight, rowAtCell(cell) → row | null, focus(row), byKey: Map}
//   row   = {key, name, sub, level, ref, v: {fieldKey: value}}
//   field = {key, label, format, unit, higher_is, source, description, lens?, group, derived?}
import { fin, ratio } from "./util.js";
import { frameBox } from "./frame.js";

// counties.json column → lenses.json lens id (the lens that shows the same measure on the map).
const COUNTY_LENS = {
  density: "density", growth: "growth", income: "income", dev_index: "development", unemployment: "unemployment",
  median_age: "age", age_65p: "elderly", tertiary: "degrees", born_abroad: "foreign_born", catholic: "faith",
  no_religion: "secular", nights_per_resident: "tourism", vacation_homes: "holiday_homes", empty_homes: "empty_homes",
  births_per_1000: "births", net_migration_per_1000: "migration", household_size: "household", commute_out: "commuters",
  forest: "forest", crop: "farmland", developed: "developed",
};
// Municipal measures rolled up to counties and towns as population-weighted means.
const ROLLUP = [
  "density", "median_age", "age_65p", "tertiary", "born_abroad", "catholic", "orthodox", "no_religion",
  "births_per_1000", "net_migration_per_1000", "household_size", "commute_out", "vacation_homes", "empty_homes",
];
// Rolled-up means that only approximate the county's true value (a median, or a share of another base than residents).
const APPROX = new Set(["median_age", "tertiary", "household_size", "commute_out", "vacation_homes", "empty_homes", "births_per_1000", "net_migration_per_1000"]);
const LAND_KEYS = ["forest", "crop", "pasture", "grass", "shrub", "wetland", "developed"];
export const LAND_LABEL = {
  forest: "Forest", crop: "Cropland", pasture: "Meadow", grass: "Grassland", shrub: "Scrub", wetland: "Wetland", developed: "Built-up",
};
export const LAND_COLOR = {
  forest: "#3f7a3a", crop: "#d2c457", pasture: "#93b852", grass: "#b9b06a", shrub: "#c9a874", wetland: "#4f9a86", developed: "#9a8f9e",
};
export { LAND_KEYS };
const KIND_NAME = { grad: "Town", opcina: "Municipality" };

export function buildData(app) {
  const { cities = [], states = [], nation = {}, counties, resources, sources = [] } = app.data;
  const w = app.w;
  const grid = w.grid;
  const owner = w.raw.owner;
  const countyOf = w.raw.county || [];
  const n = grid.size;

  // --- cell indexes ---------------------------------------------------------------------------------------------
  const stateCells = new Map();
  const countyCells = new Map();
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (!(o >= 0)) continue;
    if (!stateCells.has(o)) stateCells.set(o, []);
    stateCells.get(o).push(i);
    const c = countyOf[i];
    if (c >= 0) {
      if (!countyCells.has(c)) countyCells.set(c, []);
      countyCells.get(c).push(i);
    }
  }
  // cell → town: footprints, smaller towns first so a bigger town's majority wins; then every town's own cell.
  const cellMetro = new Map();
  for (let k = cities.length - 1; k >= 0; k--) for (const cell of cities[k].footprint || []) cellMetro.set(cell, cities[k]);
  for (const c of cities) if (c.cell != null) cellMetro.set(c.cell, c);

  const srcList = Array.isArray(sources) ? sources : sources?.sources || [];
  const srcTitle = new Map(srcList.map((s) => [s.id, s]));
  const nat = nation.nation || {};
  const vintage = nation.vintage || "DZS Census 2021";
  const countyVintage = counties?.vintage || "DZS Census 2021";
  const gdpVintage = nation.gdp_vintage || "Eurostat regional accounts";
  const yrs = (nat.growth_years || [2011, 2021]).join("–");

  // --- fields ---------------------------------------------------------------------------------------------------
  const F = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || "Economy", derived: !!o.derived });
  // town = true for the towns level: town GDP is an estimate (≈), county GDP is Eurostat's own figure.
  const econFields = (town) => [
    F("population", "Population", "int", { unit: "people", source: "dzs_census2021", group: "People", description: "Residents, Census 2021.", lens: "density" }),
    F("growth", `Growth ${yrs}`, "signed", { unit: "population change", source: "dzs_census2011", group: "People", description: `Population change between the censuses, ${yrs} (2011 figures on today's borders).`, lens: "growth" }),
    town
      ? F("gdp", "GDP ≈", "money", { unit: "€ per year", source: "eurostat_regional", description: `An estimate: the county's GDP (${gdpVintage}) split by the town's share of the county's taxable income. Croatia publishes no GDP below county level.` })
      : F("gdp", "GDP", "money", { unit: "€ per year", source: "eurostat_regional", description: `${gdpVintage}: GDP in current euros, counted where the work is done.` }),
    town
      ? F("gdp_pc", "GDP per person ≈", "eur", { unit: "€ per resident", higher_is: "good", source: "eurostat_regional", description: "Estimated GDP ÷ residents (Census 2021)." })
      : F("gdp_pc", "GDP per person", "eur", { unit: "€ per resident", higher_is: "good", source: "eurostat_regional", description: `GDP per inhabitant (${gdpVintage}).` }),
    F("median_income", "Income per resident", "eur", { unit: "€ per year", higher_is: "good", source: "mrrfeu_index2024", group: "Prosperity", description: "Average taxable income per resident, mean of 2020–2022 (development index 2024), converted at 7.5345 HRK/EUR.", lens: "income" }),
    F("dev_index", "Development index", "float", { unit: "index (100 = Croatian average)", higher_is: "good", source: "mrrfeu_index2024", group: "Prosperity", description: "The 2024 development index (indeks razvijenosti) of the Ministry of Regional Development and EU Funds.", lens: "development" }),
    F("dev_group", "Development group", "int", { unit: town ? "group 1–8" : "group 1–4", higher_is: "good", source: "mrrfeu_index2024", group: "Prosperity", description: town ? "Group 1 = least developed eighth of towns and municipalities, 8 = most developed." : "Group 1 = least developed quarter of counties, 4 = most developed." }),
    F("unemployment", "Unemployment", "pct", { unit: "unemployed ÷ labour force", higher_is: "bad", source: "dzs_census2021", group: "Prosperity", description: "Census 2021: unemployed ÷ economically active residents.", lens: "unemployment" }),
    F("employed", "Employed", "int", { unit: "employed residents", source: "dzs_census2021", description: "Employed residents, counted where they live (Census 2021)." }),
    F("tourist_nights", "Tourist nights", "int", { unit: "nights a year", source: "dzs_tourism", group: "Tourism", description: "Tourist overnight stays in a year (DZS)." }),
    F("nights_pr", "Tourist nights per resident", "float", { unit: "nights / resident", source: "dzs_tourism", group: "Tourism", description: "Tourist nights ÷ residents (Census 2021).", lens: "tourism", derived: true }),
    ...(nation.yields || []).filter((y) => y.unit !== "eur").map((y) => F(`y_${y.key}`, `${y.label} workers`, "int", { unit: "workers", source: "dzs_census2021", group: "Yields", description: y.description })),
  ];
  const rollupFields = (approxOk) => counties ? ROLLUP.map((k) => {
    const f = counties.fields.find((x) => x.key === k);
    if (!f) return null;
    const approx = approxOk && APPROX.has(k);
    return F(k, f.label + (approx ? " ≈" : ""), f.format, {
      unit: f.unit, higher_is: f.higher_is, source: f.source || "dzs_census2021", group: groupOf(k), lens: COUNTY_LENS[k],
      description: k === "density" ? "Residents ÷ land area, summed over the member municipalities."
        : approxOk ? `${f.description} Rolled up from the municipalities as a population-weighted mean${approx ? " (an approximation: not the county's own figure)" : ""}.`
          : f.description,
      derived: true,
    });
  }).filter(Boolean) : [];

  // --- roll-ups from municipalities -------------------------------------------------------------------------------
  const roll = { states: new Map(), metros: new Map() };
  const cRows = [];
  if (counties) {
    const col = Object.fromEntries(counties.columns.map((k, j) => [k, j]));
    counties.rows.forEach((r, i) => cRows.push({ r, i }));
    const add = (map, key, r) => {
      if (key == null) return;
      let a = map.get(key);
      if (!a) map.set(key, (a = { pop: 0, land: 0, s: {}, wt: {} }));
      const pop = r[col.population];
      if (fin(pop)) a.pop += pop;
      if (fin(r[col.land_km2])) a.land += r[col.land_km2];
      for (const k of ROLLUP) {
        if (k === "density" || col[k] == null) continue;
        const v = r[col[k]];
        if (fin(v) && fin(pop) && pop > 0) {
          a.s[k] = (a.s[k] || 0) + v * pop;
          a.wt[k] = (a.wt[k] || 0) + pop;
        }
      }
    };
    for (const { r } of cRows) {
      add(roll.states, r[col.state], r);
      add(roll.metros, r[col.cbsa], r);
    }
  }
  const rolled = (map, key) => {
    const a = map.get(key);
    const out = {};
    if (!a) return out;
    out.density = a.land > 0 ? a.pop / a.land : null;
    out.land_km2 = a.land || null;
    for (const k of ROLLUP) if (k !== "density") out[k] = a.wt[k] ? a.s[k] / a.wt[k] : null;
    return out;
  };

  const econValues = (o) => ({
    population: o.population ?? null,
    growth: o.growth ?? null,
    gdp: o.gdp ?? o.yields?.gold ?? null,
    gdp_pc: o.gdp_per_capita ?? ratio(o.gdp ?? o.yields?.gold, o.population),
    median_income: o.median_income ?? null,
    dev_index: o.dev_index ?? null,
    dev_group: o.dev_group ?? null,
    unemployment: o.unemployment ?? null,
    employed: o.employed ?? null,
    tourist_nights: o.tourist_nights ?? null,
    nights_pr: ratio(o.tourist_nights, o.population),
    ...Object.fromEntries((nation.yields || []).filter((y) => y.unit !== "eur").map((y) => [`y_${y.key}`, o.yields?.[y.key] ?? null])),
  });

  // --- resources by place ---------------------------------------------------------------------------------------
  const items = resources?.items || [];
  const typeById = new Map((resources?.types || []).map((t) => [t.id, t]));
  const mwByMetro = new Map();
  items.forEach((it) => {
    if (typeById.get(it.type)?.unit !== "MW" || !fin(it.value) || !it.cbsa) return;
    mwByMetro.set(it.cbsa, (mwByMetro.get(it.cbsa) || 0) + it.value);
  });

  // --- counties (states.json) -----------------------------------------------------------------------------------
  const stateRows = (Array.isArray(states) ? states : []).map((s, idx) => ({
    key: s.abbr, name: s.name, sub: s.abbr, level: "states", ref: idx,
    v: {
      name: s.name, name_hr: s.name_hr ?? null, abbr: s.abbr, ...econValues(s), ...rolled(roll.states, s.abbr),
      municipalities: s.municipalities ?? null, towns: s.towns ?? null,
      ...Object.fromEntries(LAND_KEYS.map((k) => [`land_${k}`, s.land?.[k] ?? null])),
      energy_mw: s.energy ? s.energy.total : null,
    },
  }));
  const landFields = LAND_KEYS.map((k) => F(`land_${k}`, LAND_LABEL[k], "pct", { unit: "share of land", source: k === "pasture" || k === "grass" ? "osm_landuse" : "worldcover", group: "Land", description: `Share of the land in ${LAND_LABEL[k].toLowerCase()} (ESA WorldCover 2021 and OpenStreetMap land use, mean over the county's hexes).`, lens: k === "forest" ? "forest" : k === "crop" ? "farmland" : k === "developed" ? "developed" : null }));
  const energyField = F("energy_mw", "Mapped power", "mw", { unit: "MW of mapped plants", source: "sites_energy", group: "Energy", description: "Capacity of the power plants mapped as resources (5 MW or more): not the total generating capacity." });
  const states_ = makeLevel({
    id: "states", label: "Counties", noun: "county",
    rows: stateRows,
    fields: [
      F("name", "County", "text", { group: "Name" }), F("name_hr", "Croatian name", "text", { group: "Name", description: "The county's official Croatian name." }),
      ...econFields(false), ...rollupFields(true),
      F("municipalities", "Municipalities", "int", { unit: "općine", source: "gisco", group: "Name", description: "Municipalities (općine) in the county, not counting its towns." }),
      F("towns", "Towns", "int", { unit: "gradovi", source: "gisco", group: "Name", description: "Towns (gradovi) in the county." }),
      F("land_km2", "Land area", "km2", { unit: "km²", source: "gisco", group: "Land", derived: true }), ...landFields, energyField,
    ],
    highlight: (rows) => ({ states: new Set(rows.map((r) => r.ref)) }),
    rowAtCell: (cell) => (owner[cell] >= 0 ? stateRows[owner[cell]] || null : null),
    focus: (row) => app.selectState(row.ref, { fly: true }),
    cellsOf: (row) => stateCells.get(row.ref) || [],
  });

  // --- towns (cities.json) --------------------------------------------------------------------------------------
  const stateName = new Map(stateRows.map((r) => [r.key, r.name]));
  const metroRows = cities.map((c) => ({
    key: c.id, name: c.name, sub: (c.states || []).join("–"), level: "metros", ref: c,
    v: {
      name: c.name, states: (c.states || []).map((a) => stateName.get(a) || a).join("–"),
      kind: c.capital ? "Capital" : c.metro === false ? "Town" : "Large town",
      ...econValues(c), ...rolled(roll.metros, c.id), energy_mw: mwByMetro.get(c.id) ?? 0,
    },
  }));
  const metroByCity = new Map(metroRows.map((r) => [r.ref, r]));
  const metros = makeLevel({
    id: "metros", label: "Towns", noun: "town",
    rows: metroRows,
    fields: [
      F("name", "Town", "text", { group: "Name" }), F("states", "County", "text", { group: "Name" }),
      F("kind", "Type", "text", { group: "Name", description: "Large town: 20,000 or more residents (Census 2021). Capital: Zagreb." }),
      ...econFields(true), ...rollupFields(false), F("land_km2", "Land area", "km2", { unit: "km²", source: "gisco", group: "Land", derived: true }), energyField,
    ],
    highlight: (rows, o = {}) => {
      const cells = new Set();
      for (const r of rows) for (const c of r.ref.footprint || [r.ref.cell]) cells.add(c);
      return { cells, cities: rows.length <= (o.ringMax ?? 30) ? new Set(rows.map((r) => r.key)) : undefined };
    },
    rowAtCell: (cell) => { const c = cellMetro.get(cell); return c ? metroByCity.get(c) : null; },
    focus: (row) => app.selectCity(row.ref, { fly: true }),
    cellsOf: (row) => row.ref.footprint || [row.ref.cell],
  });

  // --- towns and municipalities (counties.json) -------------------------------------------------------------------
  let counties_ = null;
  if (counties) {
    const cols = counties.columns;
    const cityName = new Map(cities.map((c) => [c.id, c.name]));
    const countyRows = cRows.map(({ r, i }) => {
      const v = {};
      cols.forEach((k, j) => (v[k] = r[j]));
      v.metro = v.cbsa ? cityName.get(v.cbsa) || null : null;
      if (v.kind != null) v.kind = KIND_NAME[v.kind] || v.kind;
      return { key: v.geoid, name: shortCounty(v.name), full: v.name, sub: v.state, level: "counties", ref: i, v };
    });
    // counties.json rows follow world.json municipalities; map by geoid anyway in case they ever diverge.
    const worldIdx = new Map((w.raw.counties || []).map((c, k) => [c.geoid, k]));
    for (const row of countyRows) row.ref = worldIdx.get(row.key) ?? row.ref;
    const rowByWorld = new Map(countyRows.map((r) => [r.ref, r]));
    // Municipalities smaller than a hex own no cell: counties.json `cell` (a representative hex) stands in.
    const cellsOfRow = (r) => countyCells.get(r.ref) || (Number.isInteger(r.v.cell) ? [r.v.cell] : []);
    const fields = counties.fields.filter((f) => f.key !== "cbsa" && f.key !== "geoid" && f.key !== "cell").map((f) => ({
      ...F(f.key, f.key === "name" ? "Municipality" : f.label, f.format, { unit: f.unit, higher_is: f.higher_is, source: f.source, description: f.key === "kind" ? "Town (grad) or municipality (općina)." : f.description, lens: COUNTY_LENS[f.key], group: groupOf(f.key) }),
    }));
    counties_ = makeLevel({
      id: "counties", label: "Municipalities", noun: "municipality",
      rows: countyRows, fields,
      highlight: (rows) => {
        const cells = new Set();
        for (const r of rows) for (const c of cellsOfRow(r)) cells.add(c);
        return { cells };
      },
      rowAtCell: (cell) => (countyOf[cell] >= 0 ? rowByWorld.get(countyOf[cell]) || null : null),
      focus: (row) => {
        let cells = cellsOfRow(row);
        // A municipality smaller than a hex owns no cell: frame its town instead, or open its county.
        if (!cells.length && row.v.cbsa) cells = cities.find((c) => c.id === row.v.cbsa)?.footprint || [];
        if (!cells.length) {
          const s = stateRows.find((x) => x.key === row.v.state);
          return s ? app.selectState(s.ref, { fly: true }) : null;
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const c of cells) {
          const x = grid.cx(c), y = grid.cy(c);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        const R = grid.R * 6;
        frameBox(app, { x0: x0 - R, y0: y0 - R, x1: x1 + R, y1: y1 + R }, { pad: 24, maxScale: 2.4 });
      },
      cellsOf: (row) => cellsOfRow(row),
    });
  }

  const countiesOffMap = counties_ ? counties_.rows.filter((r) => !counties_.cellsOf(r).length).length : 0; // no hex, not even a stand-in
  return {
    app, nation, nat, vintage, countyVintage, gdpVintage, countiesOffMap,
    levels: { states: states_, metros, counties: counties_ },
    stateCells, countyCells, cellMetro, metroByCity,
    items, typeById,
    source: (id) => srcTitle.get(id) || null,
  };
}

/** Table and chart labels for a municipality name (Croatian names need no shortening). */
export function shortCounty(name) {
  return String(name || "");
}

function groupOf(k) {
  if (["population", "density", "median_age", "age_65p", "born_abroad", "growth", "births_per_1000", "net_migration_per_1000", "household_size"].includes(k)) return "People";
  if (["income", "dev_index", "dev_group", "unemployment", "empty_homes", "vacation_homes"].includes(k)) return "Prosperity";
  if (["tertiary"].includes(k)) return "Knowledge";
  if (["commute_out"].includes(k)) return "Daily life";
  if (["nights_per_resident", "tourist_nights"].includes(k)) return "Tourism";
  if (["forest", "crop", "pasture", "developed", "land_km2"].includes(k)) return "Land";
  if (["name", "state", "kind", "metro"].includes(k)) return "Name";
  if (["catholic", "orthodox", "no_religion"].includes(k)) return "Faith";
  return "Other";
}

function makeLevel(def) {
  const fieldByKey = new Map(def.fields.map((f) => [f.key, f]));
  const byKey = new Map(def.rows.map((r) => [r.key, r]));
  return {
    ...def,
    byKey,
    field: (k) => fieldByKey.get(k) || null,
    value: (row, k) => row.v[k] ?? null,
    numericFields: () => def.fields.filter((f) => f.format !== "text"),
    /** Add fields after the fact (optional files that load on demand); a key already present is skipped. */
    addFields(list) {
      for (const f of list) {
        if (fieldByKey.has(f.key)) continue;
        def.fields.push(f);
        fieldByKey.set(f.key, f);
      }
    },
  };
}

// --- fields from files that load on demand ------------------------------------------------------------------------
// extendData(data, names) loads the named files (military, districts, citizens) through app.loadData and adds their
// columns to the levels once per data model. Missing files (null) add nothing. Returns the loaded files by name.
const F4 = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || "Other", derived: !!o.derived });

export async function extendData(data, names) {
  const app = data.app;
  const files = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await app.loadData(n).catch(() => null)])));
  data.extended ??= new Set();
  for (const n of names) {
    if (data.extended.has(n) || !files[n]) continue;
    data.extended.add(n);
    try {
      if (n === "military") extendMilitary(data, files[n]);
      if (n === "districts") extendDistricts(data, files[n]);
      if (n === "citizens") extendCitizens(data, files[n]);
    } catch (err) {
      console.error(`advisors: could not add the ${n} columns`, err);
    }
  }
  return files;
}

// Military: installation counts by county and town (no personnel or spending is published below the national level).
function extendMilitary(data, mil) {
  const { states, metros } = data.levels;
  const v = mil.vintage || {};
  const instBy = (k) => {
    const m = new Map();
    for (const it of mil.installations || []) if (it[k]) m.set(it[k], (m.get(it[k]) || 0) + 1);
    return m;
  };
  const byState = instBy("state"), byMetro = instBy("cbsa");
  const desc = `Croatian Armed Forces installations mapped in OpenStreetMap and MORH lists (${v.installations || "OSM + MORH"}). Sizes are not comparable: a site can be a barracks or a training range.`;
  states.addFields([F4("installations", "Military installations", "int", { unit: "sites", source: "sites_military", group: "Military", description: `${desc} By the county that holds the site.` })]);
  for (const r of states.rows) r.v.installations = byState.get(r.key) || 0;
  metros.addFields([F4("installations", "Military installations", "int", { unit: "sites", source: "sites_military", group: "Military", description: `${desc} Sites inside the town's borders.` })]);
  for (const r of metros.rows) r.v.installations = byMetro.get(r.key) || 0;
}

function extendDistricts(data, d) {
  const { metros, counties } = data.levels;
  const cat = new Map((d.catalog || []).map((c) => [c.id, c]));
  const vint = d.vintage || "DZS Census 2021";
  const lb = (x) => (x?.lower_bound ? " (at least)" : "");
  metros.addFields([
    F4("city_type", "Town type", "text", { source: "dzs_census2021", group: "Districts", description: `The town's badge: named after its strongest district, by its speciality when one is at least 3× the national share of workers (${vint}). Blank: no district passes (a mixed economy).` }),
    F4("districts", "Districts", "text", { source: "dzs_census2021", group: "Districts", description: `Industry districts the town qualifies for, strongest first. ${d.rule?.text || ""}` }),
    F4("n_districts", "Number of districts", "int", { source: "dzs_census2021", group: "Districts", description: "How many districts pass the rule (up to 5)." }),
    F4("census_jobs", "Workers (census)", "int", { unit: "employed residents", source: "dzs_census2021", group: "Districts", description: `Employed residents by industry section, summed (${vint}). Counted where people live, not where they work.` }),
    F4("top_industry", "Most specialised industry", "text", { source: "dzs_census2021", group: "Districts", description: "The industry section (NACE) with the highest location quotient." }),
    F4("top_lq", "Its location quotient", "lq", { unit: "× the national share of workers", source: "dzs_census2021", group: "Districts", description: "Location quotient of the most specialised industry: its share of the town's workers ÷ its share of all Croatian workers." }),
  ]);
  for (const r of metros.rows) {
    const c = d.cities?.[r.key];
    const top = c?.top?.[0];
    Object.assign(r.v, {
      city_type: c?.badge?.label ?? null,
      districts: c ? (c.districts || []).map((x) => cat.get(x.id)?.name || x.id).join(", ") || null : null,
      n_districts: c ? (c.districts || []).length : null,
      census_jobs: c?.emp ?? null,
      top_industry: top ? `${d.industries?.[top.naics]?.title || top.naics}${lb(top)}` : null,
      top_lq: top?.lq ?? null,
    });
  }
  if (counties && d.counties) {
    counties.addFields([
      F4("districts", "Districts", "text", { source: "dzs_census2021", group: "Districts", description: `Industry districts the town or municipality qualifies for, strongest first (${vint}). ${d.rule?.county_note || ""}` }),
      F4("census_jobs", "Workers (census)", "int", { unit: "employed residents", source: "dzs_census2021", group: "Districts", description: `Employed residents (${vint}), counted where they live.` }),
    ]);
    for (const r of counties.rows) {
      const c = d.counties[r.key];
      r.v.districts = c ? (c.districts || []).map((x) => cat.get(x[0])?.name || x[0]).join(", ") || null : null;
      r.v.census_jobs = c?.emp ?? null;
    }
  }
}

// Citizens: the shares of each census row (the City View draws the whole mix as person icons). The categories and
// their labels come from citizens.json.
function extendCitizens(data, cz) {
  const { metros } = data.levels;
  const vint = cz.vintage || "DZS Census 2021";
  const rowDesc = cz.rows || {};
  const grpName = { workforce: "Citizens: work", age: "Citizens: age", commute: "Citizens: commute", education: "Citizens: education", nativity: "Citizens: origin" };
  const list = Object.entries(cz.groups || {}).flatMap(([row, gs]) => gs.map((g) => ({ row, key: g.key, label: g.label, lines: g.lines })));
  const label = new Map(list.map((x) => [`${x.row}.${x.key}`, x.label]));
  const colKey = (x) => `cz_${x.row}_${x.key}`;
  // A citizen category named like an existing column (e.g. "Higher education") gets its row's name added.
  const taken = new Set(metros.fields.map((f) => f.label.replace(/ ≈$/, "")));
  const rowShort = { workforce: "work", age: "age", commute: "commute", education: "education mix", nativity: "origin" };
  metros.addFields([
    ...list.map((x) => F4(colKey(x), taken.has(x.label) ? `${x.label} (${rowShort[x.row] || x.row})` : x.label, "pct", {
      unit: `share of ${(rowDesc[x.row] || x.row).toLowerCase()}`, source: "dzs_census2021", group: grpName[x.row] || "Citizens",
      description: `${x.label}${x.lines ? ` (${x.lines})` : ""}: share of ${(rowDesc[x.row] || x.row).toLowerCase()} (${vint}).`,
    })),
    F4("cz_specialist", "Most unusual citizen", "text", { source: "dzs_census2021", group: "Citizens", description: `The category most over-represented against the Croatian share. ${cz.rule?.text || ""}` }),
  ]);
  for (const r of metros.rows) {
    const c = cz.cities?.[r.key];
    for (const x of list) r.v[colKey(x)] = c?.[x.row]?.shares?.[x.key] ?? null;
    const sp = (c?.specialists || []).find((s) => s.ratio >= 1);
    r.v.cz_specialist = sp ? `${label.get(`${sp.row}.${sp.key}`) || sp.key} ×${sp.ratio.toFixed(1)}${c.reliable === false ? " (small town: rough)" : ""}` : null;
  }
}

/** The highlight for a set of rows of one level, with defaults (gold outline, other land dimmed when asked). */
export function rowsHighlight(level, rows, opts = {}) {
  if (!level || !rows || !rows.length) return null;
  const one = rows.length === 1 ? rows[0] : null;
  const label = opts.label ?? (one ? (one.level === "states" ? one.name : `${one.full || one.name}${one.sub ? `, ${one.sub}` : ""}`) : "");
  return { ...level.highlight(rows, opts), dimOthers: !!opts.dim, color: opts.color, label };
}
