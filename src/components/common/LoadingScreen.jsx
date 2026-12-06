import React from "react";
import { useLanguage } from "@/lib/LanguageContext";

// Pantalla de carga mínima: logo pequeño, una línea de progreso y qué se carga.
export default function LoadingScreen({ message = "Cargando..." }) {
  const { language } = useLanguage();
  const displayMessage = message === 'Cargando...' && language === 'en' ? 'Loading...' : message;
  return (
    <div className="h-screen bg-[#F3F5F8] flex items-center justify-center" role="status" aria-live="polite" aria-busy="true">
      <div className="flex flex-col items-center gap-4">
        <img src="/track4race.png" alt="Track4Race" className="h-14 w-auto object-contain" />
        <div className="t4r-loadbar" aria-hidden="true"><span /></div>
        <p className="text-[13px] font-medium text-[#5B6474]">{displayMessage}</p>
      </div>
    </div>
  );
}
