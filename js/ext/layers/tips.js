// Hover tooltips for the map-art layers (HTML strings; every data value is escaped). Each says where the number comes
// from and the caveat that matters for it (sites have no published headcount; the ferry line is drawn between its
// two ports; curated landmarks are an editorial pick).
import { esc, compact, int, pct } from "../../format.js";
import { FORT_KINDS, fortKind, WONDER_KINDS } from "../../render/art/sites.js";
import { MODE_STYLE } from "../../render/art/improvements.js";
import { wonderKind } from "./model.js";

const muted = (s) => `<span class="muted">${s}</span>`;
const num = (n, d = 1) => (n == null || !Number.isFinite(n) ? "–" : compact(n));
const sign = (x) => (x > 0 ? "+" : x < 0 ? "−" : "±");

function usd(n) {
  if (n == null || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e12) return `€${(n / 1e12).toFixed(2)} trillion`;
  if (a >= 1e9) return `€${(n / 1e9).toFixed(a >= 1e10 ? 1 : 2)} billion`;
  if (a >= 1e6) return `€${(n / 1e6).toFixed(1)} million`;
  return `€${int(n)}`;
}

// County name for a county abbreviation (items carry `state` = the county's abbr, e.g. "SD").
const countyOf = (m, abbr) => (abbr ? m?.w?.raw?.states?.find((s) => s.abbr === abbr)?.name || abbr : "");

const HUB_NAME = { L: "Major airport (2M+ passengers)", M: "Medium airport (500K+ passengers)", S: "Small airport (100K+ passengers)", N: "Local airport" };
const PORT_TYPE = { coastal: "Seaport", inland: "River port" };

export const tips = {
  port(p, m) {
    const yr = p.year ?? "";
    const lines = [
      `<b>${esc(p.name)}</b> ${muted(`${esc(PORT_TYPE[p.type] || "Port")}, ${esc(countyOf(m, p.state))}`)}`,
      p.tons > 0 ? `#${esc(p.rank)} by cargo · <b>${num(p.tons)}</b> tonnes (${esc(yr)})` : `#${esc(p.rank)} · no cargo reported (${esc(yr)})`,
    ];
    if (p.passengers) lines.push(`${num(p.passengers)} passengers${p.cruise_passengers ? ` · ${num(p.cruise_passengers)} on cruise ships` : ""}`);
    lines.push(muted(p.type === "inland" ? "River port authorities (Ministry of the Sea, Transport and Infrastructure, 2025)."
      : "Eurostat maritime ports: cargo of 10,000 t or more, or 100,000+ passengers."));
    return lines.join("<br>");
  },
  airport(a, m) {
    const lines = [`<b>${esc(a.id)} · ${esc(a.name)}</b> ${muted(esc([a.city, countyOf(m, a.state)].filter(Boolean).join(", ")))}`];
    lines.push(esc(HUB_NAME[a.hub] || a.hub || "Airport"));
    if (a.enplanements != null) {
      let ch = "";
      if (a.enplanements_prev > 0) {
        const r = a.enplanements / a.enplanements_prev - 1;
        ch = ` (${sign(r)}${Math.abs(r * 100).toFixed(1)}% on ${a.year - 1})`;
      }
      lines.push(`<b>${num(a.enplanements)}</b> passengers in ${esc(a.year)}${ch}`);
    }
    lines.push(muted("Passengers carried, arriving + departing (Eurostat; DZS for small airports)."));
    return lines.join("<br>");
  },
  fort(f, m) {
    const comp = m.data.military?.components?.find((c) => c.id === f.component);
    const name = comp?.name || FORT_KINDS[fortKind(f.component)]?.name || "Defence site";
    const tier = { major: "Major installation", base: "Base", site: "Site" }[f.tier] || "";
    const status = { act: "", semi: " · semi-active", care: " · caretaker status" }[f.status] ?? "";
    const lines = [
      `<b>${esc(f.name)}</b> ${muted(esc(countyOf(m, f.state)))}`,
      `${esc(name)}${f.joint ? " · joint base" : ""} · ${esc(tier)}${esc(status)}`,
    ];
    if (f.area_km2 != null) lines.push(`Mapped area ${f.area_km2 < 1 ? f.area_km2.toFixed(2) : int(f.area_km2)} km²`);
    lines.push(muted("OpenStreetMap military areas and Ministry of Defence lists. Sized by area: no headcount per site is published."));
    return lines.join("<br>");
  },
  range(r, m) {
    const comp = m.data.military?.components?.find((c) => c.id === r.component);
    return [
      `<b>${esc(r.name)}</b> ${muted(esc(countyOf(m, r.state)))}`,
      `Training range · ${esc(comp?.name || "")} · ${r.area_km2 < 10 ? r.area_km2.toFixed(1) : int(r.area_km2)} km²`,
      muted("A military training range (OpenStreetMap), drawn on the hexes it covers."),
    ].join("<br>");
  },
  wonder(x, m) {
    const k = WONDER_KINDS[wonderKind(x.kind)]?.name || "Wonder";
    const rule = m.data.wonders?.rules?.find((r) => r.id === x.rule);
    const mt = x.metrics || {};
    const lines = [`<b>${esc(x.name)}</b> ${muted(esc(countyOf(m, x.state)))}`];
    if (x.kind === "university") {
      lines.push(`${esc(k)} · #${esc(x.rank)} by enrolled students`);
      if (mt.rd_usd != null) lines.push(`R&amp;D ${usd(mt.rd_usd)}${mt.year ? ` (${esc(mt.year)})` : ""}`);
      if (mt.enrollment != null) lines.push(`<b>${int(mt.enrollment)}</b> students${mt.enrollment_year ? ` (${esc(mt.enrollment_year)})` : ""}`);
    } else if (x.curated) {
      lines.push(`${esc(k)} · ${x.rule === "unesco" ? "UNESCO World Heritage site" : "hand-picked (curated, not ranked by data)"}`);
      if (mt.visits != null) lines.push(`${num(mt.visits)} visitors${mt.year ? ` (${esc(mt.year)})` : ""}`);
      if (mt.designated) lines.push(`${x.rule === "unesco" ? "Inscribed" : "Designated"} in ${esc(mt.designated)}`);
      if (mt.note && !/^UNESCO World Heritage/.test(mt.note)) lines.push(muted(esc(mt.note)));
    } else {
      const unit = mt.unit_type ? ` among ${esc(/national/i.test(mt.unit_type) ? "national parks" : "nature parks")}` : "";
      lines.push(`${esc(mt.unit_type || k)} · ${mt.visits != null ? `#${esc(x.rank)} by visitors${unit}` : "no visitor count published"}`);
      if (mt.visits != null) lines.push(`<b>${num(mt.visits)}</b> visitors (${esc(mt.year)})${mt.visits_of ? ` ${muted(`(${esc(mt.visits_of)})`)}` : ""}`);
      if (mt.area_km2 != null) lines.push(`${int(mt.area_km2)} km²`);
    }
    if (rule?.text) lines.push(muted(esc(rule.text)));
    return lines.join("<br>");
  },
  route(rt, m) {
    const r = rt.route;
    const t = m.data.trade || {};
    const a = rt.a?.short || rt.a?.name || r.a, b = rt.b?.short || rt.b?.name || r.b;
    const lines = [
      `<b>${esc(r.name || `${a} ⇄ ${b}`)}</b> ${muted(`ferry line #${esc(r.rank)}${r.operator ? ` · ${esc(r.operator)}` : ""}`)}`,
    ];
    if (r.passengers != null) lines.push(`<b>${num(r.passengers)}</b> passengers a year${r.vehicles != null ? `, ${num(r.vehicles)} vehicles` : ""} (${esc(r.year ?? t.year ?? "")})`);
    if (r.dist_km != null) lines.push(`${int(r.dist_km)} km`);
    lines.push(muted(`${esc(t.vintage || "AOLPP")}. Both directions summed.`));
    return lines.join("<br>");
  },
};
