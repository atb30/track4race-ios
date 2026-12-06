import { useEffect, useMemo, useRef, useState } from "react";
import { buildGrid, fetchRainForecast, renderFrame, wetSegments, DEFAULT_STEPS } from "./rainForecast.mjs";

const REFRESH_MS = 30 * 60 * 1000;
const IMAGE_SIZE = 256;

function frameToDataUrl(forecast, step) {
  const canvas = document.createElement("canvas");
  canvas.width = IMAGE_SIZE;
  canvas.height = IMAGE_SIZE;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(IMAGE_SIZE, IMAGE_SIZE);
  image.data.set(renderFrame(forecast, step, IMAGE_SIZE, IMAGE_SIZE));
  ctx.putImageData(image, 0, 0);
  // Bordes de las zonas de lluvia más suaves, como en las apps de radar.
  const soft = document.createElement("canvas");
  soft.width = IMAGE_SIZE;
  soft.height = IMAGE_SIZE;
  const softCtx = soft.getContext("2d");
  softCtx.filter = "blur(2px)";
  softCtx.drawImage(canvas, 0, 0);
  return soft.toDataURL("image/png");
}

// Previsión de lluvia (Open-Meteo) para la zona del recorrido: franjas de 30
// minutos para las próximas 2 horas, imágenes para el mapa y tramos mojados.
export function useRainForecast(waypoints, enabled) {
  const [state, setState] = useState({ status: "idle", forecast: null, frames: [], wet: [], error: null });
  const routeKey = useMemo(() => {
    if (!waypoints?.length) return null;
    const a = waypoints[0], b = waypoints[waypoints.length - 1];
    return `${waypoints.length}:${a.lat.toFixed(4)},${a.lng.toFixed(4)}:${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
  }, [waypoints]);
  const lastKeyRef = useRef(null);

  useEffect(() => {
    if (!enabled || !routeKey) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    let timer = null;

    const load = async () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setState((s) => ({ ...s, status: s.forecast ? "stale" : "offline" }));
        return;
      }
      setState((s) => ({ ...s, status: s.forecast && lastKeyRef.current === routeKey ? "refreshing" : "loading", error: null }));
      try {
        const grid = buildGrid(waypoints);
        const forecast = await fetchRainForecast(grid, { steps: DEFAULT_STEPS, signal: controller.signal });
        if (cancelled) return;
        const frames = Array.from({ length: forecast.steps }, (_, step) => frameToDataUrl(forecast, step));
        lastKeyRef.current = routeKey;
        setState({ status: "ready", forecast, frames, wet: wetSegments(forecast, waypoints), error: null });
      } catch (error) {
        if (cancelled || error?.name === "AbortError") return;
        console.warn("Previsión de lluvia no disponible:", error?.message || error);
        setState((s) => ({ ...s, status: s.forecast ? "stale" : "error", error: error?.message || String(error) }));
      }
    };

    // Si ya hay una previsión reciente de esta ruta, no repetir la descarga.
    const current = state.forecast && lastKeyRef.current === routeKey ? state.forecast : null;
    const age = current ? Date.now() - current.fetchedAt : Infinity;
    if (age >= REFRESH_MS) load();
    timer = window.setTimeout(function tick() { load(); timer = window.setTimeout(tick, REFRESH_MS); }, age >= REFRESH_MS ? REFRESH_MS : Math.max(1000, REFRESH_MS - age));
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, routeKey]);

  return state;
}
