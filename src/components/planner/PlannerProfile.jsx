import React, { useEffect, useMemo, useRef, useState } from "react";

// Perfil de elevación del planificador. Se actualiza en directo al editar;
// al pasar el dedo/ratón marca el punto en el mapa (onHover con metros).
export default function PlannerProfile({ flat, highlight = null, dim = null, onHover, en = false }) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState(null);
  const height = 118;
  const pad = { l: 38, r: 8, t: 10, b: 20 };

  const hasData = (flat?.coords?.length || 0) > 1;
  useEffect(() => {
    if (!wrapRef.current) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)));
    observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, [hasData]);

  const data = useMemo(() => {
    const coords = flat?.coords || [];
    const dist = flat?.dist || [];
    const total = dist[dist.length - 1] || 0;
    if (coords.length < 2 || total <= 0) return null;
    const n = Math.min(coords.length, Math.max(60, Math.round(width)));
    const samples = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const d = (total * k) / (n - 1);
      while (j < dist.length - 2 && dist[j + 1] < d) j++;
      const t = dist[j + 1] > dist[j] ? (d - dist[j]) / (dist[j + 1] - dist[j]) : 0;
      const e0 = coords[j][2], e1 = coords[j + 1][2];
      const e = Number.isFinite(e0) && Number.isFinite(e1) ? e0 + (e1 - e0) * t : Number.isFinite(e0) ? e0 : e1;
      samples.push({ d, e: Number.isFinite(e) ? e : null });
    }
    const known = samples.filter((s) => s.e !== null).map((s) => s.e);
    if (!known.length) return { total, samples, min: 0, max: 0, noEle: true };
    let min = Math.min(...known), max = Math.max(...known);
    if (max - min < 40) { const mid = (max + min) / 2; min = mid - 20; max = mid + 20; }
    return { total, samples, min, max, noEle: false };
  }, [flat, width]);

  if (!data) {
    return <div ref={wrapRef} className="flex h-[118px] w-full items-center justify-center text-xs text-slate-500">{en ? 'Tap the map to start the route' : 'Toca el mapa para empezar la ruta'}</div>;
  }

  const innerW = width - pad.l - pad.r, innerH = height - pad.t - pad.b;
  const x = (d) => pad.l + (d / data.total) * innerW;
  const y = (e) => pad.t + innerH - ((e - data.min) / (data.max - data.min || 1)) * innerH;
  const pts = data.samples.filter((s) => s.e !== null);
  const line = pts.map((s, i) => `${i ? 'L' : 'M'}${x(s.d).toFixed(1)} ${y(s.e).toFixed(1)}`).join(' ');
  const area = pts.length ? `${line} L${x(pts[pts.length - 1].d).toFixed(1)} ${pad.t + innerH} L${x(pts[0].d).toFixed(1)} ${pad.t + innerH} Z` : '';
  const km = data.total / 1000;
  const step = [0.5, 1, 2, 5, 10, 20, 25, 50, 100].find((s) => km / s <= Math.max(3, innerW / 70)) || 100;
  const ticks = [];
  for (let k = 0; k <= km + 1e-9; k += step) ticks.push(k);

  const pick = (clientX) => {
    const rect = wrapRef.current.getBoundingClientRect();
    const d = Math.max(0, Math.min(data.total, ((clientX - rect.left - pad.l) / innerW) * data.total));
    let i = 0;
    while (i < data.samples.length - 1 && data.samples[i + 1].d < d) i++;
    const s = data.samples[i], next = data.samples[Math.min(i + 1, data.samples.length - 1)];
    const grade = next.d > s.d && s.e !== null && next.e !== null ? ((next.e - s.e) / (next.d - s.d)) * 100 : null;
    setHover({ d, e: s.e, grade });
    onHover?.(d);
  };
  const leave = () => { setHover(null); onHover?.(null); };

  const band = (range, fill) => range ? (
    <rect x={x(Math.min(range.fromM, range.toM))} y={pad.t} width={Math.max(1, x(Math.max(range.fromM, range.toM)) - x(Math.min(range.fromM, range.toM)))} height={innerH} fill={fill} />
  ) : null;

  return (
    <div
      ref={wrapRef}
      className="relative select-none touch-none"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); pick(e.clientX); }}
      onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons) pick(e.clientX); }}
      onPointerUp={(e) => { if (e.pointerType !== 'mouse') leave(); }}
      onPointerLeave={leave}
    >
      <svg width={width} height={height} className="block">
        <defs>
          <linearGradient id="pl-profile-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#1E5BB8" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#1E5BB8" stopOpacity="0.05" />
          </linearGradient>
        </defs>
        {band(dim, 'rgba(148,163,184,0.25)')}
        {band(highlight, 'rgba(16,185,129,0.22)')}
        {[data.min, (data.min + data.max) / 2, data.max].map((e) => (
          <g key={e}>
            <line x1={pad.l} x2={width - pad.r} y1={y(e)} y2={y(e)} stroke="#E3E7ED" strokeWidth="1" />
            <text x={pad.l - 4} y={y(e) + 3} textAnchor="end" fontSize="9" fill="#5B6474">{Math.round(e)}</text>
          </g>
        ))}
        {ticks.map((k) => (
          <text key={k} x={x(k * 1000)} y={height - 5} textAnchor="middle" fontSize="9" fill="#5B6474">{k % 1 ? k.toFixed(1) : k}</text>
        ))}
        {area && <path d={area} fill="url(#pl-profile-fill)" />}
        {line && <path d={line} fill="none" stroke="#1E5BB8" strokeWidth="2" />}
        {data.noEle && <text x={pad.l + innerW / 2} y={pad.t + innerH / 2} textAnchor="middle" fontSize="11" fill="#5B6474">{en ? 'No elevation data' : 'Sin datos de altitud'}</text>}
        {hover && (
          <g>
            <line x1={x(hover.d)} x2={x(hover.d)} y1={pad.t} y2={pad.t + innerH} stroke="#EF4444" strokeWidth="1.5" />
            {hover.e !== null && <circle cx={x(hover.d)} cy={y(hover.e)} r="4" fill="#EF4444" stroke="#fff" strokeWidth="2" />}
          </g>
        )}
      </svg>
      {hover && (
        <div className="pointer-events-none absolute top-1 rounded-md bg-[#0F3D7A] px-2 py-0.5 text-[11px] font-semibold text-white shadow" style={{ left: Math.min(width - 150, Math.max(pad.l, x(hover.d) - 60)) }}>
          {(hover.d / 1000).toFixed(2)} km{hover.e !== null ? ` · ${Math.round(hover.e)} m` : ''}{Number.isFinite(hover.grade) ? ` · ${hover.grade.toFixed(1)}%` : ''}
        </div>
      )}
    </div>
  );
}
