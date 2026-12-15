import React, { useCallback, useEffect, useRef, useState } from "react";
import { Users } from "lucide-react";
import VectorMapView from "@/components/navigation/VectorMapView";
import { PlannerViewControls, StreetViewWindow } from "@/components/planner/PlannerStreetView";

// Mapa pequeño con la posición en vivo de los dispositivos del equipo
// (el mismo mapa que el apartado Seguimiento), para la página «Mi equipo».
const hasPosition = (r) => Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude))
  && (Number(r.latitude) !== 0 || Number(r.longitude) !== 0);

export default function TeamLiveMap({ devices, focus, en, className = 'h-64 sm:h-80 lg:h-96', onRunnerClick, children }) {
  const mapRef = useRef(null);
  const devicesRef = useRef(devices);
  const fittedRef = useRef(false);
  const located = devices.filter(hasPosition);
  const [streetView, setStreetView] = useState(null);
  const L = (es, english) => (en ? english : es);

  const fitAll = useCallback((force = false) => {
    const map = mapRef.current;
    const points = devicesRef.current.filter(hasPosition);
    if (!map || !points.length || (fittedRef.current && !force)) return;
    fittedRef.current = true;
    if (points.length === 1) { map.easeTo({ center: [Number(points[0].longitude), Number(points[0].latitude)], zoom: 13 }); return; }
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const r of points) {
      const lat = Number(r.latitude), lng = Number(r.longitude);
      west = Math.min(west, lng); east = Math.max(east, lng); south = Math.min(south, lat); north = Math.max(north, lat);
    }
    map.fitBounds([[west, south], [east, north]], { padding: 50, maxZoom: 14, duration: 600 });
  }, []);

  useEffect(() => { devicesRef.current = devices; fitAll(); }, [devices, fitAll]);

  // Centrar en un corredor al pulsar su botón en la lista.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus || !hasPosition(focus.device)) return;
    map.easeTo({ center: [Number(focus.device.longitude), Number(focus.device.latitude)], zoom: Math.max(map.getZoom(), 14), duration: 600 });
  }, [focus]);

  return (
    <div className={`relative mb-4 overflow-hidden rounded-2xl border border-[#E3E7ED] bg-[#F7F8FA] ${className}`}>
      <VectorMapView
        runners={devices}
        showDistanceCircles={false}
        profileVisible={false}
        onRunnerClick={onRunnerClick}
        onMapReady={(adapter) => { mapRef.current = adapter?.raw || null; fitAll(); }}
      />
      <button
        type="button"
        onClick={() => fitAll(true)}
        className="absolute left-3 top-3 z-[5] flex h-9 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white/90 px-3 text-sm font-semibold text-[#0F3D7A] shadow-md backdrop-blur"
      >
        <Users className="h-4 w-4" />
        {en ? 'Show all' : 'Ver todos'}
      </button>
      {/* Zoom y muñeco de Street View (se suelta en cualquier calle con imágenes) */}
      <div className="absolute right-3 top-3 z-[6] flex flex-col gap-2">
        <PlannerViewControls getMap={() => mapRef.current} onOpen={setStreetView} L={L} />
      </div>
      <StreetViewWindow position={streetView} onClose={() => setStreetView(null)} L={L} zClass="z-[1005]" />
      {/* Fichas en directo de las corredoras, sobre el mapa */}
      {children}
      {located.length === 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[5] flex justify-center px-3">
          <span className="rounded-xl bg-white/90 px-3 py-1.5 text-xs text-[#5B6474] shadow">
            {en ? 'No device is sending its position right now.' : 'Ahora mismo ningún dispositivo está enviando su posición.'}
          </span>
        </div>
      )}
    </div>
  );
}
