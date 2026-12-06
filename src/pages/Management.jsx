import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createPageUrl } from "@/utils";
import { Poi, PoiType, GpxTrack, User } from "@/entities/all"; import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MapPin, Plus, Tag, Trash2, Edit, Route as RouteIcon, ChevronRight, Search } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { useLanguage } from "../lib/LanguageContext";

import PoiTypeForm from "../components/pois/PoiTypeForm";
import PoiIcon from "../components/pois/PoiIcon";
import LoadingScreen from "../components/common/LoadingScreen";




export default function Management() {
  const { language } = useLanguage();
  const en = language === 'en';
  const [pois, setPois] = useState([]);
  const [poiTypes, setPoiTypes] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [routeQuery, setRouteQuery] = useState("");
  const [routePoiFilter, setRoutePoiFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [userRole, setUserRole] = useState(null);

  // Estados para formularios
  const [showTypeForm, setShowTypeForm] = useState(false);
  const [editingType, setEditingType] = useState(null);
  
  const navigate = useNavigate();
  const urlParams = new URLSearchParams(window.location.search);
  const defaultTab = urlParams.get('tab') || 'pois';

  useEffect(() => {
    const checkUserAndLoadData = async () => {
      try {
        const user = await base44.auth.me();
        setUserRole(user.role);
        if (user.role !== 'admin') {
          window.location.href = createPageUrl("Routes");
          return;
        }
        loadData();
      } catch (error) {
        base44.auth.redirectToLogin(window.location.href);
      }
    };
    checkUserAndLoadData();
  }, []);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [poisData, typesData, routesData] = await Promise.all([
        Poi.list("-created_date"),
        PoiType.list(),
        GpxTrack.list("-created_date"),
      ]);
      
      setPois(poisData);
      setPoiTypes(typesData);
      setRoutes(routesData);
    } catch (error) {
      console.error("Error loading data:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSavePoiType = async (typeData) => {
    try {
      if (editingType) {
        await PoiType.update(editingType.id, typeData);
      } else {
        await PoiType.create(typeData);
      }
      setShowTypeForm(false);
      setEditingType(null);
      loadData();
    } catch (error) {
      console.error("Error saving POI type:", error);
      throw error;
    }
  };

  const handleDeletePoiType = async (typeId) => {
    const poisUsingType = pois.filter((poi) => poi.poi_type_id === typeId);
    if (poisUsingType.length > 0) {
      alert(`No se puede eliminar este tipo porque está siendo usado por ${poisUsingType.length} POI(s)`);
      return;
    }

    if (confirm("¿Estás seguro de que quieres eliminar este tipo de POI?")) {
      try {
        await PoiType.delete(typeId);
        loadData();
      } catch (error) {
        console.error("Error deleting POI type:", error);
      }
    }
  };

  if (isLoading || userRole !== 'admin') {
    return <LoadingScreen message={userRole !== 'admin' ? "Verificando permisos..." : "Cargando panel de administración..."} />;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6">
      <div className="mb-6 sm:mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-800 flex items-center gap-3 mb-2">
            <MapPin className="w-6 sm:w-8 h-6 sm:h-8 text-[#0F3D7A]" />
            {en ? 'Data Management' : 'Gestión de Datos'}
          </h1>
          <p className="text-slate-500 text-sm sm:text-base">
            {en ? 'Manage points of interest (POIs) and their categories.' : 'Administra los Puntos de Interés (POIs) y sus categorías.'}
          </p>
        </div>
      </div>

      <Tabs defaultValue={defaultTab}>
        <TabsList className="grid grid-cols-2 w-full sm:w-80 mb-4">
          <TabsTrigger value="pois" className="flex items-center gap-2 text-xs sm:text-sm">
            <MapPin className="w-4 h-4" />
            <span className="hidden sm:inline">{en ? 'Points of Interest' : 'Puntos de Interés'}</span>
            <span className="sm:hidden">POIs</span>
          </TabsTrigger>
          <TabsTrigger value="types" className="flex items-center gap-2 text-xs sm:text-sm">
            <Tag className="w-4 h-4" />
            <span className="hidden sm:inline">{en ? 'POI Types' : 'Tipos de POI'}</span>
            <span className="sm:hidden">Tipos</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="pois">
          {(() => {
            const countFor = (routeId) => pois.filter((p) => p.gpx_track_id === routeId).length;
            const q = routeQuery.trim().toLowerCase();
            const list = routes
              .map((route) => ({ route, count: countFor(route.id) }))
              .filter(({ route, count }) => (routePoiFilter === 'with' ? count > 0 : routePoiFilter === 'without' ? count === 0 : true))
              .filter(({ route }) => !q || `${route.name || ''} ${route.description || ''}`.toLowerCase().includes(q))
              .sort((x, y) => (y.route.is_active === true) - (x.route.is_active === true) || String(x.route.name || '').localeCompare(String(y.route.name || ''), 'es'));
            const withCount = routes.filter((r) => countFor(r.id) > 0).length;
            return (
              <div className="bg-white rounded-2xl border border-[#E3E7ED] overflow-hidden">
                {/* Buscador y filtros */}
                <div className="flex flex-col gap-3 border-b border-[#EEF1F5] p-4 sm:flex-row sm:items-center">
                  <label className="flex h-11 flex-1 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3">
                    <Search className="h-4 w-4 shrink-0 text-[#5B6474]" />
                    <input
                      type="search"
                      value={routeQuery}
                      onChange={(e) => setRouteQuery(e.target.value)}
                      placeholder={en ? 'Search route by name…' : 'Buscar ruta por nombre…'}
                      aria-label={en ? 'Search route' : 'Buscar ruta'}
                      className="min-w-0 flex-1 bg-transparent text-base outline-none"
                      style={{ height: '100%', border: 0, padding: 0 }}
                    />
                  </label>
                  <div className="inline-flex shrink-0 gap-1 rounded-xl bg-[#E9ECF1] p-[3px]" role="group" aria-label={en ? 'Filter' : 'Filtrar'}>
                    {[['all', `${en ? 'All' : 'Todas'} · ${routes.length}`], ['with', `${en ? 'With POIs' : 'Con POIs'} · ${withCount}`], ['without', `${en ? 'No POIs' : 'Sin POIs'} · ${routes.length - withCount}`]].map(([value, label]) => (
                      <button key={value} type="button" onClick={() => setRoutePoiFilter(value)} aria-pressed={routePoiFilter === value}
                        className={`whitespace-nowrap rounded-[9px] px-3 py-1.5 text-sm font-semibold transition-colors ${routePoiFilter === value ? 'bg-white text-[#111827] shadow-sm' : 'text-[#5B6474] hover:text-[#111827]'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="px-4 pt-3 text-xs text-[#5B6474]">{en ? 'Tap a route to add, edit or delete its POIs.' : 'Toca una ruta para añadir, editar o borrar sus POIs.'}</p>

                <div className="divide-y divide-[#EEF1F5]">
                  {routes.length === 0 ? (
                    <div className="text-center py-12 text-slate-500">
                      {en ? 'No routes found. Upload a route first.' : 'No se encontraron rutas. Sube una ruta primero.'}
                    </div>
                  ) : list.length === 0 ? (
                    <div className="text-center py-12 text-slate-500">{en ? 'No route matches the search.' : 'Ninguna ruta coincide con la búsqueda.'}</div>
                  ) : (
                    list.map(({ route, count }) => (
                      <Link
                        to={createPageUrl(`RoutePoiManagement?routeId=${route.id}`)}
                        key={route.id}
                        className="flex items-center gap-4 px-4 py-3 hover:bg-[#F7F8FA] transition-colors group"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E3ECF8]"><RouteIcon className="w-5 h-5 text-[#0F3D7A]" /></span>
                        <div className="min-w-0 flex-1">
                          <h3 className="flex flex-wrap items-center gap-2 font-semibold text-slate-800 group-hover:text-[#0F3D7A]">
                            <span className="break-words">{route.name}</span>
                            {route.is_active && <span className="rounded-full bg-[#0F3D7A] px-2 py-0.5 text-[10px] font-semibold text-white">{en ? 'ACTIVE' : 'ACTIVA'}</span>}
                          </h3>
                          {Number.isFinite(Number(route.total_distance)) && (
                            <p className="text-sm text-slate-500 tabular-nums">{Number(route.total_distance).toFixed(1)} km{Number.isFinite(Number(route.total_elevation_gain)) ? ` · +${Math.round(Number(route.total_elevation_gain))} m` : ''}</p>
                          )}
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${count > 0 ? 'bg-[#E3ECF8] text-[#0F3D7A]' : 'bg-[#F3F5F8] text-[#5B6474]'}`}>
                          {count} POI{count !== 1 ? 's' : ''}
                        </span>
                        <span className="hidden shrink-0 items-center gap-1 text-sm font-semibold text-[#0F3D7A] sm:flex">
                          {count > 0 ? (en ? 'Manage' : 'Gestionar') : (en ? 'Add POIs' : 'Añadir POIs')}
                          <ChevronRight className="w-4 h-4" />
                        </span>
                      </Link>
                    ))
                  )}
                </div>
              </div>
            );
          })()}
        </TabsContent>

        <TabsContent value="types">
          <div className="bg-white rounded-2xl border border-[#E3E7ED]">
             <div className="p-4 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 border-b border-[#EEF1F5]">
                <h2 className="text-base sm:text-lg font-semibold text-slate-700">{poiTypes.length} Tipos de POI</h2>
                {userRole === 'admin' && (
                  <Button onClick={() => { setEditingType(null); setShowTypeForm(true); }} className="bg-[#0F3D7A] hover:bg-[#0B2F5E] w-full sm:w-auto" size="sm">
                      <Plus className="w-4 h-4 mr-2"/>
                      Nuevo Tipo
                  </Button>
                )}
            </div>
             <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {poiTypes.map(type => {
                    const poisCount = pois.filter(p => p.poi_type_id === type.id).length;
                    return (
                        <div key={type.id} className="bg-white p-4 rounded-2xl border border-[#E3E7ED] group" style={{ borderTop: `4px solid ${type.color || '#E3E7ED'}` }}>
                             <div className="flex items-start justify-between mb-3">
                                 <div className="flex items-center gap-3 flex-1 min-w-0">
                                    <PoiIcon type={type} className="w-11 h-11" />
                                    <div className="min-w-0">
                                        <h3 className="font-semibold text-slate-800 truncate">{type.name}</h3>
                                        <p className="text-sm text-slate-500">{poisCount} POI{poisCount !== 1 ? 's' : ''}</p>
                                        {type.show_in_profile !== undefined && (
                                          <div className="flex items-center gap-1 mt-1">
                                            <div className={`w-2 h-2 rounded-full ${type.show_in_profile ? 'bg-green-500' : 'bg-gray-400'}`}></div>
                                            <span className="text-xs text-slate-500">
                                              {type.show_in_profile ? 'En perfil' : 'Oculto en perfil'}
                                            </span>
                                          </div>
                                        )}
                                    </div>
                                </div>
                                {userRole === 'admin' && (
                                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 sm:opacity-100 transition-opacity">
                                      <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500 hover:text-[#0F3D7A]" onClick={() => { setEditingType(type); setShowTypeForm(true); }}>
                                          <Edit className="w-4 h-4" />
                                      </Button>
                                      <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-500 hover:text-red-500" onClick={() => handleDeletePoiType(type.id)} disabled={poisCount > 0}>
                                          <Trash2 className="w-4 h-4"/>
                                      </Button>
                                  </div>
                                )}
                            </div>
                            <p className="text-sm text-slate-600 line-clamp-2">{type.description || 'Sin descripción.'}</p>
                        </div>
                    )
                })}
            </div>
             {poiTypes.length === 0 && (
                <div className="text-center py-12 text-slate-500">
                    No se encontraron Tipos de POI.
                </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <AnimatePresence>
        {showTypeForm && (
          <PoiTypeForm
            poiType={editingType}
            onSave={handleSavePoiType}
            onCancel={() => {
              setShowTypeForm(false);
              setEditingType(null);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
