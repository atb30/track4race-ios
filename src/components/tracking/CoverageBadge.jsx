import React, { useEffect, useState } from "react";
import { SignalLow, RefreshCw } from "lucide-react";
import { coverageLabel, coverageStatus } from "@/lib/coverage";

// Aviso «Sin cobertura desde 12:41 · guardando datos» / «Recuperando 240 puntos…».
export default function CoverageBadge({ runner, en, className = "" }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(id); }, []);
  const status = coverageStatus(runner, now);
  if (!status) return null;
  const recovering = status.kind === 'recovering';
  const Icon = recovering ? RefreshCw : SignalLow;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${recovering ? 'bg-[#E3ECF8] text-[#0F3D7A]' : 'bg-[#FFF4E5] text-[#B45309]'} ${className}`}>
      <Icon className={`h-3 w-3 ${recovering ? 'animate-spin' : ''}`} />
      {coverageLabel(status, en)}
    </span>
  );
}
