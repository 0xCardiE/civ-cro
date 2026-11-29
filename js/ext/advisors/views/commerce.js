// Commerce advisor ("Master of Trade"): the busiest ferry lines (trade.json: passengers a year, AOLPP), the ports
// (cargo and passengers) and airports (passengers) and the road and rail network (infrastructure.json).
// trade.json keeps the engine's field names: value_musd is MILLION PASSENGERS a year here, not money.
import { esc, fin, el as mk, withAlpha } from "../core/util.js";
import { int, count3, signedPct } from "../core/fmt.js";
import { barList, swatchLegend, sizeLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { section, tiles, segmented, sourcesHtml } from "../core/view.js";
import { frameBox, focusPoint } from "../core/frame.js";

const ROUTE_COLOR = "#4f9ad6";
const PORT_COLOR = "#2fa4b8", AIR_COLOR = "#e6cf86";
const MPAX = 1e6; // trade.json value_musd = million passengers a year
const pax = (v) => (fin(v) ? count3(v) : "–");

export async function mount(ctx) {
  const { app, el, link, data } = ctx;
  const [trade, infra] = await Promise.all([app.loadData("trade"), app.loadData("infrastructure")]);
  if (!trade && !infra) {
    el.innerHTML = `<p class="adv-empty pad">trade.json and infrastructure.json are not built, so the Master of Trade has nothing to report.</p>`;
    return {};
  }
  const grid = app.w.grid;
  const metros = data.levels.metros;
  const states = data.levels.states;
  const countyName = (abbr) => states.byKey.get(abbr)?.name || abbr || "";
  const api = { hotRoute: null };
  let zoneOfCity = null;

  // --- headline -------------------------------------------------------------------------------------------------
  const jad = trade?.national?.jadrolinija_total;
  const ports0 = infra?.ports || [];
  const topPax = [...ports0].filter((p) => fin(p.passengers)).sort((a, b) => b.passengers - a.passengers)[0];
  const topAir = [...(infra?.airports || [])].filter((a) => fin(a.enplanements)).sort((a, b) => b.enplanements - a.enplanements)[0];
  el.insertAdjacentHTML("beforeend", tiles([
    jad ? { label: "Ferry passengers", value: count3(jad.passengers), sub: `Jadrolinija, all lines, ${jad.year}` }
      : { label: "Ferry passengers", value: fin(trade?.national_musd?.domestic) ? count3(trade.national_musd.domestic * MPAX) : "–", sub: esc(trade?.vintage || "") },
    { label: "Busiest port", value: topPax ? count3(topPax.passengers) : "–", sub: topPax ? `${topPax.name.replace(/^Port /, "")}: passengers ${topPax.year}` : "" },
    { label: "Busiest airport", value: topAir ? count3(topAir.enplanements) : "–", sub: topAir ? `${topAir.id}: passengers ${topAir.year}` : "" },
  ]) + (trade ? `<p class="adv-callout">Croatia's islands trade with the mainland by sea. The great routes here are the state ferry lines, sized by passengers a year (AOLPP, ${esc(trade.year || "")}), not by money or cargo.</p>` : ""));

  // --- ferry routes ---------------------------------------------------------------------------------------------
  let routes = [], zoneById = new Map(), routeCells = new Map(), overlayOff = null;
  const st = { zone: null, route: null };
  let routeBars = null, zTable = null;
  const rDetail = mk("div", "adv-detail");
  if (trade) {
    zoneById = new Map((trade.zones || []).map((z) => [z.id, z]));
    const zName = (id) => zoneById.get(id)?.short || zoneById.get(id)?.name || id;
    routes = (trade.routes || []).map((r) => {
      const pts = (r.path || []).filter((c) => c >= 0 && c < grid.size).map((c) => [grid.cx(c), grid.cy(c)]);
      return { ...r, key: `${r.a}-${r.b}`, label: r.name || `${zName(r.a)} ⇄ ${zName(r.b)}`, pts, path2d: smoothPath(pts) };
    });
    routes.forEach((r) => { for (const c of r.path || []) { if (!routeCells.has(c)) routeCells.set(c, []); routeCells.get(c).push(r); } });
    for (const list of routeCells.values()) list.sort((a, b) => b.value_musd - a.value_musd);
    const vMax = Math.max(1e-9, ...routes.map((r) => r.value_musd));

    const rBody = section(el, { title: "The busiest ferry lines", kicker: esc(trade.vintage || ""), note: `${esc(trade.rule || "")} Hover a line to see it on the map; click to fly there.` });
    const fRow = mk("div", "adv-row adv-filterbar");
    rBody.appendChild(fRow);
    fRow.addEventListener("click", (e) => { if (e.target.closest("[data-clear-zone]")) setZone(null); });
    const rHost = mk("div");
    rBody.appendChild(rHost);
    rBody.appendChild(rDetail);
    rBody.insertAdjacentHTML("beforeend", `<p class="adv-note">${esc(trade.path_note || "")} Line width follows passengers.</p>`);

    const routeHighlight = (r) => {
      const cells = new Set();
      const cities = new Set();
      for (const z of [zoneById.get(r.a), zoneById.get(r.b)]) {
        if (z?.anchor?.city) cities.add(z.anchor.city);
        if (z?.anchor?.cell != null) cells.add(z.anchor.cell);
      }
      return { cells, cities, label: r.label };
    };
    const visibleRoutes = () => routes.filter((r) => !st.zone || r.a === st.zone || r.b === st.zone);
    const drawRoutes = () => {
      const vis = visibleRoutes();
      rHost.innerHTML = "";
      routeBars = barList(rHost, {
        rank: !st.zone, ariaLabel: "Busiest ferry lines", max: vMax,
        rows: vis.map((r) => ({
          key: r.key, label: r.label, value: r.value_musd, text: pax(r.passengers ?? r.value_musd * MPAX), color: ROUTE_COLOR,
          sub: [fin(r.vehicles) ? `${count3(r.vehicles)} vehicles` : "", fin(r.dist_km) ? `${int(r.dist_km)} km` : ""].filter(Boolean).join(" · "),
          full: `#${r.rank} ${r.label}${r.operator ? ` (${r.operator})` : ""}`,
        })),
        selected: st.route?.key,
        onHover: (row) => {
          const r = row ? routes.find((x) => x.key === row.key) : null;
          setHotRoute(r);
          link.hover(r ? routeHighlight(r) : null);
        },
        onClick: (row) => selectRoute(routes.find((x) => x.key === row.key)),
      });
      fRow.innerHTML = st.zone ? `<span class="adv-fchip">Port: <b>${esc(zName(st.zone))}</b> · ${vis.length} lines<button type="button" data-clear-zone aria-label="Clear the port filter">✕</button></span>` : "";
      if (!vis.length) rHost.innerHTML = `<p class="adv-empty">None of the ${routes.length} busiest lines calls at this port.</p>`;
      redraw();
    };
    function setZone(id) {
      st.zone = id;
      drawRoutes();
      zTable?.setSelected(id ? new Set([id]) : null);
      const z = id ? zoneById.get(id) : null;
      if (z) link.base({ ...zoneHighlight(z), dimOthers: true }, { frame: true });
      else link.base(null);
      drawZoneDetail();
    }
    function selectRoute(r) {
      st.route = st.route === r ? null : r;
      routeBars?.setSelected(st.route?.key ?? null);
      drawRouteDetail();
      redraw();
      if (st.route) frameRoute(st.route);
    }
    function frameRoute(r) {
      if (!r.pts.length) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of r.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const R = grid.R * 3;
      frameBox(app, { x0: x0 - R, y0: y0 - R, x1: x1 + R, y1: y1 + R }, { pad: 40, maxScale: 2.6 });
    }
    function drawRouteDetail() {
      const r = st.route;
      if (!r) { rDetail.innerHTML = ""; return; }
      rDetail.innerHTML = `<div class="adv-card-detail">
        <h4 class="adv-h4">#${r.rank} ${esc(r.label)}</h4>
        ${tiles([
          { label: "Passengers", value: pax(r.passengers ?? r.value_musd * MPAX), sub: `${esc(r.year || "")}, both directions` },
          { label: "Vehicles", value: pax(r.vehicles), sub: `${esc(r.year || "")}` },
          { label: "Distance", value: fin(r.dist_km) ? `${int(r.dist_km)} km` : "–", sub: "along the drawn line" },
        ])}
        <p class="adv-note">${esc(zoneById.get(r.a)?.name || r.a)} ⇄ ${esc(zoneById.get(r.b)?.name || r.b)}${r.operator ? ` · operator ${esc(r.operator)}` : ""}</p>
        <button type="button" class="adv-mini" data-unpin>Close</button></div>`;
      rDetail.querySelector("[data-unpin]").addEventListener("click", () => selectRoute(st.route));
    }

    // Port towns: where the lines start and end.
    const zBody = section(el, {
      title: "Ferry ports",
      note: "The towns and municipalities where the busiest lines start or end, with the passengers of the lines that call there (each line counts at both ends). Hover to outline a port; click to keep only its lines.",
    });
    const zoneHighlight = (z) => {
      const cells = new Set();
      for (const id of z.cities || []) for (const c of metros.byKey.get(id)?.ref.footprint || []) cells.add(c);
      if (!cells.size && z.anchor?.cell != null) cells.add(z.anchor.cell);
      return { cells, cities: z.anchor?.city ? new Set([z.anchor.city]) : undefined, label: z.name };
    };
    const zPax = (z) => routes.filter((r) => r.a === z.id || r.b === z.id).reduce((a, r) => a + (r.passengers ?? r.value_musd * MPAX), 0);
    const zN = (z) => routes.filter((r) => r.a === z.id || r.b === z.id).length;
    const zones = (trade.zones || []).map((z) => ({ ...z, key: z.id })).filter((z) => zN(z) > 0);
    zTable = createTable(zBody, {
      caption: "Ferry ports", rank: true, maxHeight: 260, search: "Search ports",
      searchText: (z) => `${z.name} ${(z.states || []).map(countyName).join(" ")}`,
      columns: [
        { key: "name", label: "Port", align: "l", width: "minmax(0,1.9fr)", value: (z) => z.short || z.name, html: (z) => `${esc(z.short || z.name)} <span class="sub">${esc((z.states || []).join("–"))}</span>`, tip: (z) => `${z.name}, ${(z.states || []).map(countyName).join(", ")}` },
        { key: "lines", label: "Lines", value: zN, text: (z) => int(zN(z)), title: "Busiest lines that call here" },
        { key: "pax", label: "Passengers", value: zPax, text: (z) => pax(zPax(z)), bar: { max: Math.max(...zones.map(zPax), 1), color: "rgba(47,164,184,.3)" }, title: "Passengers a year on those lines" },
      ],
      rows: zones, sort: { key: "pax", dir: "desc" },
      onHover: (z) => link.hover(z ? zoneHighlight(z) : null),
      onClick: (z) => setZone(st.zone === z.id ? null : z.id),
    });
    const zDetail = mk("div", "adv-detail");
    zBody.appendChild(zDetail);
    function drawZoneDetail() {
      const z = st.zone ? zoneById.get(st.zone) : null;
      if (!z) { zDetail.innerHTML = ""; return; }
      zDetail.innerHTML = `<div class="adv-card-detail"><h4 class="adv-h4">${esc(z.name)}</h4>
        <p class="adv-note">${esc((z.states || []).map(countyName).join(", "))}${z.kind === "metro" ? " · a town" : " · a municipality"}</p>
        <h4 class="adv-h4">Lines to</h4><div class="adv-zp"></div></div>`;
      barList(zDetail.querySelector(".adv-zp"), {
        compact: true, ariaLabel: "Ports at the other end",
        rows: (z.partners || []).map(([id, v]) => ({ key: id, label: zoneById.get(id)?.name || id, value: v, text: pax(v * MPAX), sub: "passengers", color: ROUTE_COLOR })),
        onHover: (row) => { const pz = row ? zoneById.get(row.key) : null; link.hover(pz ? zoneHighlight(pz) : null); },
        onClick: (row) => { if (zoneById.has(row.key)) setZone(row.key); },
      });
    }

    // The routes overlay: all visible lines (unless the map-art layer already draws them), the hovered one on top.
    const tradeLayerOn = () => {
      try { return (app.staticLayers?.() || []).some((l) => /trade/i.test(l.id) && (typeof l.visible !== "function" || l.visible())); } catch { return false; }
    };
    const overlay = {
      id: "adv-commerce-routes", z: 18, space: "world",
      draw(ctx2, cam) {
        const s = cam.scale;
        ctx2.save();
        ctx2.lineCap = "round";
        ctx2.lineJoin = "round";
        const vis = visibleRoutes();
        const hot = api.hotRoute || st.route;
        if (!tradeLayerOn()) {
          for (const r of vis) {
            if (r === hot) continue;
            const wpx = 1.2 + 4.5 * Math.sqrt(r.value_musd / vMax);
            ctx2.setLineDash([]);
            ctx2.strokeStyle = "rgba(10,8,4,.55)";
            ctx2.lineWidth = (wpx + 2) / s;
            ctx2.stroke(r.path2d);
            ctx2.strokeStyle = withAlpha(ROUTE_COLOR, 0.85);
            ctx2.lineWidth = wpx / s;
            ctx2.stroke(r.path2d);
          }
        }
        if (hot) {
          ctx2.setLineDash([]);
          const wpx = 2.5 + 5 * Math.sqrt(hot.value_musd / vMax);
          ctx2.strokeStyle = "rgba(10,8,4,.9)";
          ctx2.lineWidth = (wpx + 4) / s;
          ctx2.stroke(hot.path2d);
          ctx2.strokeStyle = "#ffd36a";
          ctx2.lineWidth = wpx / s;
          ctx2.stroke(hot.path2d);
          for (const p of [hot.pts[0], hot.pts[hot.pts.length - 1]]) {
            if (!p) continue;
            ctx2.beginPath();
            ctx2.arc(p[0], p[1], 5 / s, 0, Math.PI * 2);
            ctx2.fillStyle = "#fff3c4";
            ctx2.fill();
            ctx2.strokeStyle = "rgba(10,8,4,.9)";
            ctx2.lineWidth = 1.5 / s;
            ctx2.stroke();
          }
        }
        ctx2.restore();
      },
    };
    overlayOff = app.registerOverlay(overlay);
    ctx.cleanup(() => overlayOff?.());
    function setHotRoute(r) {
      if (api.hotRoute === r) return;
      api.hotRoute = r || null;
      redraw();
    }
    api.setHotRoute = setHotRoute;
    api.selectRoute = selectRoute;
    api.drawRoutes = drawRoutes;
    api.setZone = setZone;
    drawRoutes();
  }
  function redraw() { app.requestDraw(); }

  // --- ports and airports -----------------------------------------------------------------------------------------
  let portBars = null, airBars = null, portBubbles = null, airBubbles = null;
  let pMode = "pax";
  if (infra) {
    const v = infra.vintage || {};
    const pBody = section(el, { title: "Ports", kicker: esc(v.ports || ""), note: esc(infra.rules?.ports || "").replace(/ Ferry lines:.*$/, "") });
    const ports = ports0.map((p) => ({ ...p, key: `p${p.id}` }));
    const pHost = mk("div");
    segmented(pBody, { label: "Rank by", value: pMode, options: [{ value: "pax", label: "Passengers" }, { value: "tons", label: "Cargo" }], onChange: (x) => { pMode = x; drawPorts(); drawSites(); } });
    pBody.appendChild(pHost);
    const portHover = (p) => {
      link.hover(p ? { cells: new Set(p.cell != null ? [p.cell] : []), label: p.name } : null);
      portBubbles?.setHot(p ? p.key : null);
    };
    function drawPorts() {
      pHost.innerHTML = "";
      const k = pMode === "pax" ? "passengers" : "tons";
      const list = ports.filter((p) => fin(p[k]) && p[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, 15);
      portBars = barList(pHost, {
        rank: true, ariaLabel: pMode === "pax" ? "Busiest ports by passengers" : "Busiest ports by cargo",
        rows: list.map((p) => ({
          key: p.key, label: p.name.replace(/^(Port|Luka) /, ""), full: p.name, value: p[k], color: PORT_COLOR,
          text: pMode === "pax" ? pax(p.passengers) : `${count3(p.tons)} t`,
          sub: [p.state, p.type === "inland" ? "river" : "", pMode === "pax" && p.cruise_passengers > 0 ? `${count3(p.cruise_passengers)} on cruise ships` : ""].filter(Boolean).join(" · "),
        })),
        onHover: (r) => portHover(r ? ports.find((p) => p.key === r.key) : null),
        onClick: (r) => flyTo(ports.find((p) => p.key === r.key)),
      });
      pHost.insertAdjacentHTML("beforeend", `<p class="adv-note">Top 15 of ${int(ports.length)} ports (${pMode === "pax" ? "passengers embarked and disembarked" : "cargo handled, in tonnes"}, ${esc(ports[0]?.year || "")}).</p>`);
    }
    drawPorts();

    const aBody = section(el, { title: "Airports", kicker: esc(v.airports || ""), note: esc(infra.rules?.airports || "") });
    const airports = (infra.airports || []).map((a) => ({ ...a, key: `a${a.id}` }));
    const aHost = mk("div");
    aBody.appendChild(aHost);
    const airHover = (a) => {
      link.hover(a ? { cells: new Set(a.cell != null ? [a.cell] : []), label: `${a.id} · ${a.name}` } : null);
      airBubbles?.setHot(a ? a.key : null);
    };
    const list = airports.filter((a) => fin(a.enplanements)).sort((a, b) => b.enplanements - a.enplanements);
    airBars = barList(aHost, {
      rank: true, ariaLabel: "Busiest airports by passengers",
      rows: list.map((a) => {
        const ch = fin(a.enplanements_prev) && a.enplanements_prev > 0 ? a.enplanements / a.enplanements_prev - 1 : null;
        return {
          key: a.key, label: `${a.id} ${a.city || a.name}`, full: a.name, value: a.enplanements, text: count3(a.enplanements),
          sub: fin(ch) ? `${signedPct(ch)} on ${a.year - 1}` : "", tone: fin(ch) ? (ch >= 0 ? "good" : "bad") : undefined, color: AIR_COLOR,
        };
      }),
      onHover: (r) => airHover(r ? airports.find((a) => a.key === r.key) : null),
      onClick: (r) => flyTo(airports.find((a) => a.key === r.key)),
    });
    aHost.insertAdjacentHTML("beforeend", `<p class="adv-note">Passengers carried (arriving and departing) in ${esc(list[0]?.year || "")}; change on the year before where it is published.</p>`);

    // On the map: circles for ports and airports.
    const mBody = section(el, { title: "On the map" });
    let show = "both";
    segmented(mBody, {
      label: "Show", value: show,
      options: [{ value: "both", label: "Ports & airports" }, { value: "ports", label: "Ports" }, { value: "air", label: "Airports" }, { value: "none", label: "Ferry lines only" }],
      onChange: (x) => { show = x; drawSites(); },
    });
    const sizeBox = mk("div");
    mBody.appendChild(sizeBox);
    portBubbles = ctx.bubbles("ports", {
      rMax: 20, alpha: 0.5,
      tip: (b) => `<b>${esc(b.it.name)}</b> <span class="sub">${esc(countyName(b.it.state))}</span><br>${b.it.type === "inland" ? "River port" : "Seaport"} · <b>${pax(b.it.passengers)}</b> passengers · <b>${count3(b.it.tons)} t</b> cargo (${b.it.year})${b.it.cruise_passengers > 0 ? `<br><span class="sub">${count3(b.it.cruise_passengers)} cruise passengers</span>` : ""}`,
      onHover: (b) => portBars?.setHot(b ? b.key : null),
      onClick: (b) => { portBars?.setHot(b.key); flyTo(b.it); },
    });
    airBubbles = ctx.bubbles("airports", {
      rMax: 16, alpha: 0.5,
      tip: (b) => `<b>${esc(b.it.id)} · ${esc(b.it.name)}</b><br>${esc(infra.hubs?.[b.it.hub] || "Airport")} · <b>${count3(b.it.enplanements)}</b> passengers (${b.it.year})`,
      onHover: (b) => airBars?.setHot(b ? b.key : null),
      onClick: (b) => { airBars?.setHot(b.key); flyTo(b.it); },
    });
    function drawSites() {
      const k = pMode === "pax" ? "passengers" : "tons";
      const pMax = Math.max(1, ...ports.map((p) => p[k] || 0)), aMax = Math.max(1, ...airports.map((a) => a.enplanements || 0));
      portBubbles.set(show === "both" || show === "ports" ? ports.filter((p) => fin(p[k]) && p[k] > 0).map((p) => ({ key: p.key, x: p.x, y: p.y, value: p[k], color: PORT_COLOR, it: p })) : [], { vMax: pMax });
      airBubbles.set(show === "both" || show === "air" ? airports.filter((a) => fin(a.enplanements) && a.hub && a.hub !== "N").map((a) => ({ key: a.key, x: a.x, y: a.y, value: a.enplanements, color: AIR_COLOR, it: a })) : [], { vMax: aMax });
      sizeBox.innerHTML = (show === "both" || show === "ports" ? sizeLegend([1e5, 1e6, 5e6].filter((x) => x <= pMax * 1.2), (x) => 20 * Math.sqrt(x / pMax), (x) => (pMode === "pax" ? count3(x) : `${count3(x)} t`), pMode === "pax" ? "Ports (teal): passengers" : "Ports (teal): cargo") : "")
        + (show === "both" || show === "air" ? sizeLegend([5e5, 4e6], (x) => 16 * Math.sqrt(x / aMax), (x) => count3(x), "Airports (gold): passengers, 100,000+ only") : "");
    }
    drawSites();

    // Roads and rails: the counts and rules (the map-art layers draw them; switches live in the Map menu).
    const nBody = section(el, { title: "Roads and rails", open: false });
    const nRoad = [0, 0], nRail = [0, 0];
    for (const r of infra.roads || []) nRoad[r[2]] = (nRoad[r[2]] || 0) + 1;
    for (const r of infra.rail || []) nRail[r[2]] = (nRail[r[2]] || 0) + 1;
    const toggles = (() => { try { return app.ui.mapToggles?.() || []; } catch { return []; } })();
    nBody.innerHTML = `<p class="adv-note">${(infra.road_classes || []).map((c, i) => `<b>${esc(c.name)}</b>: ${int(nRoad[i] || 0)} hex links`).join(" · ")}<br>${(infra.rail_tiers || []).map((c, i) => `<b>${esc(c.name)}</b>: ${int(nRail[i] || 0)} hex links`).join(" · ")}</p>
      <p class="adv-note">${esc(infra.rules?.roads || "")}</p><p class="adv-note">${esc(infra.rules?.rail || "")}</p>
      ${toggles.length ? `<p class="adv-note">Switch the road, rail and site art on or off from the <b>Map</b> menu beside Resources.</p>` : ""}`;
  }
  function flyTo(p) {
    if (!p) return;
    focusPoint(app, p.x, p.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3)));
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, [...(trade?.sources || []), ...(infra?.sources || []), "aolpp_ferry_2025", "jadrolinija_2025", "eurostat_maritime", "mmpi_river_2025", "eurostat_avia_paoa", "dzs_airports_2025"], [
    "Ferry lines are sized by passengers a year (AOLPP), both directions together. Only the busiest state-subsidised lines with a published count are drawn.",
    "A ferry line is drawn along its OpenStreetMap route; its ends are the towns or municipalities that hold the two harbours.",
    "Port passengers count everyone who boards or leaves a ship there, so a ferry passenger counts at both ends of the trip.",
    "Port positions are town centres, not quays. River ports are on the Danube, Drava and Sava.",
    "Roads and rails are OpenStreetMap lines drawn as map art, not traffic statistics.",
  ]));

  return {
    onMapHover(h) {
      if (h.item?.kind === "port") portBars?.setHot(`p${h.item.data?.id}`);
      if (h.item?.kind === "airport") airBars?.setHot(`a${h.item.data?.id}`);
      if (!routes.length) return;
      const list = h.cell >= 0 ? (routeCells.get(h.cell) || []).filter((r) => !st.zone || r.a === st.zone || r.b === st.zone) : [];
      const fromLayer = h.item?.kind === "route" ? routes.find((x) => x.a === h.item.data?.route?.a && x.b === h.item.data?.route?.b) : null;
      const r = fromLayer || list[0] || null;
      routeBars?.setHot(r ? r.key : null);
      api.setHotRoute?.(r);
      const z = h.cell >= 0 ? zoneOfCell(h.cell) : null;
      zTable?.setHot(z, false);
    },
    onMapClick(ev) {
      if (ev.item?.kind === "port" || ev.item?.kind === "airport") { flyTo(ev.item.data); return true; }
      const list = ev.item?.kind === "route" ? routes.filter((x) => x.a === ev.item.data?.route?.a && x.b === ev.item.data?.route?.b) : ev.cell >= 0 ? routeCells.get(ev.cell) || [] : [];
      const r = list.find((x) => !st.zone || x.a === st.zone || x.b === st.zone);
      if (r && !ev.city) { api.selectRoute(r); return true; }
      return false;
    },
    onEscape() {
      if (st.route) { api.selectRoute(st.route); return true; }
      if (st.zone) { api.setZone?.(null); return true; }
      return false;
    },
  };

  function zoneOfCell(cell) {
    if (!zoneOfCity) { zoneOfCity = new Map(); for (const z of zoneById.values()) for (const id of z.cities || []) zoneOfCity.set(id, z.id); }
    const m = metros.rowAtCell(cell);
    return m ? zoneOfCity.get(m.key) ?? null : null;
  }
}

/** A smooth Path2D through hex-centre points (quadratic curves through the midpoints), in km. */
function smoothPath(pts) {
  const p = new Path2D();
  if (!pts.length) return p;
  p.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) { p.lineTo(pts[1][0], pts[1][1]); return p; }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    p.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const l = pts[pts.length - 1];
  p.lineTo(l[0], l[1]);
  return p;
}
