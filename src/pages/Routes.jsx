import React, { useState, useEffect, useCallback, useRef } from "react";
import { GpxTrack, User } from "@/entities/all"; import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Search, Route, Play, Trash2, Mountain, MapPin, Clock, TrendingUp, ArrowLeft, Users, Plus, Lock, Upload, Loader2, UserCircle, PenLine, Pencil, Flag, X } from "lucide-react";
import RaceCodeEntry from "../components/race/RaceCodeEntry";
import { motion, AnimatePresence } from "framer-motion";
import { format } from "date-fns";
import { Link, useSearchParams } from "react-router-dom";
import { useLanguage } from "../lib/LanguageContext";
import { createPageUrl } from "@/utils";
import ManageAccessForm from "../components/routes/ManageAccessForm";
import AppLogo from "../components/common/AppLogo";
import LoadingScreen from "../components/common/LoadingScreen";

// Cache constants
const ROUTES_CACHE_DURATION = 60 * 60 * 1000; // 1 hour
const CACHE_KEY_ROUTES = 'mirat_routes_cache';


// Perfil pequeño de la ruta para la tarjeta (tema Track4Race).
function RouteSparkline({ waypoints }) {
  const points = React.useMemo(() => {
    const list = Array.isArray(waypoints) ? waypoints.filter((p) => Number.isFinite(Number(p?.elevation))) : [];
    if (list.length < 2) return null;
    const step = Math.max(1, Math.floor(list.length / 90));
    const sampled = list.filter((_, i) => i % step === 0);
    const elevations = sampled.map((p) => Number(p.elevation));
    const min = Math.min(...elevations), max = Math.max(...elevations);
    const range = Math.max(1, max - min);
    return sampled.map((p, i) => [(i / (sampled.length - 1)) * 320, 66 - ((Number(p.elevation) - min) / range) * 56]);
  }, [waypoints]);
  if (!points) return null;
  const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <div className="bg-[#F7F8FA] px-2 pt-2">
      <svg viewBox="0 0 320 72" preserveAspectRatio="none" className="block h-16 w-full" aria-hidden="true">
        <path d={`${line} L320 72 L0 72 Z`} fill="#1E5BB8" fillOpacity="0.14" />
        <path d={line} fill="none" stroke="#1E5BB8" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export default function Routes() {
  const { t, language } = useLanguage();
  const en = language === 'en';
  const [routes, setRoutes] = useState([]);
  const [routeQuery, setRouteQuery] = useState("");
  // Unirse a una carrera con su código (enlace /c/CÓDIGO → ?join=CÓDIGO).
  const [searchParams, setSearchParams] = useSearchParams();
  const [joinCode, setJoinCode] = useState(() => searchParams.get('join'));
  const [routeFilter, setRouteFilter] = useState("all");
  const [allUsers, setAllUsers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [userRole, setUserRole] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [canUploadRoutes, setCanUploadRoutes] = useState(false); // NEW

  const [isAccessModalOpen, setIsAccessModalOpen] = useState(false);
  const [selectedRouteForAccess, setSelectedRouteForAccess] = useState(null);
  const [activatingRouteId, setActivatingRouteId] = useState(null);

  // Cache management
  const routesCache = useRef({
    data: null,
    timestamp: 0,
    loaded: false
  });

  const loadCachedRoutesData = useCallback(() => {
    try {
      const cached = localStorage.getItem(CACHE_KEY_ROUTES);
      if (cached) {
        const parsedCache = JSON.parse(cached);
        
        if (parsedCache.data && parsedCache.timestamp) {
          const now = Date.now();
          if ((now - parsedCache.timestamp) < ROUTES_CACHE_DURATION) {
            console.log("Loading routes cached data from localStorage");
            routesCache.current = parsedCache;
            
            const cachedData = parsedCache.data;
            // setRoutes and setAllUsers are called here only if user info is available during initial load
            // Otherwise, they will be set when loadRoutes is called with user info
            return true;
          }
        }
      }
    } catch (error) {
      console.warn("Error loading routes cached data:", error);
    }
    return false;
  }, []);

  const saveCachedRoutesData = useCallback((data) => {
    try {
      const cacheData = {
        data,
        timestamp: Date.now(),
        loaded: true
      };
      localStorage.setItem(CACHE_KEY_ROUTES, JSON.stringify(cacheData));
      routesCache.current = cacheData;
      console.log("Routes data cached for 1 hour");
    } catch (error) {
      console.warn("Error saving routes data to localStorage:", error);
    }
  }, []);

  const loadRoutes = useCallback(async () => {
    // Si aún no tenemos la info del usuario, no cargar rutas
    if (!currentUser || !userRole) {
      return;
    }

    // Sin lista en pantalla se muestra el cargando; al refrescar, no parpadea.
    if (!routesCache.current.loaded) setIsLoading(true);
    
    // Check cache first - pero con validación más estricta
    const now = Date.now();
    if (routesCache.current.loaded && 
        (now - routesCache.current.timestamp) < ROUTES_CACHE_DURATION && 
        routesCache.current.data &&
        routesCache.current.data.routes && 
        routesCache.current.data.routes.length > 0) { // NUEVO: Verificar que hay datos reales
      
      console.log("Using cached routes data");
      const cached = routesCache.current.data;
      
      if (userRole === 'admin') {
        setRoutes(cached.routes || []);
        setAllUsers(cached.allUsers || []); // Set allUsers from cache for admin
      } else {
        const userAccessibleRoutes = (cached.routes || []).filter(route => {
          if (route.created_by === currentUser.email) return true;
          if (route.allowed_user_emails && Array.isArray(route.allowed_user_emails) && route.allowed_user_emails.includes(currentUser.email)) return true;
          return false;
        });
        setRoutes(userAccessibleRoutes);
      }
      // La copia guardada solo sirve para enseñar algo al instante: siempre se
      // piden las rutas al servidor, así una ruta recién compartida aparece ya.
      setIsLoading(false);
    }

    try {
      console.log("Loading fresh routes data from API");
      
      // NUEVO: Forzar recarga completa si el cache está vacío (pero existe la referencia)
      if (routesCache.current.data && (!routesCache.current.data.routes || routesCache.current.data.routes.length === 0)) {
        console.log("Cache seems empty, forcing fresh data load");
        routesCache.current = { data: null, timestamp: 0, loaded: false };
        localStorage.removeItem(CACHE_KEY_ROUTES); // Clear from local storage as well
      }

      // Cargar TODAS las rutas primero con manejo de rate limit
      const allRoutesData = await GpxTrack.list("-created_date");
      let usersData = [];
      
      console.log(`Loaded ${allRoutesData.length} routes from API`);
      
      if (userRole === 'admin') {
        usersData = await User.list();
        setAllUsers(usersData);
        setRoutes(allRoutesData);
      } else {
        // MODIFIED: Filter routes for regular users (own routes + allowed routes)
        const userAccessibleRoutes = allRoutesData.filter(route => {
          if (route.created_by === currentUser.email) return true;
          if (route.allowed_user_emails && Array.isArray(route.allowed_user_emails) && route.allowed_user_emails.includes(currentUser.email)) return true;
          return false;
        });
        console.log(`User has access to ${userAccessibleRoutes.length} of ${allRoutesData.length} routes`);
        setRoutes(userAccessibleRoutes);
      }
      
      // Cache the data solo si hay rutas reales
      if (allRoutesData.length > 0) {
        saveCachedRoutesData({
          routes: allRoutesData,
          allUsers: usersData // Cache allUsers only if fetched (i.e., for admin)
        });
      }
      
    } catch (error) {
      // Manejo específico para rate limits
      if (error.response?.status === 429 || error.message?.includes('429')) {
        console.warn("Rate limit reached when loading routes, using any available cached data");
        
        // Use any cached data, even if stale
        if (routesCache.current.loaded && routesCache.current.data) {
          console.log("Using stale cached routes data due to rate limit");
          const cached = routesCache.current.data;
          
          if (userRole === 'admin') {
            setRoutes(cached.routes || []);
            setAllUsers(cached.allUsers || []);
          } else {
            const userAccessibleRoutes = (cached.routes || []).filter(route => {
              if (route.created_by === currentUser.email) return true;
              if (route.allowed_user_emails && Array.isArray(route.allowed_user_emails) && route.allowed_user_emails.includes(currentUser.email)) return true;
              return false;
            });
            setRoutes(userAccessibleRoutes);
          }
        } else if (loadCachedRoutesData()) { // Attempt to load from localStorage again, even if stale (only if not already loaded into ref)
          console.log("Loaded fallback routes data from localStorage due to rate limit");
          // Re-evaluate routes/users based on newly loaded stale cache
          if (routesCache.current.loaded && routesCache.current.data) {
              const cached = routesCache.current.data;
              if (userRole === 'admin') {
                setRoutes(cached.routes || []);
                setAllUsers(cached.allUsers || []);
              } else {
                const userAccessibleRoutes = (cached.routes || []).filter(route => {
                  if (route.created_by === currentUser.email) return true;
                  if (route.allowed_user_emails && Array.isArray(route.allowed_user_emails) && route.allowed_user_emails.includes(currentUser.email)) return true;
                  return false;
                });
                setRoutes(userAccessibleRoutes);
              }
          } else {
              console.warn("No routes cache available and rate limit exceeded after retry");
              setRoutes([]);
              setAllUsers([]);
          }
        } else {
          console.warn("No routes cache available and rate limit exceeded");
          setRoutes([]);
          setAllUsers([]);
        }
        
        setIsLoading(false);
        return;
      }
      
      console.error("Error loading routes:", error);
      setRoutes([]);
    } finally {
      setIsLoading(false);
    }
  }, [userRole, currentUser, loadCachedRoutesData, saveCachedRoutesData]);

  // Load cached data immediately on component mount
  useEffect(() => {
    loadCachedRoutesData();
  }, [loadCachedRoutesData]);

  useEffect(() => {
    const checkUserAndLoad = async () => {
      try {
        const user = await base44.auth.me();
        setUserRole(user.role);
        setCurrentUser(user);
        setCanUploadRoutes(user.can_upload_routes || user.role === 'admin' || user.role === 'organizer'); // NEW
        
        // Removed original User.list() call here, it's now handled by loadRoutes
        // based on user role and caching logic
      } catch (e) {
        base44.auth.redirectToLogin(window.location.href);
      }
    };
    checkUserAndLoad();
  }, []);

  // Cargar rutas cuando tengamos la info del usuario
  useEffect(() => {
    if (currentUser && userRole) {
      loadRoutes();
    }
  }, [currentUser, userRole, loadRoutes]);

  // Al volver a la app (o a esta pantalla) se recarga la lista, por si te han
  // compartido una ruta mientras tanto.
  useEffect(() => {
    if (!currentUser || !userRole) return undefined;
    const refresh = () => { if (document.visibilityState === 'visible') loadRoutes(); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => { document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh); };
  }, [currentUser, userRole, loadRoutes]);

  const activateRoute = async (routeId) => {
    setActivatingRouteId(routeId); // Set loading state immediately
    
    try {
      console.log("Iniciando activación de ruta:", routes.find(r => r.id === routeId)?.name);
      
      // PASO 1: Desactivar TODAS las rutas activas del sistema (no solo las visibles)
      console.log("Desactivando todas las rutas activas...");
      const allTracks = await GpxTrack.list().catch(() => []);
      const allActiveRoutes = allTracks.filter(r => r.is_active && r.id !== routeId);
      
      for (const activeRoute of allActiveRoutes) {
        console.log("Desactivando ruta:", activeRoute.name);
        await GpxTrack.update(activeRoute.id, { is_active: false });
      }
      
      if (allActiveRoutes.length > 0) {
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      
      // PASO 2: Activar SOLO la nueva ruta
      console.log("Activando nueva ruta:", routes.find(r => r.id === routeId)?.name);
      await GpxTrack.update(routeId, { is_active: true });
      
      // PASO 3: Actualizar el estado local para reflejar que SOLO esta ruta está activa
      setRoutes(prevRoutes => 
        prevRoutes.map(route => ({
          ...route,
          is_active: route.id === routeId // Solo esta ruta estará activa
        }))
      );
      
      // PASO 4: Limpiar cachés
      routesCache.current = { data: null, timestamp: 0, loaded: false };
      localStorage.removeItem(CACHE_KEY_ROUTES);
      localStorage.removeItem('mirat_static_cache');

      console.log("Ruta activada correctamente, cachés invalidados");
      
      // PASO 5: Recargar datos después de un delay
      setTimeout(() => {
        loadRoutes();
        setActivatingRouteId(null);
      }, 2000);
      
    } catch (error) {
      if (error.response?.status === 429 || error.message?.includes('429')) {
        console.warn("Rate limit alcanzado al activar ruta, reintentando...");
        
        setTimeout(async () => {
          try {
            // En el reintento, también desactivar todas primero
            const allTracksRetry = await GpxTrack.list().catch(() => []);
            const allActiveRoutes = allTracksRetry.filter(r => r.is_active && r.id !== routeId);
            for (const activeRoute of allActiveRoutes) {
              await GpxTrack.update(activeRoute.id, { is_active: false });
            }
            
            await new Promise(resolve => setTimeout(resolve, 1000));
            await GpxTrack.update(routeId, { is_active: true });
            
            setRoutes(prevRoutes => 
              prevRoutes.map(route => ({
                ...route,
                is_active: route.id === routeId
              }))
            );
            
            routesCache.current = { data: null, timestamp: 0, loaded: false };
            localStorage.removeItem(CACHE_KEY_ROUTES);
            localStorage.removeItem('mirat_static_cache');

            setTimeout(() => {
              loadRoutes();
              setActivatingRouteId(null);
            }, 2000);
            
          } catch (retryError) {
            console.error("Error en reintento de activación:", retryError);
            alert(en ? "Could not activate the route after retrying. Please reload the page and try again." : "No se pudo activar la ruta después de reintentar. Por favor, recarga la página e inténtalo de nuevo.");
            setActivatingRouteId(null);
          }
        }, 10000); // Increased retry delay for rate limit
        
      } else {
        console.error("Error activating route:", error);
        alert(en ? "Error activating the route. Please try again." : "Error al activar la ruta. Por favor, inténtalo de nuevo.");
        setActivatingRouteId(null);
      }
    }
  };

  const deleteRoute = async (routeId) => {
    if (confirm(en ? "Are you sure you want to delete this route?" : "¿Estás seguro de que quieres eliminar esta ruta?")) {
      try {
        await GpxTrack.delete(routeId);
        
        // Clear cache and reload
        routesCache.current = { data: null, timestamp: 0, loaded: false };
        localStorage.removeItem(CACHE_KEY_ROUTES);
        
        // Pequeño delay antes de recargar para evitar rate limit
        setTimeout(() => {
          loadRoutes();
        }, 2000); // Increased delay
      } catch (error) {
        if (error.response?.status === 429 || error.message?.includes('429')) {
          alert(en ? "Too many requests. Please wait a moment and try again." : "Demasiadas solicitudes. Por favor, espera un momento antes de intentar de nuevo.");
          return;
        }
        console.error("Error deleting route:", error);
      }
    }
  };

  const handleSaveAccess = async (routeId, allowed_user_emails) => {
    try {
      await GpxTrack.update(routeId, { allowed_user_emails });
      setIsAccessModalOpen(false);
      
      // Clear cache and reload
      routesCache.current = { data: null, timestamp: 0, loaded: false };
      localStorage.removeItem(CACHE_KEY_ROUTES);
      
      // Pequeño delay antes de recargar para reflejar cambios
      setTimeout(() => {
        loadRoutes(); // Recargar para reflejar cambios
      }, 2000); // Increased delay
    } catch (error) {
      if (error.response?.status === 429 || error.message?.includes('429')) {
        alert(en ? "Too many requests. Please wait a moment and try again." : "Demasiadas solicitudes. Por favor, espera un momento antes de intentar de nuevo.");
        return;
      }
      console.error("Error updating route access:", error);
    }
  };

  const handleOpenAccessModal = (route) => {
    setSelectedRouteForAccess(route);
    setIsAccessModalOpen(true);
  };

  const normalizedQuery = routeQuery.trim().toLowerCase();
  const visibleRoutes = routes.filter((route) => {
    if (routeFilter === 'active' && !route.is_active) return false;
    if (routeFilter === 'mine' && route.created_by !== currentUser?.email) return false;
    return !normalizedQuery || `${route.name || ''} ${route.description || ''}`.toLowerCase().includes(normalizedQuery);
  });

  if (isLoading || !currentUser) {
    return <LoadingScreen message={en ? 'Loading route library...' : 'Cargando biblioteca de rutas...'} />;
  }

  return (
    <div className="routes-page min-h-screen max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6">
      {/* Cabecera (tema Track4Race): título, buscador y subir ruta */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-bold">{en ? 'Route library' : 'Biblioteca de rutas'}</h1>
          <p className="mt-1 text-sm text-[#5B6474]">
            {userRole === 'admin'
              ? (en ? 'Activate the route you want to use for navigation' : 'Activa la ruta que quieres usar para navegar')
              : canUploadRoutes
                ? (en ? 'Your routes and routes shared with you' : 'Tus rutas y las compartidas contigo')
                : (en ? 'Routes available for navigation' : 'Rutas disponibles para navegación')}
            {' · '}{routes.length} {en ? (routes.length === 1 ? 'route' : 'routes') : (routes.length === 1 ? 'ruta' : 'rutas')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-10 w-full items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3 sm:w-64">
            <Search className="h-4 w-4 shrink-0 text-[#5B6474]" />
            <input
              type="search"
              value={routeQuery}
              onChange={(e) => setRouteQuery(e.target.value)}
              placeholder={en ? 'Search route…' : 'Buscar ruta…'}
              aria-label={en ? 'Search route' : 'Buscar ruta'}
              className="h-full min-w-0 flex-1 border-0 bg-transparent text-sm outline-none"
              style={{ height: '100%', border: 0, padding: 0 }}
            />
          </label>
          {canUploadRoutes && (
            <Link to={createPageUrl("RoutePlanner")}>
              <Button className="h-10 bg-[#0F3D7A] hover:bg-[#0B2F5E]">
                <PenLine className="w-4 h-4 mr-2" />
                {en ? 'Create route' : 'Crear ruta'}
              </Button>
            </Link>
          )}
          {canUploadRoutes && (
            <Link to={createPageUrl("UploadGpxPage")}>
              <Button variant="outline" className="h-10 border-[#E3E7ED] text-[#0F3D7A]">
                <Plus className="w-4 h-4 mr-2" />
                {en ? 'Upload GPX route' : 'Subir ruta GPX'}
              </Button>
            </Link>
          )}
          {userRole !== 'organizer' && (
            <Button variant="outline" onClick={() => setJoinCode('')} className="h-10 border-[#F2C27B] bg-[#FFF7EA] text-[#8A4B00] hover:bg-[#FFEFD6]">
              <Flag className="w-4 h-4 mr-2" />
              {en ? 'Join a race' : 'Unirse a una carrera'}
            </Button>
          )}
          {userRole !== 'admin' && userRole !== 'organizer' && (
            <Link to={createPageUrl("Navigation")}>
              <Button variant="outline" className="h-10 border-[#E3E7ED] text-slate-700">
                <ArrowLeft className="w-4 h-4 mr-2" />
                {t.backNavigation}
              </Button>
            </Link>
          )}
        </div>
      </div>
      {routes.length > 0 && (
        <div className="mb-4 inline-flex gap-1 rounded-xl bg-[#E9ECF1] p-[3px]" role="group" aria-label={en ? 'Filter routes' : 'Filtrar rutas'}>
          {[['all', en ? 'All' : 'Todas'], ['active', en ? 'Active' : 'Activa'], ['mine', en ? 'My routes' : 'Mis rutas']].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setRouteFilter(value)}
              aria-pressed={routeFilter === value}
              className={`rounded-[9px] px-3.5 py-1.5 text-sm font-semibold transition-colors ${routeFilter === value ? 'bg-white text-[#111827] shadow-sm' : 'text-[#5B6474] hover:text-[#111827]'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {routes.length === 0 ? (
        <Card className="bg-white border-slate-200 text-center py-8 sm:py-12">
          <CardContent>
            <div className="mb-6">
              <AppLogo className="w-16 h-16" showText={false} />
            </div>
            {canUploadRoutes ? (
              <>
                <Mountain className="w-12 sm:w-16 h-12 sm:h-16 mx-auto mb-4 text-slate-400" />
                <h3 className="text-lg sm:text-xl font-semibold text-slate-800 mb-2">
                  {t.noSaved}
                </h3>
                <p className="text-slate-500 mb-6 text-sm sm:text-base">
                  {en ? "Create a route on the map or upload a GPX file to start" : "Crea una ruta en el mapa o sube un archivo GPX para empezar"}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Link to={createPageUrl("RoutePlanner")}>
                    <Button className="bg-[#0F3D7A] hover:bg-[#0B2F5E]">
                      <PenLine className="w-4 h-4 mr-2" />
                      {en ? 'Create route on the map' : 'Crear ruta en el mapa'}
                    </Button>
                  </Link>
                  <Link to={createPageUrl("UploadGpxPage")}>
                    <Button variant="outline" className="border-[#E3E7ED] text-[#0F3D7A]">
                      <Upload className="w-4 h-4 mr-2" />
                      {t.firstGpx}
                    </Button>
                  </Link>
                </div>
              </>
            ) : (
              <>
                <Lock className="w-12 sm:w-16 h-12 sm:h-16 mx-auto mb-4 text-slate-400" />
                <h3 className="text-lg sm:text-xl font-semibold text-slate-800 mb-2">
                  {en ? 'You do not have access to any route' : 'No tienes acceso a ninguna ruta'}
                </h3>
                <p className="text-slate-500 text-sm sm:text-base">
                  {en ? 'Contact the administrator to request route access' : 'Contacta con el administrador para que te asigne acceso a las rutas'}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {visibleRoutes.length === 0 && (
            <p className="col-span-full rounded-2xl border border-[#E3E7ED] bg-white p-6 text-center text-sm text-[#5B6474]">
              {en ? 'No routes match this search.' : 'Ninguna ruta coincide con la búsqueda.'}
            </p>
          )}
          <AnimatePresence>
            {visibleRoutes.map((route) => {
              // Determinar si el usuario tiene acceso a esta ruta
              const hasAccess = userRole === 'admin' || 
                              route.created_by === currentUser?.email || 
                              (route.allowed_user_emails && route.allowed_user_emails.includes(currentUser?.email));

              const isOwner = route.created_by === currentUser?.email;
              const isActivating = activatingRouteId === route.id;

              return (
                <motion.div
                  key={route.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -20 }}
                  className="group"
                >
                  <Card className={`overflow-hidden rounded-2xl bg-white border-[#E3E7ED] hover:border-[#C9D3E0] shadow-sm transition-all duration-200 h-full flex flex-col ${
                    route.is_active ? 'border-2 border-[#1E5BB8] bg-white hover:bg-white' : ''
                  }`}>
                    <RouteSparkline waypoints={route.waypoints} />
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between">
                        <div className="flex-1 min-w-0">
                          <CardTitle className="text-base sm:text-lg font-bold text-slate-800 group-hover:text-[#0F3D7A] transition-colors flex items-center gap-2 flex-wrap">
                            <span className="truncate">{route.name}</span>
                            {route.is_active && (
                              <Badge className="bg-[#0F3D7A] text-white text-xs flex-shrink-0">
                                {en ? 'ACTIVE' : 'ACTIVA'}
                              </Badge>
                            )}
                            {route.race_id && (
                              <Badge className="bg-[#FFF1D6] text-[#8A4B00] hover:bg-[#FFF1D6] text-xs flex-shrink-0 flex items-center gap-1">
                                <Flag className="w-3 h-3" />
                                {en ? 'RACE' : 'CARRERA'}{route.race_stage ? ` · ${en ? 'STAGE' : 'ETAPA'} ${route.race_stage}` : ''}
                              </Badge>
                            )}
                            {isOwner && !route.race_id && (
                              <Badge className="bg-[#E3ECF8] text-[#0F3D7A] hover:bg-[#E3ECF8] text-xs flex-shrink-0">
                                {en ? 'YOUR ROUTE' : 'TU RUTA'}
                              </Badge>
                            )}
                            {isActivating && (
                              <Badge className="bg-[#1E5BB8] text-white text-xs flex-shrink-0 flex items-center gap-1">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                {en ? 'ACTIVATING' : 'ACTIVANDO'}
                              </Badge>
                            )}
                          </CardTitle>
                          {route.race_name && (
                            <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-[#8A4B00]"><Flag className="h-3 w-3" />{route.race_name}</p>
                          )}
                          {route.description && (
                            <p className="text-sm text-slate-500 mt-1 line-clamp-2">
                              {route.description}
                            </p>
                          )}
                        </div>
                      </div>
                    </CardHeader>

                    <CardContent className="pt-0 flex-1 flex flex-col justify-between">
                      <div className="grid grid-cols-2 gap-2 sm:gap-3 mb-4">
                        <div className="bg-[#F7F8FA] rounded-xl p-2 sm:p-3">
                          <div className="flex items-center gap-2 text-slate-500 mb-1">
                            <MapPin className="w-3 sm:w-4 h-3 sm:h-4" />
                            <span className="text-xs">{en ? 'Distance' : 'Distancia'}</span>
                          </div>
                          <div className="font-bold text-slate-800 text-base sm:text-lg">
                            {route.total_distance?.toFixed(1) || 0}
                          </div>
                          <div className="text-xs text-slate-400">km</div>
                        </div>
                        
                        <div className="bg-[#F7F8FA] rounded-xl p-2 sm:p-3">
                          <div className="flex items-center gap-2 text-slate-500 mb-1">
                            <TrendingUp className="w-3 sm:w-4 h-3 sm:h-4" />
                            <span className="text-xs">{en ? 'Elevation gain' : 'Desnivel'}</span>
                          </div>
                          <div className="font-bold text-slate-800 text-base sm:text-lg">
                            {route.total_elevation_gain?.toFixed(0) || 0}
                          </div>
                          <div className="text-xs text-slate-400">m</div>
                        </div>
                        
                        <div className="bg-[#F7F8FA] rounded-xl p-2 sm:p-3">
                          <div className="flex items-center gap-2 text-slate-500 mb-1">
                            <Mountain className="w-3 sm:w-4 h-3 sm:h-4" />
                            <span className="text-xs">{en ? 'Max elevation' : 'Max Alt'}</span>
                          </div>
                          <div className="font-bold text-slate-800 text-sm sm:text-base">
                            {route.max_elevation?.toFixed(0) || 0}m
                          </div>
                        </div>
                        
                        <div className="bg-[#F7F8FA] rounded-xl p-2 sm:p-3">
                          <div className="flex items-center gap-2 text-slate-500 mb-1">
                            <Clock className="w-3 sm:w-4 h-3 sm:h-4" />
                            <span className="text-xs">{en ? 'Climbs' : 'Subidas'}</span>
                          </div>
                          <div className="font-bold text-slate-800 text-sm sm:text-base">
                            {route.climb_segments?.length || 0}
                          </div>
                        </div>
                      </div>

                      <div className="text-xs text-slate-400 mb-4 flex items-center gap-2 flex-wrap">
                        <span className="flex items-center gap-1">
                          <UserCircle className="w-3.5 h-3.5" />
                          {(() => {
                            const cb = route.created_by;
                            if (cb && typeof cb === 'object') return cb.full_name || cb.email || 'Desconocido';
                            return cb || 'Desconocido';
                          })()}
                        </span>
                        <span>·</span>
                        <span>{format(new Date(route.created_date), "d MMM yyyy")}</span>
                      </div>
                    </CardContent>

                    <CardContent className="pt-0 flex flex-col justify-end"> {/* Use justify-end to push buttons to the bottom */}
                      <div className="flex items-center gap-2 flex-nowrap">
                        {/* Activar: no para el organizador (la ruta activa es la de los equipos) */}
                        {userRole !== 'organizer' && (
                        <Button
                          onClick={() => activateRoute(route.id)}
                          disabled={route.is_active || isActivating}
                          size="sm"
                          className={`flex-1 min-w-0 text-xs sm:text-sm ${
                            route.is_active || isActivating
                              ? 'bg-[#0F3D7A] text-white cursor-not-allowed' 
                              : 'bg-[#0F3D7A] hover:bg-[#0B2F5E] text-white'
                          }`}
                        >
                          {isActivating ? (
                            <>
                              <Loader2 className="w-3 sm:w-4 h-3 sm:h-4 mr-1 sm:mr-2 animate-spin shrink-0" />
                              <span className="truncate">{en ? 'Activating...' : 'Activando...'}</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3 sm:w-4 h-3 sm:h-4 mr-1 sm:mr-2 shrink-0" />
                              <span className="truncate">{route.is_active ? (en ? "Active" : "Activa") : (en ? "Activate" : "Activar")}</span>
                            </>
                          )}
                        </Button>
                        )}

                        {/* Editar la ruta en el planificador (propietario o admin) */}
                        {((isOwner && canUploadRoutes) || userRole === 'admin') && (
                          <Link to={createPageUrl(`RoutePlanner?routeId=${route.id}`)} className="shrink-0" title={en ? 'Edit route' : 'Editar ruta'}>
                            <Button
                              size="sm"
                              variant="outline"
                              className="w-9 px-0 text-[#0F3D7A] border-[#E3E7ED] hover:bg-[#F3F5F8]"
                              disabled={isActivating}
                            >
                              <Pencil className="w-4 h-4" />
                            </Button>
                          </Link>
                        )}

                        {/* POIs: un solo botón para propietario o admin */}
                        {((isOwner && canUploadRoutes) || userRole === 'admin') && (
                          <Link to={createPageUrl(`RoutePoiManagement?routeId=${route.id}`)} className="shrink-0" title={en ? 'Manage POIs' : 'Gestionar POIs'}>
                            <Button
                              size="sm"
                              variant="outline"
                              className="w-9 px-0 text-slate-800 border-[#E3E7ED] hover:bg-[#F3F5F8]"
                              disabled={isActivating}
                            >
                              <MapPin className="w-4 h-4" />
                            </Button>
                          </Link>
                        )}

                        {/* Accesos (admin) */}
                        {userRole === 'admin' && (
                          <Button
                            onClick={() => handleOpenAccessModal(route)}
                            size="sm"
                            variant="outline"
                            title={en ? 'Access' : 'Accesos'}
                            className="w-9 px-0 shrink-0 text-slate-600 hover:text-slate-700 border-[#E3E7ED] hover:bg-[#F3F5F8]"
                            disabled={isActivating}
                          >
                            <Users className="w-4 h-4" />
                          </Button>
                        )}

                        {/* Delete Button - for admin or owner */}
                        {(userRole === 'admin' || isOwner) && (
                          <Button
                            onClick={() => deleteRoute(route.id)}
                            size="sm"
                            variant="outline"
                            title={en ? 'Delete route' : 'Eliminar ruta'}
                            className="w-9 px-0 shrink-0 text-red-600 hover:text-red-700 border-[#E3E7ED] hover:border-red-400"
                            disabled={isActivating}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence>
        {isAccessModalOpen && userRole === 'admin' && (
          <ManageAccessForm
            route={selectedRouteForAccess}
            allUsers={allUsers.filter(u => u.role !== 'admin')}
            onSave={handleSaveAccess}
            onCancel={() => setIsAccessModalOpen(false)}
          />
        )}
      </AnimatePresence>

      {joinCode !== null && (
        <div className="fixed inset-0 z-[3000] flex items-end justify-center bg-[#111827]/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={en ? 'Join a race' : 'Unirse a una carrera'}>
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-[22px] bg-white p-5 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-[#FFF1D6] text-[#8A4B00]"><Flag className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-bold" style={{ fontFamily: "'Space Grotesk', Inter, sans-serif" }}>{en ? 'Join a race' : 'Unirse a una carrera'}</h2>
                <p className="text-sm text-[#5B6474]">{en ? 'Add the official route to your routes' : 'Añade el recorrido oficial a tus rutas'}</p>
              </div>
              <button type="button" onClick={() => { setJoinCode(null); if (searchParams.get('join')) setSearchParams({}); }} aria-label={en ? 'Close' : 'Cerrar'} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[#F3F5F8]"><X className="h-5 w-5 text-[#5B6474]" /></button>
            </div>
            <RaceCodeEntry mode="account" initialCode={joinCode || ''} en={en} onDone={() => {
              setJoinCode(null); if (searchParams.get('join')) setSearchParams({});
              routesCache.current = { data: null, timestamp: 0, loaded: false };
              try { localStorage.removeItem(CACHE_KEY_ROUTES); } catch { /* nada */ }
              loadRoutes();
            }} />
          </div>
        </div>
      )}
    </div>
  );
}
