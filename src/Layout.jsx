import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { Link } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";
import LoadingScreen from "./components/common/LoadingScreen";
import AdminMenu from "./components/common/AdminMenu"; // Importar el componente centralizado
import LogoutButton from "./components/common/LogoutButton";
import { useLanguage } from "./lib/LanguageContext";

// Barra superior (tema Track4Race): logo original, accesos directos a las
// pantallas principales y el menú Admin con el resto de opciones.
const NAV_ITEMS = [
  { page: 'AdminHome', es: 'Inicio', en: 'Home' },
  { page: 'Navigation', es: 'Navegación', en: 'Navigation' },
  { page: 'Routes', es: 'Rutas', en: 'Routes' },
  { page: 'RunnerManagement', es: 'Corredores', en: 'Runners' },
  { page: 'CompanionTracking', es: 'Seguimiento', en: 'Tracking' },
  { page: 'Management', es: 'Datos', en: 'Data' },
  { page: 'UserManagement', es: 'Usuarios', en: 'Users' },
  { page: 'RaceOrganizer', es: 'Carreras', en: 'Races' },
];
// Organizador de una carrera (usuario con rol 'organizer'): su panel y sus rutas.
const ORGANIZER_ITEMS = [
  { page: 'RaceOrganizer', es: 'Mis carreras', en: 'My races' },
  { page: 'Routes', es: 'Rutas y POIs', en: 'Routes & POIs' },
];

const AdminHeader = ({ items = NAV_ITEMS, organizer = false }) => {
  const { language } = useLanguage();
  const location = useLocation();
  const en = language === 'en';
  return (
  <header className="ocean-chrome t4r-header fixed top-0 left-0 right-0 z-50 border-b h-16 flex items-center gap-3 px-4 sm:px-6" style={{ top: "env(safe-area-inset-top, 0px)", paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))", paddingRight: "max(1rem, env(safe-area-inset-right, 0px))" }}>
    <Link to={createPageUrl("Navigation")} className="shrink-0" aria-label={en ? 'Back to map' : 'Volver al mapa'}>
      <img src="/track4race.png" alt="Track4Race" className="h-11 w-auto object-contain" />
    </Link>
    <nav className="t4r-nav flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-xl bg-[#F3F5F8] p-1">
      {items.map((item) => {
        const href = createPageUrl(item.page);
        const active = location.pathname === href;
        return (
          <Link
            key={item.page}
            to={href}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${active ? 'bg-[#0F3D7A] text-white' : 'text-[#5B6474] hover:bg-white hover:text-[#111827]'}`}
          >
            {en ? item.en : item.es}
          </Link>
        );
      })}
    </nav>
    {organizer ? <span className="hidden shrink-0 rounded-full bg-[#E7F6EC] px-2.5 py-1 text-xs font-bold text-[#15803D] sm:inline">{en ? 'Organiser' : 'Organizador'}</span> : <AdminMenu />}
    <LogoutButton />
  </header>
  );
};

export default function Layout({ children, currentPageName }) {
  const location = useLocation();
  const { user, isLoadingAuth } = useAuth();
  const userRole = user?.role || null;

  if (isLoadingAuth) {
    return <LoadingScreen message="Iniciando aplicación..." />;
  }

  // Equipo que entró con el código de una carrera: solo el mapa de la carrera.
  if (userRole === 'race_guest' && currentPageName !== 'Navigation') return <Navigate to={createPageUrl('Navigation')} replace />;
  // Al entrar: el administrador principal ve su panel con todas las opciones;
  // el organizador, sus carreras.
  if (userRole === 'admin' && location.pathname === '/') return <Navigate to={createPageUrl('AdminHome')} replace />;
  // El organizador entra directamente en su panel.
  if (userRole === 'organizer' && (location.pathname === '/' || currentPageName === 'Navigation')) return <Navigate to={createPageUrl('RaceOrganizer')} replace />;

  // Pantallas a pantalla completa (mapa): sin la barra superior.
  if (location.pathname === createPageUrl("Navigation") || location.pathname === createPageUrl("RoutePlanner")) {
    return children;
  }

  const header = userRole === 'admin' ? <AdminHeader /> : userRole === 'organizer' ? <AdminHeader items={ORGANIZER_ITEMS} organizer /> : null;
  return (
    <div className="app-shell">
      {header}
      {/* La barra va debajo de la barra de estado del iPad (safe area): el contenido baja lo mismo. */}
      <main style={header ? { paddingTop: "calc(4rem + env(safe-area-inset-top, 0px))" } : undefined}>
        {children}
      </main>
    </div>
  );
}
