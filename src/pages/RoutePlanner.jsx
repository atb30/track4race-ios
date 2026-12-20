import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft, ChevronDown, ChevronUp, Layers, Loader2, LocateFixed, Move, PenLine, Redo2, Save, Search, Trash2, Undo2, Wrench, X,
} from "lucide-react";
import { GpxTrack } from "@/entities/all";
import { base44 } from "@/api/base44Client";
import { useLanguage } from "@/lib/LanguageContext";
import PlannerMap from "@/components/planner/PlannerMap";
import PlannerProfile from "@/components/planner/PlannerProfile";
import { PlannerViewControls, StreetViewWindow } from "@/components/planner/PlannerStreetView";
import { AUTOPLOT_MODES, AutoPlotPanel, RoutePickerPanel, SaveDialog, ToolsPanel } from "@/components/planner/PlannerPanels";
import {
  anchorDistances, anchorOf, appendSegment, distanceAt, duplicateSection, emptyPlan, fillElevationGaps, flatten, isClosed, isEmpty,
  kmMarkers, meters, outAndBack, planFromTrack, pointCount, replaceRange, repeatRoute, reversePlan, rotateStart, routeStats,
  sectionStats, setSegmentCoords, simplifyPlan, splitAt, splitAtDistance, splitBetween, startPlan, toRoutePlan, trimEnd, trimStart,
  headingInto, headingOutOf, splitCoordsNear,
} from "@/lib/routePlan.mjs";
import { buildGpx, trackDataFromPoints } from "@/lib/gpxTrackData.mjs";
import { loadAutoPlot, planSegment, saveAutoPlot, searchPlaces, snapCoords } from "@/lib/routePlannerApi";

// Crear / editar rutas tocando el mapa, con el mismo sistema que plotaroute:
// Auto-Plot desde el último punto, deshacer/rehacer, remodelar con anclas,
// retrazar/borrar tramos, volver al inicio, ida y vuelta, vueltas, ajustar al
// mapa, medir, combinar/calcar rutas, perfil de elevación y guardar como
// ruta de Track4Race (mismo formato que una ruta GPX subida).

const VIEW_KEY = 'track4race:planner-view';
const draftKey = (id) => `track4race:planner-draft:${id || 'new'}`;
const HISTORY_LIMIT = 100;

const fmtKm = (m) => `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;

function readJson(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
function writeJson(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }

const PICK_TOOLS = {
  measure: 2, deleteSection: 2, replot: 2, repeatLoop: 2, trimStart: 1, trimEnd: 1, moveStart: 1,
};

export default function RoutePlanner() {
  const { language } = useLanguage() || {};
  const en = language === 'en';
  const L = useCallback((es, e) => (en ? e : es), [en]);
  const navigate = useNavigate();
  const location = useLocation();
  const routeId = new URLSearchParams(location.search).get('routeId');
  const mapRef = useRef(null);

  const [user, setUser] = useState(null);
  const [track, setTrack] = useState(null);
  const [loading, setLoading] = useState(Boolean(routeId));
  const [loadError, setLoadError] = useState(null);

  // ---- Ruta + historial (deshacer / rehacer) ---------------------------------
  const [plan, setPlanState] = useState(emptyPlan);
  const planRef = useRef(plan);
  const historyRef = useRef({ past: [], future: [] });
  const [, setHistoryTick] = useState(0);
  const savedPlanRef = useRef(plan);
  const setSelectedAnchorRef = useRef(null);

  const resetPlan = useCallback((next) => {
    planRef.current = next; savedPlanRef.current = next;
    historyRef.current = { past: [], future: [] };
    setPlanState(next); setHistoryTick((t) => t + 1);
  }, []);
  const commit = useCallback((next) => {
    if (!next || next === planRef.current) return;
    const h = historyRef.current;
    h.past.push(planRef.current);
    if (h.past.length > HISTORY_LIMIT) h.past.shift();
    h.future = [];
    planRef.current = next; setPlanState(next); setHistoryTick((t) => t + 1);
  }, []);
  const undo = useCallback(() => {
    setSelectedAnchorRef.current?.(null);
    const h = historyRef.current;
    if (!h.past.length) return;
    h.future.push(planRef.current);
    const prev = h.past.pop();
    planRef.current = prev; setPlanState(prev); setHistoryTick((t) => t + 1);
  }, []);
  const redo = useCallback(() => {
    setSelectedAnchorRef.current?.(null);
    const h = historyRef.current;
    if (!h.future.length) return;
    h.past.push(planRef.current);
    const next = h.future.pop();
    planRef.current = next; setPlanState(next); setHistoryTick((t) => t + 1);
  }, []);

  // ---- Ajustes, modo y paneles ----------------------------------------------
  const [autoPlot, setAutoPlotState] = useState(loadAutoPlot);
  const autoPlotRef = useRef(autoPlot);
  const setAutoPlot = useCallback((value) => { autoPlotRef.current = value; setAutoPlotState(value); saveAutoPlot(value); }, []);
  const [editMode, setEditMode] = useState('plot'); // plot | reshape
  const [panel, setPanel] = useState(null); // autoplot | tools | combine | trace
  const [showProfile, setShowProfile] = useState(true);
  const [mapStyle, setMapStyle] = useState('streets');
  const [showKm, setShowKm] = useState(true);
  const [showArrows, setShowArrows] = useState(true);
  const [selectedAnchor, setSelectedAnchor] = useState(null);
  setSelectedAnchorRef.current = setSelectedAnchor;
  const [pick, setPick] = useState(null); // { tool, need, picks: [m] }
  const [measure, setMeasure] = useState(null); // { fromM, toM }
  const [replot, setReplot] = useState(null); // { base, ia, ib, draft }
  const replotRef = useRef(null);
  replotRef.current = replot;
  const [returnVia, setReturnVia] = useState(false);
  const [trace, setTrace] = useState(null); // { name, coords }
  const [notice, setNotice] = useState(null); // { tone, text, action? }
  const [hoverDistance, setHoverDistance] = useState(null);
  const [userPosition, setUserPosition] = useState(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftOffer, setDraftOffer] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [streetView, setStreetView] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const initialView = useMemo(() => readJson(VIEW_KEY), []);
  const [fitRequest, setFitRequest] = useState(null);
  const fitTo = useCallback((coords) => { if (coords?.length) setFitRequest({ coords, key: Date.now() }); }, []);

  // ---- Cola de cálculos (un toque tras otro, sin pisarse) ---------------------
  const queueRef = useRef(Promise.resolve());
  const [pending, setPending] = useState(0);
  const busy = pending > 0;

  const modeLabel = useMemo(() => {
    const m = AUTOPLOT_MODES.find((x) => x.id === autoPlot.mode);
    return m ? (en ? m.en : m.es) : '';
  }, [autoPlot.mode, en]);

  const showError = useCallback((error, retryStraight = null) => {
    const code = error?.code;
    const text = code === 'outside_coverage'
      ? L('Esta zona aún no está en el mapa de rutas del servidor, así que no se puede trazar por carretera. Puedes seguir en línea recta.', 'This area is not in the server\'s routing map yet, so it cannot follow roads. You can continue with straight lines.')
      : code === 'no_route'
      ? L(`No se encontró ruta hasta ese punto (${modeLabel}). Prueba otro modo, quita opciones o traza en línea recta.`, `No route found to that point (${modeLabel}). Try another mode, fewer options or a straight line.`)
      : code === 'engine_unavailable' ? L('El motor de rutas del servidor no responde. Puedes seguir en línea recta.', 'The routing engine is not responding. You can continue with straight lines.')
        : code === 'network' ? L('Sin conexión con el servidor.', 'No connection to the server.')
          : (error?.message || L('Algo ha fallado', 'Something went wrong'));
    setNotice({ tone: 'error', text, action: retryStraight ? { label: L('Línea recta', 'Straight line'), run: retryStraight } : null });
  }, [L, modeLabel]);

  const run = useCallback((task) => {
    setPending((n) => n + 1);
    const next = queueRef.current.then(task).catch((error) => { if (error) showError(error); }).finally(() => setPending((n) => n - 1));
    queueRef.current = next;
    return next;
  }, [showError]);

  const segMode = (modeOverride) => modeOverride || autoPlotRef.current.mode;
  const route = useCallback(async (points, modeOverride = null) => {
    const coords = await planSegment(points, autoPlotRef.current, modeOverride);
    if (coords.relaxed) setNotice({ tone: 'info', text: L('Ese tramo solo se puede trazar en sentido contrario al tráfico (calle de sentido único o giro prohibido): se ha trazado igualmente.', 'That section is only possible against traffic (one-way street or banned turn): it has been plotted anyway.') });
    return coords;
  }, [L]);
  // Punto con el rumbo de la ruta existente (para unirse a ella en su sentido).
  const withHeading = (point, heading) => (Number.isFinite(heading) ? { ...point, heading } : point);

  // ---- Carga ----------------------------------------------------------------
  const skipReloadRef = useRef(null);
  useEffect(() => { base44.auth.me().then(setUser).catch(() => setUser(null)); }, []);
  useEffect(() => {
    if (!routeId) { setLoading(false); return; }
    if (skipReloadRef.current === routeId) { skipReloadRef.current = null; return; }
    let cancelled = false;
    setLoading(true); setLoadError(null);
    GpxTrack.get(routeId).then((t) => {
      if (cancelled) return;
      setTrack({ id: t.id, name: t.name, description: t.description || '', created_by: t.created_by });
      const loaded = planFromTrack(t.waypoints, t.route_plan);
      resetPlan(loaded);
      fitTo(flatten(loaded).coords);
    }).catch(() => !cancelled && setLoadError(L('No se pudo cargar la ruta', 'Could not load the route')))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [routeId, resetPlan, L, fitTo]);

  // Borrador sin guardar (por si se cierra la app a mitad).
  useEffect(() => {
    if (loading) return;
    const draft = readJson(draftKey(routeId));
    if (draft?.plan?.anchors?.length && Date.now() - (draft.savedAt || 0) < 14 * 24 * 3600 * 1000) setDraftOffer(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);
  useEffect(() => {
    if (loading || plan === savedPlanRef.current || draftOffer) return undefined;
    const timer = window.setTimeout(() => writeJson(draftKey(routeId), { savedAt: Date.now(), plan }), 1200);
    return () => window.clearTimeout(timer);
  }, [plan, loading, routeId, draftOffer]);

  // ---- Derivados ------------------------------------------------------------
  const displayPlan = replot ? replot.base : plan;
  const flat = useMemo(() => { const f = flatten(displayPlan); return { ...f, coords: fillElevationGaps(f.coords, f.dist) }; }, [displayPlan]);
  const stats = useMemo(() => routeStats(flat), [flat]);
  const totalM = stats.distanceM;
  const markers = useMemo(() => kmMarkers(flat, totalM <= 30000 ? 1 : totalM <= 100000 ? 5 : 10), [flat, totalM]);
  const draftCoords = useMemo(() => (replot ? flatten(replot.draft).coords : null), [replot]);
  const dim = useMemo(() => {
    if (!replot) return null;
    const d = anchorDistances(flatten(replot.base));
    return { fromM: d[replot.ia], toM: d[replot.ib] };
  }, [replot]);
  const measureStats = useMemo(() => (measure ? sectionStats(flat, measure.fromM, measure.toM) : null), [measure, flat]);
  const hasRoute = plan.segments.length > 0;
  const closed = isClosed(plan);
  const dirty = plan !== savedPlanRef.current;
  const canCreate = user?.role === 'admin' || Boolean(user?.can_upload_routes);
  const canUpdate = Boolean(track?.id) && (user?.role === 'admin' || track?.created_by === user?.email);

  const interaction = pick ? 'pickRoute' : (replot || returnVia) ? 'pickMap' : editMode;

  const cancelModes = useCallback(() => {
    setPick(null); setMeasure(null); setReplot(null); setReturnVia(false); setSelectedAnchor(null);
  }, []);

  // ---- Edición básica -------------------------------------------------------
  const addPoint = useCallback((lngLat, modeOverride = null) => {
    if (isEmpty(planRef.current)) { commit(startPlan(lngLat)); return; }
    run(async () => {
      const from = planRef.current.anchors[planRef.current.anchors.length - 1];
      try {
        const coords = await route([from, lngLat], modeOverride);
        commit(appendSegment(planRef.current, coords, segMode(modeOverride)));
        setNotice(null);
      } catch (error) {
        showError(error, modeOverride === 'straight' ? null : () => { setNotice(null); addPoint(lngLat, 'straight'); });
      }
    });
  }, [commit, run, route, showError]);

  // Recalcula los tramos vecinos de un ancla movida a P (sobre `base`).
  const moveAnchorOn = useCallback(async (base, i, P) => {
    const n = base.anchors.length;
    const A = base.anchors;
    const mode = segMode();
    if (n === 1) return startPlan(P);
    if (i === 0) {
      const c = await route([P, withHeading(A[1], headingOutOf(base, 1))]);
      return replaceRange(base, 0, 1, [anchorOf(c[0]), A[1]], [{ mode, coords: c }]);
    }
    if (i === n - 1) {
      const c = await route([withHeading(A[n - 2], headingInto(base, n - 2)), P]);
      return replaceRange(base, n - 2, n - 1, [A[n - 2], anchorOf(c[c.length - 1])], [{ mode, coords: c }]);
    }
    // Un solo cálculo A→P→B, pasando por P sin dar la vuelta y saliendo y
    // llegando en el mismo sentido que la ruta (como Reshape de plotaroute).
    const from = withHeading(A[i - 1], headingInto(base, i - 1));
    const to = withHeading(A[i + 1], headingOutOf(base, i + 1));
    let parts = mode === 'straight' ? null : splitCoordsNear(await route([from, P, to]), P);
    if (!parts) parts = await Promise.all([route([from, P]), route([P, to])]);
    const [c1, c2] = parts;
    return replaceRange(base, i - 1, i + 1, [A[i - 1], anchorOf(c1[c1.length - 1]), A[i + 1]], [{ mode, coords: c1 }, { mode, coords: c2 }]);
  }, [route]);

  const onAnchorDrag = useCallback((i, P) => {
    run(async () => { commit(await moveAnchorOn(planRef.current, i, P)); setSelectedAnchor(null); setNotice(null); });
  }, [run, commit, moveAnchorOn]);

  const onLineDrag = useCallback((pos, P) => {
    run(async () => {
      const current = planRef.current;
      let split, anchor;
      if (current.segments[pos.seg]?.mode === 'fixed') {
        // Ruta importada (sin anclas intermedias): se fijan anclas a 400 m a
        // cada lado para que al arrastrar solo cambie ese trozo y no toda la ruta.
        const f = flatten(current);
        const d = distanceAt(f, pos);
        const ad = anchorDistances(f);
        const GUARD = 400;
        let q = current;
        if (d + GUARD < ad[pos.seg + 1] - 50) q = splitAtDistance(q, d + GUARD).plan;
        if (d - GUARD > ad[pos.seg] + 50) q = splitAtDistance(q, d - GUARD).plan;
        ({ plan: split, anchor } = splitAtDistance(q, d));
      } else {
        ({ plan: split, anchor } = splitAt(current, pos));
      }
      commit(await moveAnchorOn(split, anchor, P));
      setNotice(null);
    });
  }, [run, commit, moveAnchorOn]);

  const deleteAnchor = useCallback((i) => {
    setSelectedAnchor(null);
    run(async () => {
      const p = planRef.current;
      const n = p.anchors.length;
      if (n === 1) { commit(emptyPlan()); return; }
      if (i === 0) { commit(trimStart(p, 1)); return; }
      if (i === n - 1) { commit(trimEnd(p, n - 2)); return; }
      const c = await route([withHeading(p.anchors[i - 1], headingInto(p, i - 1)), withHeading(p.anchors[i + 1], headingOutOf(p, i + 1))]);
      commit(replaceRange(p, i - 1, i + 1, [p.anchors[i - 1], p.anchors[i + 1]], [{ mode: segMode(), coords: c }]));
    });
  }, [run, commit, route]);

  // ---- Toques en el mapa ------------------------------------------------------
  const onMapTap = useCallback((lngLat) => {
    setSelectedAnchor(null);
    if (returnVia) {
      setReturnVia(false);
      run(async () => {
        const p = planRef.current;
        const last = p.anchors[p.anchors.length - 1];
        const c1 = await route([last, lngLat]);
        const c2 = await route([anchorOf(c1[c1.length - 1]), p.anchors[0]]);
        commit(appendSegment(appendSegment(p, c1, segMode()), c2, segMode()));
      });
      return;
    }
    if (replotRef.current) {
      run(async () => {
        const r = replotRef.current;
        if (!r) return;
        // El primer tramo sale de la ruta en su mismo sentido.
        const last = r.draft.anchors[r.draft.anchors.length - 1];
        const from = r.draft.segments.length ? last : withHeading(last, headingInto(r.base, r.ia));
        try {
          const c = await route([from, lngLat]);
          setReplot((cur) => cur && ({ ...cur, draft: appendSegment(cur.draft, c, segMode()) }));
        } catch (error) { showError(error); }
      });
      return;
    }
    addPoint(lngLat);
  }, [returnVia, run, route, commit, addPoint, showError]);

  const onRouteTap = useCallback((pos) => {
    if (pick) {
      const d = distanceAt(flatten(planRef.current), pos);
      const picks = [...pick.picks, d];
      if (picks.length < pick.need) { setPick({ ...pick, picks }); return; }
      setPick(null);
      runPickTool(pick.tool, picks);
      return;
    }
    if (editMode === 'reshape') {
      const { plan: split, anchor } = splitAt(planRef.current, pos);
      commit(split);
      setSelectedAnchor(anchor);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, editMode, commit]);

  const onAnchorTap = useCallback((i) => {
    const p = planRef.current;
    // Trazando: tocar la salida cierra el circuito.
    if (editMode === 'plot' && i === 0 && p.anchors.length > 2 && !replotRef.current) { addPoint(p.anchors[0]); return; }
    setSelectedAnchor((cur) => (cur === i ? null : i));
  }, [editMode, addPoint]);

  // ---- Herramientas que piden elegir puntos de la ruta --------------------------
  const runPickTool = (tool, picks) => {
    const [d1, d2] = picks;
    if (tool === 'measure') { setMeasure({ fromM: Math.min(d1, d2), toM: Math.max(d1, d2) }); return; }
    if (tool === 'trimStart' || tool === 'trimEnd' || tool === 'moveStart') {
      const { plan: split, anchor } = splitAtDistance(planRef.current, d1);
      if (tool === 'trimStart') commit(trimStart(split, anchor));
      else if (tool === 'trimEnd') commit(trimEnd(split, anchor));
      else commit(rotateStart(split, anchor));
      return;
    }
    if (Math.abs(d1 - d2) < 5) { setNotice({ tone: 'error', text: L('Elige dos puntos distintos de la ruta.', 'Pick two different points on the route.') }); return; }
    const { plan: split, ia, ib } = splitBetween(planRef.current, d1, d2);
    if (tool === 'replot') {
      setReplot({ base: split, ia, ib, draft: startPlan(split.anchors[ia]) });
      setNotice(null);
      return;
    }
    if (tool === 'deleteSection') {
      run(async () => {
        const c = await route([withHeading(split.anchors[ia], headingInto(split, ia)), withHeading(split.anchors[ib], headingOutOf(split, ib))]);
        commit(replaceRange(split, ia, ib, [split.anchors[ia], split.anchors[ib]], [{ mode: segMode(), coords: c }]));
      });
      return;
    }
    if (tool === 'repeatLoop') {
      run(async () => {
        const A = split.anchors[ia], B = split.anchors[ib];
        const connector = meters(A, B) > 30 ? { mode: segMode(), coords: await route([withHeading(B, headingInto(split, ib)), withHeading(A, headingOutOf(split, ia))]) } : null;
        commit(duplicateSection(split, ia, ib, connector));
      });
    }
  };

  const finishReplot = () => {
    const r = replotRef.current;
    if (!r) return;
    run(async () => {
      const last = r.draft.anchors[r.draft.anchors.length - 1];
      const from = r.draft.segments.length ? last : withHeading(last, headingInto(r.base, r.ia));
      const to = r.base.anchors[r.ib];
      // Vuelve a la ruta en su mismo sentido, sin vueltas por calles anexas.
      const c = await route([from, withHeading(to, headingOutOf(r.base, r.ib))]);
      const draft = appendSegment(r.draft, c, segMode());
      const anchors = [...draft.anchors.slice(0, -1), to];
      commit(replaceRange(r.base, r.ia, r.ib, anchors, draft.segments));
      setReplot(null);
    });
  };
  const undoReplotPoint = () => setReplot((r) => (r && r.draft.segments.length ? { ...r, draft: trimEnd(r.draft, r.draft.anchors.length - 2) } : r));

  // ---- Herramientas directas -----------------------------------------------------
  const exportGpx = async () => {
    const name = track?.name || L('Ruta Track4Race', 'Track4Race route');
    const gpx = buildGpx(name, flat.coords);
    const fileName = `${name.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim() || 'ruta'}.gpx`;
    const blob = new Blob([gpx], { type: 'application/gpx+xml' });
    try {
      const file = new File([blob], fileName, { type: 'application/gpx+xml' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
    } catch (error) { if (error?.name === 'AbortError') return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const onTool = (tool, arg) => {
    setPanel(null);
    cancelModes();
    const p = planRef.current;
    if (PICK_TOOLS[tool]) {
      if (tool === 'moveStart' && !isClosed(p)) { setNotice({ tone: 'error', text: L('Solo en rutas circulares: usa antes «Volver al inicio».', 'Circular routes only: use “Back to start” first.') }); return; }
      setPick({ tool, need: PICK_TOOLS[tool], picks: [] });
      return;
    }
    switch (tool) {
      case 'reshape': setEditMode('reshape'); break;
      case 'backToStart':
        run(async () => { const q = planRef.current; commit(appendSegment(q, await route([q.anchors[q.anchors.length - 1], q.anchors[0]]), segMode())); });
        break;
      case 'outAndBack': commit(outAndBack(p)); break;
      case 'returnVia': setReturnVia(true); break;
      case 'reverse': commit(reversePlan(p)); break;
      case 'repeatRoute':
        run(async () => {
          let q = planRef.current;
          if (!isClosed(q)) q = appendSegment(q, await route([q.anchors[q.anchors.length - 1], q.anchors[0]]), segMode());
          commit(repeatRoute(q, arg || 1));
        });
        break;
      case 'backKm': {
        const keep = totalM - (Number(arg) || 0) * 1000;
        if (keep <= 0) { commit(trimEnd(p, 0)); break; }
        const { plan: split, anchor } = splitAtDistance(p, keep);
        commit(trimEnd(split, anchor));
        break;
      }
      case 'snap': {
        const targets = p.segments.map((s, i) => (s.mode === 'fixed' || s.mode === 'straight' ? i : -1)).filter((i) => i >= 0);
        if (!targets.length) { setNotice({ tone: 'info', text: L('La ruta ya sigue las calles del mapa.', 'The route already follows the roads.') }); break; }
        run(async () => {
          let q = planRef.current;
          for (const i of targets) {
            if (q.segments[i]?.coords.length > 1) q = setSegmentCoords(q, i, await snapCoords(q.segments[i].coords, autoPlotRef.current), 'fixed');
          }
          commit(q);
          setNotice({ tone: 'info', text: L('Ruta ajustada al mapa.', 'Route snapped to the map.') });
        });
        break;
      }
      case 'reduce': {
        const before = pointCount(p);
        const next = simplifyPlan(p, 3);
        commit(next);
        setNotice({ tone: 'info', text: L(`Puntos: ${before} → ${pointCount(next)}`, `Points: ${before} → ${pointCount(next)}`) });
        break;
      }
      case 'combine': setPanel('combine'); break;
      case 'trace': setPanel('trace'); break;
      case 'clearTrace': setTrace(null); break;
      case 'exportGpx': exportGpx(); break;
      case 'clear': if (window.confirm(L('¿Borrar toda la ruta del mapa?', 'Clear the whole route?'))) commit(emptyPlan()); break;
      default: break;
    }
  };

  const onPickedRoute = (kind, routeData) => {
    setPanel(null);
    const other = planFromTrack(routeData.waypoints);
    const otherFlat = flatten(other);
    if (!otherFlat.coords.length) return;
    if (kind === 'trace') {
      setTrace({ name: routeData.name, coords: otherFlat.coords });
      fitTo(otherFlat.coords);
      return;
    }
    run(async () => {
      let q = planRef.current;
      if (isEmpty(q)) { commit(other); fitTo(otherFlat.coords); return; }
      const last = q.anchors[q.anchors.length - 1];
      const first = other.anchors[0];
      if (meters(last, first) > 30) q = appendSegment(q, await route([last, first]), segMode());
      commit({ anchors: [...q.anchors, ...other.anchors.slice(1)], segments: [...q.segments, ...other.segments] });
    });
  };

  // ---- Guardar ----------------------------------------------------------------
  const save = async ({ name, description, asNew }) => {
    const p = planRef.current;
    if (!p.segments.length) { setNotice({ tone: 'error', text: L('La ruta necesita al menos dos puntos.', 'The route needs at least two points.') }); return; }
    setSaving(true);
    try {
      const f = flatten(p);
      const coords = fillElevationGaps(f.coords, f.dist);
      const data = trackDataFromPoints(coords.map(([lng, lat, ele]) => ({ lat, lng, elevation: ele })));
      const payload = { name, description, gpx_data: buildGpx(name, coords, { description }), ...data, route_plan: toRoutePlan(p, f) };
      let savedId = track?.id;
      if (track?.id && !asNew) {
        await GpxTrack.update(track.id, payload);
      } else {
        const created = await GpxTrack.create({ ...payload, is_active: false, allowed_user_emails: [] });
        savedId = created.id;
        setTrack({ id: created.id, name, description, created_by: created.created_by });
        skipReloadRef.current = created.id;
        navigate(`/RoutePlanner?routeId=${created.id}`, { replace: true });
      }
      if (track?.id && !asNew) setTrack((t) => ({ ...t, name, description }));
      try {
        localStorage.removeItem('mirat_routes_cache');
        localStorage.removeItem('mirat_static_cache');
        localStorage.removeItem(draftKey(routeId));
        localStorage.removeItem(draftKey(savedId));
      } catch { /* sin almacenamiento */ }
      savedPlanRef.current = p;
      setHistoryTick((t) => t + 1);
      setSaveOpen(false);
      setNotice({ tone: 'success', text: L('Ruta guardada.', 'Route saved.') });
    } catch (error) {
      setNotice({ tone: 'error', text: `${L('No se pudo guardar', 'Could not save')}: ${error?.message || ''}` });
    } finally {
      setSaving(false);
    }
  };

  const goBack = () => {
    if (dirty && hasRoute && !window.confirm(L('Hay cambios sin guardar. ¿Salir igualmente? (queda un borrador)', 'There are unsaved changes. Leave anyway? (a draft is kept)'))) return;
    navigate('/Routes');
  };

  // ---- Buscar y ubicarme ----------------------------------------------------------
  const doSearch = async (e) => {
    e?.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchResults('loading');
    try { setSearchResults(await searchPlaces(searchQuery.trim(), en ? 'en' : 'es')); } catch { setSearchResults([]); }
  };
  const locate = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((p) => {
      const pos = { lng: p.coords.longitude, lat: p.coords.latitude };
      setUserPosition(pos);
      mapRef.current?.flyTo(pos.lng, pos.lat, 14);
    }, () => setNotice({ tone: 'error', text: L('No se pudo obtener tu posición.', 'Could not get your location.') }), { enableHighAccuracy: true, timeout: 10000 });
  };

  // Ruta nueva sin vista guardada: centrar en la posición del usuario.
  useEffect(() => {
    if (routeId || initialView || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((p) => {
      const pos = { lng: p.coords.longitude, lat: p.coords.latitude };
      setUserPosition(pos);
      mapRef.current?.flyTo(pos.lng, pos.lat, 13);
    }, () => {}, { timeout: 8000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Atajos de teclado (iPad con teclado / web).
  useEffect(() => {
    const onKey = (e) => {
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (e.key === 'Escape') { cancelModes(); setPanel(null); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnchor !== null) { e.preventDefault(); deleteAnchor(selectedAnchor); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, cancelModes, selectedAnchor, deleteAnchor]);

  // ---- Interfaz ---------------------------------------------------------------------
  const pickText = pick && {
    measure: [L('Toca el inicio del tramo a medir', 'Tap the start of the section'), L('Toca el final del tramo', 'Tap the end of the section')],
    deleteSection: [L('Toca el inicio del tramo a borrar', 'Tap the start of the section to delete'), L('Toca el final del tramo a borrar', 'Tap the end of the section to delete')],
    replot: [L('Toca el inicio del tramo a retrazar', 'Tap the start of the section to replot'), L('Toca el final del tramo a retrazar', 'Tap the end of the section to replot')],
    repeatLoop: [L('Toca el inicio del bucle', 'Tap the start of the loop'), L('Toca el final del bucle', 'Tap the end of the loop')],
    trimStart: [L('Toca dónde debe empezar la ruta', 'Tap where the route should start')],
    trimEnd: [L('Toca dónde debe terminar la ruta', 'Tap where the route should end')],
    moveStart: [L('Toca la nueva salida/meta del circuito', 'Tap the new start/finish of the loop')],
  }[pick.tool][pick.picks.length];

  const hist = historyRef.current;
  const AutoIcon = AUTOPLOT_MODES.find((m) => m.id === autoPlot.mode)?.icon || PenLine;

  if (user && !canCreate && !canUpdate && !loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F3F5F8] p-6 text-center">
        <p className="text-slate-700">{L('No tienes permiso para crear o editar rutas.', 'You are not allowed to create or edit routes.')}</p>
        <button type="button" onClick={() => navigate('/Routes')} className="rounded-xl bg-[#0F3D7A] px-4 py-2 text-sm font-semibold text-white">{L('Volver a rutas', 'Back to routes')}</button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 flex flex-col bg-[#F3F5F8]" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      {/* Barra superior */}
      <header className="z-40 flex h-14 shrink-0 items-center gap-1.5 border-b border-[#E3E7ED] bg-white px-2 sm:gap-2 sm:px-3" style={{ paddingLeft: 'max(0.5rem, env(safe-area-inset-left, 0px))', paddingRight: 'max(0.5rem, env(safe-area-inset-right, 0px))' }}>
        <button type="button" onClick={goBack} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#0F3D7A] hover:bg-[#F3F5F8]" aria-label={L('Volver', 'Back')}><ArrowLeft className="h-5 w-5" /></button>
        <img src="/track4race.png" alt="Track4Race" className="hidden h-9 w-auto object-contain md:block" />
        <button type="button" onClick={() => setSaveOpen(true)} className="min-w-0 flex-1 text-left">
          <div className="truncate text-sm font-bold text-[#111827]">{track?.name || L('Nueva ruta', 'New route')}{dirty && hasRoute ? ' •' : ''}</div>
          <div className="truncate text-xs tabular-nums text-[#5B6474]">{fmtKm(totalM)} · ↑ {Math.round(stats.gain)} m · ↓ {Math.round(stats.loss)} m</div>
        </button>
        <button type="button" onClick={undo} disabled={!hist.past.length || busy || Boolean(replot)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#0F3D7A] hover:bg-[#F3F5F8] disabled:opacity-30" aria-label={L('Deshacer', 'Undo')} title={L('Deshacer', 'Undo')}><Undo2 className="h-5 w-5" /></button>
        <button type="button" onClick={redo} disabled={!hist.future.length || busy || Boolean(replot)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#0F3D7A] hover:bg-[#F3F5F8] disabled:opacity-30" aria-label={L('Rehacer', 'Redo')} title={L('Rehacer', 'Redo')}><Redo2 className="h-5 w-5" /></button>
        <button type="button" onClick={() => setSaveOpen(true)} disabled={!hasRoute || busy} className="flex h-10 shrink-0 items-center gap-2 rounded-xl bg-[#0F3D7A] px-3 text-sm font-semibold text-white hover:bg-[#0B2F5E] disabled:opacity-40">
          <Save className="h-4 w-4" /><span className="hidden sm:inline">{L('Guardar', 'Save')}</span>
        </button>
      </header>

      {/* Mapa */}
      <div className="relative min-h-0 flex-1">
        <PlannerMap
          ref={mapRef}
          plan={displayPlan}
          flat={flat}
          interaction={interaction}
          busy={busy}
          highlight={measure}
          dim={dim}
          draftCoords={draftCoords}
          traceCoords={trace?.coords}
          hoverDistance={hoverDistance ?? (pick?.picks.length ? pick.picks[0] : null)}
          markers={markers}
          showKm={showKm}
          showArrows={showArrows}
          mapStyle={mapStyle}
          selectedAnchor={selectedAnchor}
          userPosition={userPosition}
          initialView={initialView}
          fitRequest={fitRequest}
          onViewChange={(v) => writeJson(VIEW_KEY, v)}
          onMapTap={onMapTap}
          onRouteTap={onRouteTap}
          onRouteMiss={() => setNotice({ tone: 'info', text: L('Toca justo encima de la ruta.', 'Tap right on the route.') })}
          onAnchorTap={onAnchorTap}
          onAnchorDrag={onAnchorDrag}
          onLineDrag={onLineDrag}
        />

        {/* Buscar */}
        <div className="absolute left-2 top-2 z-20 flex max-w-[calc(100%-4.5rem)] flex-col gap-2 sm:left-3 sm:top-3">
          {searchOpen ? (
            <div className="w-[min(360px,calc(100vw-5rem))] rounded-2xl border border-[#E3E7ED] bg-white shadow-lg">
              <form onSubmit={doSearch} className="flex h-11 items-center gap-2 px-3">
                <Search className="h-4 w-4 shrink-0 text-[#5B6474]" />
                <input autoFocus value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={L('Buscar lugar…', 'Search place…')} className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" />
                <button type="button" onClick={() => { setSearchOpen(false); setSearchResults(null); }} className="p-1 text-slate-500" aria-label="Cerrar"><X className="h-4 w-4" /></button>
              </form>
              {searchResults === 'loading' && <div className="flex justify-center border-t border-[#EEF1F5] py-3"><Loader2 className="h-4 w-4 animate-spin text-[#0F3D7A]" /></div>}
              {Array.isArray(searchResults) && (
                <div className="max-h-64 overflow-y-auto border-t border-[#EEF1F5]">
                  {searchResults.length === 0 && <p className="px-3 py-2 text-xs text-[#5B6474]">{L('Sin resultados', 'No results')}</p>}
                  {searchResults.map((r) => (
                    <button key={`${r.lat},${r.lng}`} type="button" onClick={() => {
                      if (r.bbox?.length === 4) mapRef.current?.fitBbox(r.bbox[0], r.bbox[1], r.bbox[2], r.bbox[3]); else mapRef.current?.flyTo(r.lng, r.lat, 14);
                      setSearchOpen(false); setSearchResults(null);
                    }} className="block w-full px-3 py-2 text-left text-xs text-[#111827] hover:bg-[#F3F5F8]">{r.name}</button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <button type="button" onClick={() => setSearchOpen(true)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E3E7ED] bg-white text-[#0F3D7A] shadow-md" aria-label={L('Buscar lugar', 'Search place')}><Search className="h-5 w-5" /></button>
          )}
        </div>

        {/* Controles del mapa */}
        <div className="absolute right-2 top-2 z-20 flex flex-col gap-2 sm:right-3 sm:top-3">
          <button type="button" onClick={locate} className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E3E7ED] bg-white text-[#0F3D7A] shadow-md" aria-label={L('Mi posición', 'My location')}><LocateFixed className="h-5 w-5" /></button>
          <button type="button" onClick={() => setMapStyle((s) => (s === 'streets' ? 'satellite' : 'streets'))} className={`flex h-11 w-11 items-center justify-center rounded-xl border shadow-md ${mapStyle === 'satellite' ? 'border-[#0F3D7A] bg-[#0F3D7A] text-white' : 'border-[#E3E7ED] bg-white text-[#0F3D7A]'}`} aria-label={L('Satélite', 'Satellite')} title={mapStyle === 'satellite' ? L('Calles', 'Streets') : L('Satélite', 'Satellite')}><Layers className="h-5 w-5" /></button>
          <PlannerViewControls getMap={() => mapRef.current?.map()} onOpen={setStreetView} L={L} />
        </div>

        {/* Street View: se abre al soltar el muñeco en cualquier punto del mapa */}
        <StreetViewWindow position={streetView} onClose={() => setStreetView(null)} L={L} />

        {/* Avisos e instrucciones */}
        <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex flex-col items-center gap-2 px-3 sm:top-3">
          {loading && <Banner tone="info"><Loader2 className="h-4 w-4 animate-spin" />{L('Cargando ruta…', 'Loading route…')}</Banner>}
          {loadError && <Banner tone="error">{loadError}</Banner>}
          {draftOffer && (
            <Banner tone="info">
              <span>{L('Hay un borrador sin guardar de esta ruta.', 'There is an unsaved draft of this route.')}</span>
              <button type="button" className="font-semibold underline" onClick={() => { commit(draftOffer.plan); setDraftOffer(null); fitTo(flatten(draftOffer.plan).coords); }}>{L('Recuperar', 'Restore')}</button>
              <button type="button" className="font-semibold underline" onClick={() => { try { localStorage.removeItem(draftKey(routeId)); } catch { /* */ } setDraftOffer(null); }}>{L('Descartar', 'Discard')}</button>
            </Banner>
          )}
          {pickText && (
            <Banner tone="action">
              <span>{pickText}</span>
              <button type="button" className="font-semibold underline" onClick={() => setPick(null)}>{L('Cancelar', 'Cancel')}</button>
            </Banner>
          )}
          {returnVia && (
            <Banner tone="action">
              <span>{L('Toca el punto por el que quieres volver a la salida', 'Tap the point to return to the start through')}</span>
              <button type="button" className="font-semibold underline" onClick={() => setReturnVia(false)}>{L('Cancelar', 'Cancel')}</button>
            </Banner>
          )}
          {replot && (
            <Banner tone="action">
              <span>{L('Retrazar: toca el mapa para trazar el tramo nuevo', 'Replot: tap the map to plot the new section')}</span>
              <button type="button" className="font-semibold underline disabled:opacity-40" disabled={!replot.draft.segments.length} onClick={undoReplotPoint}>{L('Deshacer', 'Undo')}</button>
              <button type="button" className="font-semibold underline" onClick={finishReplot}>{L('Terminar', 'Finish')}</button>
              <button type="button" className="font-semibold underline" onClick={() => setReplot(null)}>{L('Cancelar', 'Cancel')}</button>
            </Banner>
          )}
          {measureStats && (
            <Banner tone="success">
              <span className="tabular-nums">{L('Tramo', 'Section')}: <b>{fmtKm(measureStats.distanceM)}</b> · ↑ {Math.round(measureStats.gain)} m · ↓ {Math.round(measureStats.loss)} m · {L('km', 'km')} {(measure.fromM / 1000).toFixed(2)}–{(measure.toM / 1000).toFixed(2)}</span>
              <button type="button" className="font-semibold underline" onClick={() => setMeasure(null)}>{L('Cerrar', 'Close')}</button>
            </Banner>
          )}
          {notice && (
            <Banner tone={notice.tone}>
              <span>{notice.text}</span>
              {notice.action && <button type="button" className="font-semibold underline" onClick={notice.action.run}>{notice.action.label}</button>}
              <button type="button" onClick={() => setNotice(null)} aria-label="Cerrar"><X className="h-4 w-4" /></button>
            </Banner>
          )}
          {!hasRoute && !loading && isEmpty(plan) && !notice && (
            <Banner tone="info">{L('Toca el mapa para poner la salida y sigue tocando para añadir puntos.', 'Tap the map to set the start, then keep tapping to add points.')}</Banner>
          )}
        </div>

        {/* Acciones del ancla seleccionada */}
        {selectedAnchor !== null && plan.anchors[selectedAnchor] && !replot && (
          <div className="absolute inset-x-0 bottom-20 z-20 flex justify-center px-3">
            <div className="flex items-center gap-2 rounded-2xl border border-[#E3E7ED] bg-white p-1.5 shadow-lg">
              <span className="px-2 text-xs font-semibold text-[#5B6474]">{selectedAnchor === 0 ? L('Salida', 'Start') : selectedAnchor === plan.anchors.length - 1 ? L('Meta', 'Finish') : L('Punto', 'Point')} · {L('arrástralo para moverlo', 'drag to move')}</span>
              <button type="button" onClick={() => deleteAnchor(selectedAnchor)} className="flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-600"><Trash2 className="h-4 w-4" />{L('Eliminar', 'Delete')}</button>
              <button type="button" onClick={() => setSelectedAnchor(null)} className="rounded-xl p-2 text-slate-500 hover:bg-[#F3F5F8]" aria-label="Cerrar"><X className="h-4 w-4" /></button>
            </div>
          </div>
        )}

        {/* Barra de edición */}
        <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center px-2" style={{ paddingLeft: 'env(safe-area-inset-left, 0px)', paddingRight: 'env(safe-area-inset-right, 0px)' }}>
          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-[#E3E7ED] bg-white p-1.5 shadow-lg">
            <div className="flex shrink-0 gap-1 rounded-xl bg-[#E9ECF1] p-[3px]">
              <button type="button" onClick={() => { cancelModes(); setEditMode('plot'); }} className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-sm font-semibold ${editMode === 'plot' ? 'bg-white text-[#0F3D7A] shadow-sm' : 'text-[#5B6474]'}`}><PenLine className="h-4 w-4" />{L('Trazar', 'Plot')}</button>
              <button type="button" onClick={() => { cancelModes(); setEditMode('reshape'); }} disabled={!hasRoute} className={`flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${editMode === 'reshape' ? 'bg-white text-[#0F3D7A] shadow-sm' : 'text-[#5B6474]'}`}><Move className="h-4 w-4" />{L('Remodelar', 'Reshape')}</button>
            </div>
            <button type="button" onClick={() => setPanel(panel === 'autoplot' ? null : 'autoplot')} className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold ${panel === 'autoplot' ? 'bg-[#0F3D7A] text-white' : 'text-[#0F3D7A] hover:bg-[#F3F5F8]'}`} title="Auto-Plot">
              <AutoIcon className="h-4 w-4" /><span className="hidden sm:inline">{modeLabel}</span>{autoPlot.ignoreOneways && autoPlot.mode !== 'foot' && autoPlot.mode !== 'straight' && <span className="rounded bg-amber-100 px-1 text-[10px] text-amber-800">⇄</span>}
            </button>
            <button type="button" onClick={() => setPanel(panel === 'tools' ? null : 'tools')} className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold ${panel === 'tools' ? 'bg-[#0F3D7A] text-white' : 'text-[#0F3D7A] hover:bg-[#F3F5F8]'}`}>
              <Wrench className="h-4 w-4" /><span className="hidden sm:inline">{L('Herramientas', 'Tools')}</span>
            </button>
            {busy && <Loader2 className="mx-1 h-5 w-5 shrink-0 animate-spin text-[#0F3D7A]" aria-label={L('Calculando', 'Calculating')} />}
          </div>
        </div>

        {panel === 'autoplot' && <AutoPlotPanel en={en} value={autoPlot} onChange={setAutoPlot} onClose={() => setPanel(null)} />}
        {panel === 'tools' && (
          <ToolsPanel en={en} hasRoute={hasRoute} closed={closed} onTool={onTool} onClose={() => setPanel(null)}
            showKm={showKm} showArrows={showArrows} onToggleKm={setShowKm} onToggleArrows={setShowArrows} hasTrace={Boolean(trace)} />
        )}
        {(panel === 'combine' || panel === 'trace') && (
          <RoutePickerPanel en={en} user={user} excludeId={track?.id} title={panel === 'combine' ? L('Combinar con otra ruta', 'Combine with route') : L('Calcar otra ruta', 'Trace a route')}
            onPick={(r) => onPickedRoute(panel, r)} onClose={() => setPanel(null)} />
        )}
      </div>

      {/* Perfil de elevación */}
      <section className="z-30 shrink-0 border-t border-[#E3E7ED] bg-white" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <button type="button" onClick={() => setShowProfile((v) => !v)} className="flex w-full items-center gap-3 px-3 py-1.5 text-left text-xs text-[#5B6474]">
          <span className="font-semibold text-[#111827]">{L('Perfil', 'Profile')}</span>
          <span className="tabular-nums">{fmtKm(totalM)}</span>
          <span className="tabular-nums">↑ {Math.round(stats.gain)} m</span>
          {stats.max !== null && <span className="hidden tabular-nums sm:inline">{L('Máx', 'Max')} {Math.round(stats.max)} m · {L('Mín', 'Min')} {Math.round(stats.min)} m</span>}
          <span className="ml-auto">{showProfile ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}</span>
        </button>
        {showProfile && (
          <div className="px-1 pb-1">
            <PlannerProfile flat={flat} highlight={measure} dim={dim} onHover={setHoverDistance} en={en} />
          </div>
        )}
      </section>

      {saveOpen && (
        <SaveDialog en={en} initialName={track?.name || ''} initialDescription={track?.description || ''} isExisting={Boolean(track?.id)} canUpdate={canUpdate}
          saving={saving} onSave={save} onClose={() => setSaveOpen(false)} />
      )}
    </div>
  );
}

function Banner({ tone = 'info', children }) {
  const styles = {
    info: 'bg-white text-[#111827] border-[#E3E7ED]',
    action: 'bg-[#0F3D7A] text-white border-[#0F3D7A]',
    success: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    error: 'bg-red-50 text-red-800 border-red-200',
  }[tone] || '';
  return <div className={`pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-sm shadow-md ${styles}`}>{children}</div>;
}
