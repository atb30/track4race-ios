import React from "react";
import { Navigate, useParams } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";
import { codeFromText } from "@/lib/raceSession";

// Enlace de una carrera (track4race.com/c/CÓDIGO, el del QR):
//   · con cuenta → «Unirse a una carrera» en la biblioteca de rutas
//   · sin cuenta → pestaña «Carrera» del acceso, con el código puesto
export default function RaceLink() {
  const { code } = useParams();
  const { user, isLoadingAuth } = useAuth();
  const c = encodeURIComponent(codeFromText(code));
  if (isLoadingAuth) return null;
  if (user && user.role !== "race_guest") return <Navigate to={`/Routes?join=${c}`} replace />;
  return <Navigate to={`/login?race=${c}`} replace />;
}
