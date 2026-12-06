import React, { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import LoadingScreen from "./components/common/LoadingScreen";
import AdminMenu from "./components/common/AdminMenu"; // Importar el componente centralizado
import LogoutButton from "./components/common/LogoutButton";
import { useLanguage } from "./lib/LanguageContext";

// Barra superior (tema Track4Race): logo original, accesos directos a las
// pantallas principales y el menú Admin con el resto de opciones.
const NAV_ITEMS = [
  { page: 'Navigation', es: 'Navegación', en: 'Navigation' },
  { page: 'Routes', es: 'Rutas', en: 'Routes' },
  { page: 'RunnerManagement', es: 'Corredores', en: 'Runners' },
  { page: 'CompanionTracking', es: 'Seguimiento', en: 'Tracking' },
  { page: 'Management', es: 'Datos', en: 'Data' },
  { page: 'UserManagement', es: 'Usuarios', en: 'Users' },
];

const AdminHeader = () => {
  const { language } = useLanguage();
  const location = useLocation();
  const en = language === 'en';
  return (
  <header className="ocean-chrome t4r-header fixed top-0 left-0 right-0 z-50 border-b h-16 flex items-center gap-3 px-4 sm:px-6" style={{ top: "env(safe-area-inset-top, 0px)", paddingLeft: "max(1rem, env(safe-area-inset-left, 0px))", paddingRight: "max(1rem, env(safe-area-inset-right, 0px))" }}>
    <Link to={createPageUrl("Navigation")} className="shrink-0" aria-label={en ? 'Back to map' : 'Volver al mapa'}>
      <img src="/track4race.png" alt="Track4Race" className="h-11 w-auto object-contain" />
    </Link>
    <nav className="t4r-nav flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-xl bg-[#F3F5F8] p-1">
      {NAV_ITEMS.map((item) => {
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
    <AdminMenu />
    <LogoutButton />
  </header>
  );
};

export default function Layout({ children }) {
  const location = useLocation();
  const [userRole, setUserRole] = useState(null);
  const [isLoadingUser, setIsLoadingUser] = useState(true);

  useEffect(() => {
    const loadInitialData = async () => {
      try {
        const user = await base44.auth.me();
        setUserRole(user.role);
      } catch (error) {
        setUserRole(null);
      } finally {
        setIsLoadingUser(false);
      }
    };
    
    loadInitialData();
  }, []);
  
  // Pantallas a pantalla completa (mapa): sin la barra superior.
  if (location.pathname === createPageUrl("Navigation") || location.pathname === createPageUrl("RoutePlanner")) {
    return children;
  }

  if (isLoadingUser) {
    return <LoadingScreen message="Iniciando aplicación..." />;
  }

  return (
    <div className="app-shell">
      {userRole === 'admin' && <AdminHeader />}
      <main className={userRole === 'admin' ? "pt-16" : ""}>
        {children}
      </main>
    </div>
  );
}
