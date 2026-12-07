import React, { useEffect, useRef, useState } from "react";
import { QrCode, X } from "lucide-react";
import { codeFromText } from "@/lib/raceSession";

// Escanear el QR de una carrera con la cámara. Usa el lector de códigos del
// navegador cuando existe (Chrome, Android). En iPhone/iPad se explica cómo
// hacerlo con la cámara del sistema: el QR abre el enlace de la carrera.
const hasDetector = () => typeof window !== "undefined" && "BarcodeDetector" in window && navigator.mediaDevices?.getUserMedia;

export default function QrScanButton({ onCode, en = false, className = "" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className={`flex h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-[#E3E7ED] bg-white text-sm font-semibold text-[#111827] hover:bg-[#F3F5F8] ${className}`}>
        <QrCode className="h-[18px] w-[18px]" />{en ? "Scan the race QR" : "Escanear QR de la carrera"}
      </button>
      {open && <QrScanner en={en} onClose={() => setOpen(false)} onCode={(c) => { setOpen(false); onCode(c); }} />}
    </>
  );
}

function QrScanner({ onClose, onCode, en }) {
  const videoRef = useRef(null);
  const [error, setError] = useState(hasDetector() ? "" : "unsupported");
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!hasDetector()) return undefined;
    let stream = null; let stop = false; let timer = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stop) return;
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play();
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        const scan = async () => {
          if (stop) return;
          try {
            const codes = await detector.detect(video);
            const found = codes.map((c) => codeFromText(c.rawValue)).find((c) => c.length >= 3);
            if (found) { onCodeRef.current(found); return; }
          } catch { /* fotograma sin código */ }
          timer = setTimeout(scan, 250);
        };
        scan();
      } catch { setError("camera"); }
    })();
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  return (
    <div className="fixed inset-0 z-[11000] flex flex-col bg-[#1a2029] text-white" role="dialog" aria-modal="true" aria-label={en ? "Scan QR" : "Escanear QR"}>
      <div className="flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
        <button type="button" onClick={onClose} aria-label={en ? "Close" : "Cerrar"} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15"><X className="h-5 w-5" /></button>
        <span className="text-base font-bold">{en ? "Scan QR" : "Escanear QR"}</span>
        <span className="w-10" />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
        {!error ? (
          <>
            <div className="relative aspect-square w-full max-w-[300px] overflow-hidden rounded-3xl">
              <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
              <div className="pointer-events-none absolute inset-6 rounded-2xl border-4 border-white/90" />
            </div>
            <div>
              <p className="text-base font-bold">{en ? "Point at the race QR" : "Apunta al QR de la carrera"}</p>
              <p className="mt-1 text-sm text-white/70">{en ? "It is on the technical meeting sheet or the organisers send it to you." : "Está en la hoja de la reunión técnica o te lo envía la organización."}</p>
            </div>
          </>
        ) : (
          <div className="max-w-sm">
            <QrCode className="mx-auto mb-4 h-14 w-14 text-white/80" />
            <p className="text-lg font-bold">{error === "camera" ? (en ? "Camera not available" : "No se puede usar la cámara") : (en ? "Use your camera app" : "Usa la cámara del iPhone o iPad")}</p>
            <p className="mt-2 text-sm leading-relaxed text-white/75">
              {en
                ? "Open the Camera app and point it at the race QR: it opens the race link and you can enter straight away. You can also type the code by hand."
                : "Abre la app Cámara y apunta al QR de la carrera: se abre el enlace de la carrera y entras directamente. También puedes escribir el código a mano."}
            </p>
          </div>
        )}
        <button type="button" onClick={onClose} className="h-12 w-full max-w-sm rounded-[14px] bg-white/15 text-sm font-semibold">{en ? "Type the code by hand" : "Escribir el código a mano"}</button>
      </div>
    </div>
  );
}
