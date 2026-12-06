import { useEffect, useMemo, useRef, useState } from "react";
import { fetchWindAlongRoute, routeWindPieces, samplePoints, windAhead, windAtPoints } from "./windAlongRoute.mjs";

const REFRESH_MS = 20 * 60 * 1000;

function kmOnRoute(waypoints, position) {
  if (!position || !waypoints?.length) return null;
  const meters = Number(position.distance);
  if (Number.isFinite(meters) && meters > 0) return meters / 1000;
  const lat = Number(position.lat), lng = Number(position.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.54;
  let best = null, bestD = Infinity;
  for (const w of waypoints) {
    const d = Math.hypot((w.lng - lng) * kx, (w.lat - lat) * ky);
    if (d < bestD) { bestD = d; best = w; }
  }
  return best && bestD <= 0.3 ? best.distance : null;
}

// Viento a lo largo de la ruta (Open-Meteo) a la hora de paso estimada, y
// cómo le da al corredor en cada tramo. Si no hay conexión o falla, usa el
// viento del parte general (`fallbackWind`) para toda la ruta.
export function useWindAlongRoute(waypoints, enabled, { position, speedKmh, fallbackWind } = {}) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState("idle");
  const routeKey = useMemo(() => {
    if (!waypoints?.length) return null;
    const a = waypoints[0], b = waypoints[waypoints.length - 1];
    return `${waypoints.length}:${a.lat.toFixed(4)},${a.lng.toFixed(4)}:${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
  }, [waypoints]);
  const keyRef = useRef(null);

  useEffect(() => {
    if (!enabled || !routeKey) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    const load = async () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) { setStatus("offline"); return; }
      setStatus((s) => (s === "ready" ? "refreshing" : "loading"));
      try {
        const result = await fetchWindAlongRoute(samplePoints(waypoints), { signal: controller.signal });
        if (cancelled) return;
        keyRef.current = routeKey;
        setData(result);
        setStatus("ready");
      } catch (error) {
        if (cancelled || error?.name === "AbortError") return;
        console.warn("Viento a lo largo de la ruta no disponible:", error?.message || error);
        setStatus("error");
      }
    };
    const fresh = data && keyRef.current === routeKey && Date.now() - data.fetchedAt < REFRESH_MS;
    if (!fresh) load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { cancelled = true; controller.abort(); window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, routeKey]);

  const currentKm = useMemo(() => kmOnRoute(waypoints, position), [waypoints, position?.lat, position?.lng, position?.distance]);
  // Redondeos para no recalcular con cada lectura del GPS.
  const kmKey = currentKm == null ? null : Math.round(currentKm * 4) / 4;
  const speedKey = Number.isFinite(Number(speedKmh)) ? Math.round(Number(speedKmh) / 5) * 5 : null;
  const minuteKey = Math.floor(Date.now() / 300000);

  return useMemo(() => {
    if (!enabled || !waypoints?.length) return { status, samples: [], pieces: [], ahead: null, currentKm, source: null };
    let samples = [];
    let source = null;
    const usable = data && keyRef.current === routeKey;
    if (usable) {
      samples = windAtPoints(data, { currentKm: kmKey, speedKmh: speedKey });
      source = "route";
    }
    if (!samples.length && Number.isFinite(Number(fallbackWind?.speedKmh)) && Number.isFinite(Number(fallbackWind?.direction))) {
      samples = samplePoints(waypoints, { stepKm: 4, maxPoints: 12 }).map((p) => ({
        ...p, speed: Number(fallbackWind.speedKmh), dir: Number(fallbackWind.direction), gust: Number(fallbackWind.gustKmh) || null, time: Date.now(),
      }));
      source = "general";
    }
    if (!samples.length) return { status, samples, pieces: [], ahead: null, currentKm, source };
    const { pieces, totals } = routeWindPieces(waypoints, samples);
    const ahead = windAhead(waypoints, samples, kmKey ?? 0, 5);
    return { status, samples, pieces, totals, ahead, currentKm: kmKey, source };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, waypoints, data, status, kmKey, speedKey, minuteKey, fallbackWind?.speedKmh, fallbackWind?.direction, routeKey]);
}
