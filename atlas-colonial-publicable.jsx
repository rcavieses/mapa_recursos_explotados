import React, { useState, useEffect, useMemo, useRef } from "react";
import { MapContainer, TileLayer, CircleMarker, Polyline, Popup, GeoJSON, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { feature } from "topojson-client";
import worldTopo from "world-atlas/countries-110m.json";
import {
  DATASET, ALL_RECORDS, IMPERIOS, CATEGORIAS, REGIONES, YEAR_MIN, YEAR_MAX, EMPIRE_CAPITALS
} from "./src/data/colonialData.js";

// ══════════════════════════════════════════════════════════════════════════════════
// ATLAS COLONIAL INTERACTIVO — VERSIÓN PUBLICABLE 2.0
// Datos: colonial_resources_doi.csv · Mapa Leaflet + nube de partículas + fuentes
// ══════════════════════════════════════════════════════════════════════════════════

const STATUS = {
  verificado_secundaria: { label: "Cifra con fuente secundaria", color: "#22c55e" },
  plausible_sin_confirmar: { label: "Cifra plausible, por confirmar", color: "#38bdf8" },
  sin_verificar: { label: "Sin verificar", color: "#f59e0b" },
  cifra_retirada: { label: "Cifra retirada por errónea", color: "#ef4444" }
};
const colorOf = (flow) => (STATUS[flow.status] || STATUS.sin_verificar).color;
const labelOf = (flow) => (STATUS[flow.status] || STATUS.sin_verificar).label;

const CONFIDENCE_LABELS = {
  5: "★★★★★ Artículo con DOI",
  4: "★★★★☆ Libro académico (ISBN)",
  3: "★★★☆☆ Archivo / proyecto de investigación",
  2: "★★☆☆☆ Fuente web / Wikipedia",
  1: "★☆☆☆☆ Especulativo"
};

const CATEGORY_EMOJI = {
  "MINERÍA": "⛏️", "AGRICULTURA": "🌾", "FORESTAL": "🌲", "ALIMENTARIO": "🐟", "TRATA DE PERSONAS": "⛓️"
};

// ── Densidad de la nube: solo refleja volumen cuando la cifra tiene sustento ──
// (log10 dentro de cada unidad no es posible con tan pocas cifras verificadas)
function particleCount(flow) {
  if (flow.status === "verificado_secundaria" && flow.quantity) {
    return Math.round(Math.min(80, 12 + 8 * Math.log10(flow.quantity)));
  }
  return 18;
}
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ── Capa de partículas en canvas, sincronizada con el mapa Leaflet ────────────
function ParticleFlowLayer({ flows }) {
  const map = useMap();
  const flowsRef = useRef(flows);
  flowsRef.current = flows;

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.className = "particle-flow-canvas";
    map.getContainer().appendChild(canvas);
    const ctx = canvas.getContext("2d");

    let dpr = window.devicePixelRatio || 1;
    function resize() {
      const size = map.getSize();
      dpr = window.devicePixelRatio || 1;
      canvas.width = size.x * dpr;
      canvas.height = size.y * dpr;
      canvas.style.width = size.x + "px";
      canvas.style.height = size.y + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    map.on("resize", resize);

    const sets = new Map();
    function syncParticles() {
      const current = flowsRef.current;
      const ids = new Set(current.map(f => f.key));
      for (const [id, set] of sets) {
        if (!ids.has(id) && !set.dying) { set.dying = true; set.deathElapsed = 0; }
      }
      for (const flow of current) {
        const existing = sets.get(flow.key);
        if (existing) { existing.flow = flow; existing.dying = false; continue; }
        if (flow.lat == null || !flow.dest) continue;
        const count = particleCount(flow);
        const spread = 2 + Math.sqrt(count);
        const [r, g, b] = hexToRgb(colorOf(flow));
        const baseSpeed = 0.10 + Math.random() * 0.04;
        const travel = 1 / baseSpeed;
        const particles = Array.from({ length: count }, (_, i) => ({
          delay: (i / count) * travel,
          speed: baseSpeed * (0.9 + Math.random() * 0.2),
          off: (Math.random() - 0.5) * 2 * spread,
          wobble: Math.random() * Math.PI * 2,
          size: 0.8 + Math.random() * 1.6
        }));
        sets.set(flow.key, { flow, particles, rgb: [r, g, b], elapsed: 0 });
      }
    }
    syncParticles();

    let raf;
    let last = performance.now();
    function frame(now) {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const size = map.getSize();
      ctx.clearRect(0, 0, size.x, size.y);

      const FADE_OUT = 2.0;
      for (const set of sets.values()) {
        set.elapsed += dt;
        let lifeFade = 1;
        if (set.dying) {
          set.deathElapsed += dt;
          lifeFade = 1 - set.deathElapsed / FADE_OUT;
          if (lifeFade <= 0) { sets.delete(set.flow.key); continue; }
        }
        const a = map.latLngToContainerPoint([set.flow.lat, set.flow.lon]);
        const c = map.latLngToContainerPoint(set.flow.dest);
        const dx = c.x - a.x, dy = c.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const [r, g, b] = set.rgb;

        for (const p of set.particles) {
          const age = set.elapsed - p.delay;
          if (age < 0) continue;
          const t = (age * p.speed) % 1;
          p.wobble += dt * 2;
          const lateral = p.off + Math.sin(p.wobble) * 1.5;
          const x = a.x + dx * t + nx * lateral;
          const y = a.y + dy * t + ny * lateral;
          const fade = Math.sin(Math.PI * t);
          const alpha = (0.15 + 0.55 * fade) * lifeFade;
          ctx.beginPath();
          ctx.arc(x, y, p.size, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
          ctx.fill();
        }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    map.__rebuildParticles = syncParticles;

    return () => {
      cancelAnimationFrame(raf);
      map.off("resize", resize);
      delete map.__rebuildParticles;
      canvas.remove();
    };
  }, [map]);

  useEffect(() => {
    if (map.__rebuildParticles) map.__rebuildParticles();
  }, [map, flows]);

  return null;
}

// ── Convierte el campo doi_isbn en fragmentos con enlaces clicables ───────────
function SourceLinks({ value }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const parts = value.split("|").map(s => s.trim());
  return (
    <span>
      {parts.map((part, i) => {
        let content;
        const doiMatch = part.match(/DOI:\s*(\S+)/i);
        const urlMatch = part.match(/https?:\/\/\S+/i);
        if (doiMatch) {
          const doi = doiMatch[1];
          content = (
            <a href={`https://doi.org/${doi}`} target="_blank" rel="noreferrer" className="text-blue-400 underline">
              {part}
            </a>
          );
        } else if (urlMatch) {
          content = (
            <a href={urlMatch[0]} target="_blank" rel="noreferrer" className="text-blue-400 underline">
              {part}
            </a>
          );
        } else {
          content = <span>{part}</span>;
        }
        return <span key={i}>{i > 0 && <span className="text-slate-500"> · </span>}{content}</span>;
      })}
    </span>
  );
}

// Los anillos que cruzan el antimeridiano (Rusia, Fiyi) se desenvuelven para que
// Leaflet no trace franjas horizontales. Se omite la Antártida.
const unwrap = ring =>
  ring.some((p, i) => i && Math.abs(p[0] - ring[i - 1][0]) > 180)
    ? ring.map(([x, y]) => [x < 0 ? x + 360 : x, y])
    : ring;
const WORLD = (() => {
  const geo = feature(worldTopo, worldTopo.objects.countries);
  const features = geo.features.filter(f => f.id !== "010").map(f => {
    const { type, coordinates } = f.geometry;
    const next = type === "Polygon"
      ? coordinates.map(unwrap)
      : coordinates.map(poly => poly.map(unwrap));
    return { ...f, geometry: { type, coordinates: next } };
  });
  return { ...geo, features };
})();
const N_IMPERIOS = new Set(
  IMPERIOS.filter(i => i !== "Posindependencia").flatMap(i => i.split("/").map(x => x.trim()))
).size;

const SLIDER_MIN = Math.floor(YEAR_MIN / 10) * 10;
const SLIDER_MAX = Math.ceil(YEAR_MAX / 10) * 10;

export default function ColonialAtlas() {
  const [tab, setTab] = useState("mapa");
  const [year, setYear] = useState(1700);
  const [showFilters, setShowFilters] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [selectedImperio, setSelectedImperio] = useState(null);
  const [selectedCategoria, setSelectedCategoria] = useState(null);
  const [selectedRegion, setSelectedRegion] = useState(null);
  const [minConfidence, setMinConfidence] = useState(2);
  const [showMethodology, setShowMethodology] = useState(false);
  const [search, setSearch] = useState("");

  const visibleFlows = useMemo(() => {
    return DATASET.filter(flow => {
      if (flow.lat == null || !flow.destinos.length) return false;
      const inRange = year >= flow.year_start && year <= flow.year_end;
      const impMatch = !selectedImperio || flow.imperio === selectedImperio;
      const catMatch = !selectedCategoria || flow.categoria === selectedCategoria;
      const regMatch = !selectedRegion || flow.region === selectedRegion;
      const confMatch = flow.confidence >= minConfidence;
      if (selectedStatus && flow.status !== selectedStatus) return false;
      return inRange && impMatch && catMatch && regMatch && confMatch;
    });
  }, [year, selectedImperio, selectedCategoria, selectedRegion, minConfidence, selectedStatus]);

  // Un arco por destino
  const arcs = useMemo(() => visibleFlows.flatMap(f =>
    f.destinos.map((d, i) => ({ ...f, key: `${f.id}-${i}`, dest: d.coords, destName: d.name, destEstado: d.estado }))
  ), [visibleFlows]);

  useEffect(() => {
    if (!playing) return;
    const interval = setInterval(() => {
      setYear(y => (y + 10 > SLIDER_MAX ? SLIDER_MIN : y + 10));
    }, 500);
    return () => clearInterval(interval);
  }, [playing]);

  const visibleDestinations = useMemo(() => {
    const m = new Map();
    for (const a of arcs) m.set(a.destName, a.dest);
    return [...m].map(([name, coords]) => ({ name, coords }));
  }, [arcs]);

  // Datos para la pestaña de fuentes (filtrados por búsqueda)
  const sourceRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = q
      ? ALL_RECORDS.filter(d =>
          [d.recurso, d.imperio, d.colonia, d.pais_actual, d.source, d.doi_isbn, d.categoria]
            .join(" ").toLowerCase().includes(q))
      : ALL_RECORDS;
    return rows;
  }, [search]);

  return (
    <div className="w-full h-[100dvh] bg-gradient-to-br from-slate-900 to-slate-800 text-white flex flex-col">
      {/* Barra superior con pestañas */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-700">
        <h1 className="text-xl font-bold mr-4">📊 Atlas Colonial</h1>
        {[["mapa", "🗺️ Mapa"], ["fuentes", "📚 Fuentes"]].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-1.5 rounded text-sm font-medium transition ${
              tab === key ? "bg-blue-600" : "bg-slate-700 hover:bg-slate-600"
            }`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-xs text-slate-400">{DATASET.length} registros · {N_IMPERIOS} imperios</span>
      </div>

      {tab === "mapa" ? (
        <div className="flex flex-col md:flex-row flex-1 gap-2 md:gap-4 p-2 md:p-4 min-h-0">
          {/* Panel izquierdo */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            className="md:hidden bg-slate-700 rounded px-3 py-2 text-sm"
          >
            {showFilters ? "Ocultar filtros" : "Filtros"} · {year} · {visibleFlows.length} flujos
          </button>
          <div className={`${showFilters ? "block max-h-[55dvh]" : "hidden"} md:block md:max-h-none w-full md:w-64 bg-slate-800 rounded-lg p-4 overflow-auto shrink-0`}>
            <button
              onClick={() => setShowMethodology(!showMethodology)}
              className="w-full bg-amber-600 hover:bg-amber-700 px-3 py-2 rounded mb-4 text-sm"
            >
              {showMethodology ? "Ocultar" : "Mostrar"} Metodología
            </button>

            {showMethodology && (
              <div className="bg-slate-700 rounded p-3 mb-4 text-xs space-y-2">
                <p>Cada flujo va de la <strong>colonia</strong> de extracción a la <strong>metrópoli</strong> del imperio.</p>
                <p>La <strong>densidad</strong> solo refleja el volumen en las cifras con fuente; el resto usa una densidad fija.</p>
                <p>El <strong>color</strong> indica el estado de verificación de la cifra. Las estrellas describen solo el tipo de referencia. Valores en dólares y porcentajes no se han verificado.</p>
              </div>
            )}

            <div>
              <label className="block text-sm font-bold mb-2">Año: {year}</label>
              <input type="range" min={SLIDER_MIN} max={SLIDER_MAX} step="10" value={year} onChange={(e) => setYear(+e.target.value)} className="w-full" />
              <button onClick={() => setPlaying(!playing)} className="w-full bg-blue-600 hover:bg-blue-700 px-3 py-2 rounded mt-2 text-sm">
                {playing ? "⏸ Pausar" : "▶ Reproducir"}
              </button>
            </div>

            <div className="mt-4">
              <label className="block text-sm font-bold mb-2">Estado de la cifra:</label>
              <select value={selectedStatus || ""} onChange={(e) => setSelectedStatus(e.target.value || null)} className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-sm">
                <option value="">Todos</option>
                {Object.entries(STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
              </select>
              {Object.entries(STATUS).map(([k, s]) => (
                <p key={k} className="text-xs mt-1"><span style={{ color: s.color }}>●</span> {s.label}</p>
              ))}
            </div>

            <div className="mt-4">
              <label className="block text-sm font-bold mb-2">Tipo de referencia mínimo:</label>
              <select value={minConfidence} onChange={(e) => setMinConfidence(+e.target.value)} className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-sm">
                {[1, 2, 3, 4, 5].map(c => <option key={c} value={c}>{CONFIDENCE_LABELS[c]}</option>)}
              </select>
            </div>

            <div className="mt-4">
              <label className="block text-sm font-bold mb-2">Imperio:</label>
              <select value={selectedImperio || ""} onChange={(e) => setSelectedImperio(e.target.value || null)} className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-sm">
                <option value="">Todos</option>
                {IMPERIOS.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>

            <div className="mt-4">
              <label className="block text-sm font-bold mb-2">Categoría:</label>
              <select value={selectedCategoria || ""} onChange={(e) => setSelectedCategoria(e.target.value || null)} className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-sm">
                <option value="">Todas</option>
                {CATEGORIAS.map(c => <option key={c} value={c}>{CATEGORY_EMOJI[c] || ""} {c}</option>)}
              </select>
            </div>

            <div className="mt-4">
              <label className="block text-sm font-bold mb-2">Región:</label>
              <select value={selectedRegion || ""} onChange={(e) => setSelectedRegion(e.target.value || null)} className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-sm">
                <option value="">Todas</option>
                {REGIONES.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>

            <div className="mt-4 text-xs">
              <p className="font-bold mb-2">Flujos visibles: {visibleFlows.length} / {DATASET.length}</p>
              <p className="text-slate-400">El <strong>color</strong> indica si la cifra está verificada.</p>
            </div>
          </div>

          {/* Mapa central */}
          <div className="flex-1 min-h-0 bg-slate-700 rounded-lg overflow-hidden relative min-w-0">
            <MapContainer center={[20, 0]} zoom={2} minZoom={2} worldCopyJump className="w-full h-full" style={{ background: "#0f172a" }}>
              {/* Mapa base local (Natural Earth): sin servicios externos ni claves */}
              <GeoJSON
                data={WORLD}
                interactive={false}
                attribution="Natural Earth"
                style={{ color: "#475569", weight: 0.6, fillColor: "#1e293b", fillOpacity: 1 }}
              />

              {arcs.map(a => (
                <Polyline
                  key={`line-${a.key}`}
                  positions={[[a.lat, a.lon], a.dest]}
                  pathOptions={{ color: colorOf(a), weight: 1, opacity: 0.15, dashArray: a.destEstado === "con_fuente" ? null : "4 6" }}
                />
              ))}

              <ParticleFlowLayer flows={arcs} />

              {visibleFlows.map(flow => (
                <CircleMarker
                  key={`pt-${flow.id}`}
                  center={[flow.lat, flow.lon]}
                  radius={5}
                  pathOptions={{ color: "#fff", weight: 1, fillColor: colorOf(flow), fillOpacity: 0.9 }}
                >
                  <Popup>
                    <div className="text-xs" style={{ maxWidth: 260 }}>
                      <p className="font-bold text-sm">{CATEGORY_EMOJI[flow.categoria] || ""} {flow.recurso}</p>
                      <p style={{ color: "#b45309" }}>{flow.colonia} ({flow.pais_actual}) → {flow.destinos.map(d => d.name + (d.estado === "con_fuente" ? "" : d.estado === "supuesto" ? " (metrópoli supuesta)" : " (sin fuente)")).join(", ")}</p>
                      <p className="mt-1"><strong>Imperio:</strong> {flow.imperio}</p>
                      <p><strong>Período:</strong> {flow.year_start}–{flow.year_end}</p>
                      {flow.quantity != null && (
                        <p><strong>Volumen:</strong> {flow.quantity.toLocaleString()} {flow.unit}</p>
                      )}
                      {flow.valor_usd && <p><strong>Valor est. (sin verificar):</strong> {flow.valor_usd}</p>}
                      {flow.pct_world != null && <p><strong>% prod. mundial (sin verificar):</strong> {flow.pct_world}%</p>}
                      <p className="mt-1"><strong>Mano de obra:</strong> {flow.labor}</p>
                      <p className="mt-1 font-bold"><span style={{ color: colorOf(flow) }}>●</span> {labelOf(flow)}</p>
                      {flow.status_note && <p>{flow.status_note}</p>}
                      {flow.status_url && <p><a href={flow.status_url} target="_blank" rel="noreferrer">Ver fuente de verificación</a></p>}
                      {flow.context !== "colonial" && <p>Contexto: {flow.context === "mixto" ? "el periodo incluye años posteriores a la independencia" : "posterior a la independencia"}</p>}
                      <p style={{ color: "#1d4ed8" }}>Referencia: {CONFIDENCE_LABELS[flow.confidence]}</p>
                      {flow.notes && <p className="mt-2 italic" style={{ borderTop: "1px solid #cbd5e1", paddingTop: 4 }}>{flow.notes}</p>}
                      <p className="mt-2" style={{ color: "#475569" }}><strong>Fuente:</strong> {flow.source}</p>
                    </div>
                  </Popup>
                </CircleMarker>
              ))}

              {visibleDestinations.map(c => (
                <CircleMarker
                  key={`dest-${c.name}`}
                  center={c.coords}
                  radius={6}
                  pathOptions={{ color: "#fbbf24", weight: 2, fillColor: "#1e293b", fillOpacity: 0.9 }}
                >
                  <Popup>
                    <div className="text-xs"><p className="font-bold">Destino: {c.name}</p></div>
                  </Popup>
                </CircleMarker>
              ))}
            </MapContainer>
          </div>
        </div>
      ) : (
        // ── Pestaña de fuentes ──────────────────────────────────────────────
        <div className="flex-1 p-4 min-h-0 flex flex-col">
          <div className="mb-3 flex items-center gap-3">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar recurso, colonia, imperio, autor…"
              className="bg-slate-800 border border-slate-600 rounded px-3 py-2 text-sm w-full max-w-96"
            />
            <span className="text-xs text-slate-400">{sourceRows.length} de {ALL_RECORDS.length} registros</span>
          </div>
          <div className="flex-1 overflow-auto rounded-lg border border-slate-700">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-800 z-10">
                <tr className="text-left">
                  <th className="px-3 py-2 font-bold">Recurso</th>
                  <th className="px-3 py-2 font-bold">Imperio</th>
                  <th className="px-3 py-2 font-bold">Colonia</th>
                  <th className="px-3 py-2 font-bold">Período</th>
                  <th className="px-3 py-2 font-bold">Fuente principal</th>
                  <th className="px-3 py-2 font-bold">DOI / ISBN</th>
                  <th className="px-3 py-2 font-bold">Estado de la cifra</th>
                </tr>
              </thead>
              <tbody>
                {sourceRows.map(d => (
                  <tr key={d.id} className="border-t border-slate-700 hover:bg-slate-800/60 align-top">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span title={d.confidence + "★"}>{CATEGORY_EMOJI[d.categoria] || ""} {d.recurso}</span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{d.imperio}</td>
                    <td className="px-3 py-2">{d.colonia}<br /><span className="text-slate-500">{d.pais_actual}</span></td>
                    <td className="px-3 py-2 whitespace-nowrap">{d.year_start}–{d.year_end}</td>
                    <td className="px-3 py-2">{d.source}</td>
                    <td className="px-3 py-2"><SourceLinks value={d.doi_isbn} /></td>
                    <td className="px-3 py-2 min-w-56">
                      <span style={{ color: colorOf(d) }}>●</span> {labelOf(d)}
                      {d.duplicate_of && <div>Duplicado del registro {d.duplicate_of}</div>}
                      {d.status_note && <div className="text-slate-400">{d.status_note}</div>}
                      {d.status_url && <a href={d.status_url} target="_blank" rel="noreferrer" className="text-blue-400 underline">fuente</a>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
