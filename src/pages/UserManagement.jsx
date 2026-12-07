import React, { useState, useEffect } from "react";
import { User, GpxTrack, Team } from "@/entities/all"; import { base44 } from "@/api/base44Client"; // Added Team
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Search, Users, Lock, Shield, UserMinus, Info, Save, Route as RouteIcon, Upload, UserCheck, UserPlus, Trash2, X, Flag, Loader2 } from "lucide-react"; // Added Upload
import { createPageUrl } from "@/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { motion, AnimatePresence } from "framer-motion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"; // Added Tabs components
import { useLanguage } from "../lib/LanguageContext";


// Selector de acceso (rutas o equipos): arriba lo que ya tiene, con "Quitar";
// debajo lo disponible, con buscador y "Añadir". Un toque por acción, todo a
// ancho completo y sin desplazamiento horizontal.
function AccessPicker({ items, allowedIds, setAllowedIds, en, kind, meta, swatch }) {
  const [query, setQuery] = React.useState('');
  const isRoutes = kind === 'routes';
  const withAccess = items.filter((item) => allowedIds.includes(item.id));
  const q = query.trim().toLowerCase();
  const available = items.filter((item) => !allowedIds.includes(item.id) && (!q || `${item.name || ''} ${meta?.(item) || ''}`.toLowerCase().includes(q)));
  const totalAvailable = items.length - withAccess.length;
  const add = (id) => setAllowedIds([...allowedIds, id]);
  const remove = (id) => setAllowedIds(allowedIds.filter((x) => x !== id));
  const row = (item, action) => (
    <div key={`${action}-${item.id}`} className="flex items-center gap-3 px-3 py-2.5">
      {swatch && <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: swatch(item) || '#9AA3AF' }} />}
      <div className="min-w-0 flex-1">
        <div className="break-words text-sm font-medium leading-snug text-[#111827]">{item.name}</div>
        {meta?.(item) && <div className="break-words text-xs text-[#5B6474]">{meta(item)}</div>}
      </div>
      {action === 'remove' ? (
        <button type="button" onClick={() => remove(item.id)} className="shrink-0 rounded-lg border border-[#E3E7ED] bg-white px-3 py-1.5 text-xs font-semibold text-[#B42318] hover:bg-[#FDECEC]">
          {en ? 'Remove' : 'Quitar'}
        </button>
      ) : (
        <button type="button" onClick={() => add(item.id)} className="shrink-0 rounded-lg bg-[#0F3D7A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B2F5E]">
          + {en ? 'Add' : 'Añadir'}
        </button>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-[#C9D8EF] bg-[#F1F6FD]">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <h5 className="text-xs font-semibold uppercase tracking-wider text-[#0F3D7A]">
            {isRoutes ? (en ? 'Routes with access' : 'Rutas con acceso') : (en ? 'Teams with access' : 'Equipos con acceso')} · {withAccess.length}
          </h5>
          {withAccess.length > 0 && (
            <button type="button" onClick={() => setAllowedIds([])} className="text-xs font-semibold text-[#B42318]">{en ? 'Remove all' : (isRoutes ? 'Quitar todas' : 'Quitar todos')}</button>
          )}
        </div>
        <div className="divide-y divide-[#DCE6F5] bg-white">
          {withAccess.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-[#5B6474]">{isRoutes ? (en ? 'No route access yet' : 'Todavía sin acceso a rutas') : (en ? 'No team access yet' : 'Todavía sin acceso a equipos')}</p>
          ) : withAccess.map((item) => row(item, 'remove'))}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-[#E3E7ED] bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-[#EEF1F5] px-3 py-2">
          <h5 className="text-xs font-semibold uppercase tracking-wider text-[#5B6474]">
            {en ? 'Available' : 'Disponibles'} · {totalAvailable}
          </h5>
          <label className="ml-auto flex h-8 min-w-[160px] flex-1 items-center gap-2 rounded-lg border border-[#E3E7ED] px-2.5 sm:max-w-[260px]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#5B6474]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isRoutes ? (en ? 'Search route…' : 'Buscar ruta…') : (en ? 'Search team…' : 'Buscar equipo…')}
              aria-label={isRoutes ? (en ? 'Search route' : 'Buscar ruta') : (en ? 'Search team' : 'Buscar equipo')}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
              style={{ height: '100%', border: 0, padding: 0 }}
            />
          </label>
          {totalAvailable > 0 && (
            <button type="button" onClick={() => setAllowedIds(items.map((item) => item.id))} className="text-xs font-semibold text-[#0F3D7A]">{en ? 'Add all' : (isRoutes ? 'Añadir todas' : 'Añadir todos')}</button>
          )}
        </div>
        <div className="max-h-[360px] divide-y divide-[#EEF1F5] overflow-y-auto overflow-x-hidden overscroll-contain">
          {available.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-[#5B6474]">{q ? (en ? 'Nothing matches the search' : 'Nada coincide con la búsqueda') : (en ? 'Nothing left to add' : 'No queda nada por añadir')}</p>
          ) : available.map((item) => row(item, 'add'))}
        </div>
      </section>
    </div>
  );
}

export default function UserManagement() {
  const { language } = useLanguage();
  const en = language === 'en';
  const [allUsers, setAllUsers] = useState([]);
  const [allRoutes, setAllRoutes] = useState([]);
  const [allTeams, setAllTeams] = useState([]); // New state for teams
  const [isLoading, setIsLoading] = useState(true);
  const [userRole, setUserRole] = useState(null);

  // Estados para rutas
  const [selectedUserId, setSelectedUserId] = useState("");
  const [allowedRouteIds, setAllowedRouteIds] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedAvailableRoutes, setSelectedAvailableRoutes] = useState([]);
  const [selectedAccessRoutes, setSelectedAccessRoutes] = useState([]);

  // Estados para equipos (nuevos)
  const [selectedUserIdTeams, setSelectedUserIdTeams] = useState("");
  const [allowedTeamIds, setAllowedTeamIds] = useState([]);
  const [isSavingTeams, setIsSavingTeams] = useState(false);
  const [selectedAvailableTeams, setSelectedAvailableTeams] = useState([]);
  const [selectedAccessTeams, setSelectedAccessTeams] = useState([]);

  // Alta y baja de usuarios, tipo de usuario y buscador.
  const [me, setMe] = useState(null);
  const [userQuery, setUserQuery] = useState("");
  const [newUser, setNewUser] = useState(null);
  const [newUserError, setNewUserError] = useState("");
  const [savingNewUser, setSavingNewUser] = useState(false);

  useEffect(() => {
    const checkUserAndLoadData = async () => {
      try {
        const user = await base44.auth.me();
        setMe(user);
        setUserRole(user.role);
        if (user.role !== 'admin') {
          window.location.href = createPageUrl("Routes");
          return;
        }
        await loadData();
      } catch (error) {
        base44.auth.redirectToLogin(window.location.href);
      }
    };
    checkUserAndLoadData();
  }, []);

  useEffect(() => {
    if (selectedUserId) {
      const selectedUser = allUsers.find(u => u.id === selectedUserId);
      if (selectedUser) {
        // Incluir rutas asignadas por el admin Y rutas subidas por el usuario (propietario)
        const initiallyAllowed = allRoutes
          .filter(route =>
            route.allowed_user_emails?.includes(selectedUser.email) ||
            route.created_by === selectedUser.email
          )
          .map(route => route.id);
        setAllowedRouteIds(initiallyAllowed);
      }
    } else {
      setAllowedRouteIds([]);
    }
    // Reset selections when user changes
    setSelectedAvailableRoutes([]);
    setSelectedAccessRoutes([]);
  }, [selectedUserId, allRoutes, allUsers]);

  // New useEffect for teams
  useEffect(() => {
    if (selectedUserIdTeams) {
      const selectedUser = allUsers.find(u => u.id === selectedUserIdTeams);
      if (selectedUser) {
        const initiallyAllowed = allTeams
          .filter(team => team.allowed_user_emails?.includes(selectedUser.email))
          .map(team => team.id);
        setAllowedTeamIds(initiallyAllowed);
      }
    } else {
      setAllowedTeamIds([]);
    }
    // Reset selections when user changes
    setSelectedAvailableTeams([]);
    setSelectedAccessTeams([]);
  }, [selectedUserIdTeams, allTeams, allUsers]);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [usersData, routesData, teamsData] = await Promise.all([ // Added teamsData
        User.list(),
        GpxTrack.list(),
        Team.list(), // Load teams
      ]);
      setAllUsers(usersData);
      setAllRoutes(routesData);
      setAllTeams(teamsData); // Set teams
    } catch (error) {
      console.error("Error loading data:", error);
    } finally {
      setIsLoading(false);
    }
  };

  // Routes functions (existing, renamed for clarity)
  const handleAddRoutes = () => {
    // Ensure no duplicates are added
    const newAllowed = [...new Set([...allowedRouteIds, ...selectedAvailableRoutes])];
    setAllowedRouteIds(newAllowed);
    setSelectedAvailableRoutes([]); // Clear selection after adding
  };

  const handleRemoveRoutes = () => {
    const newAllowed = allowedRouteIds.filter(id => !selectedAccessRoutes.includes(id));
    setAllowedRouteIds(newAllowed);
    setSelectedAccessRoutes([]); // Clear selection after removing
  };

  const handleSelectAvailableRoute = (routeId) => {
    setSelectedAvailableRoutes(prev =>
      prev.includes(routeId)
        ? prev.filter(id => id !== routeId)
        : [...prev, routeId]
    );
  };

  const handleSelectAccessRoute = (routeId) => {
    setSelectedAccessRoutes(prev =>
      prev.includes(routeId)
        ? prev.filter(id => id !== routeId)
        : [...prev, routeId]
    );
  };
  
  const handleSelectAllRoutes = () => setAllowedRouteIds(allRoutes.map(r => r.id)); // Renamed
  const handleDeselectAllRoutes = () => setAllowedRouteIds([]); // Renamed

  // Teams functions (new)
  const handleAddTeams = () => {
    const newAllowed = [...new Set([...allowedTeamIds, ...selectedAvailableTeams])];
    setAllowedTeamIds(newAllowed);
    setSelectedAvailableTeams([]);
  };

  const handleRemoveTeams = () => {
    const newAllowed = allowedTeamIds.filter(id => !selectedAccessTeams.includes(id));
    setAllowedTeamIds(newAllowed);
    setSelectedAccessTeams([]);
  };

  const handleSelectAvailableTeam = (teamId) => {
    setSelectedAvailableTeams(prev =>
      prev.includes(teamId)
        ? prev.filter(id => id !== teamId)
        : [...prev, teamId]
    );
  };

  const handleSelectAccessTeam = (teamId) => {
    setSelectedAccessTeams(prev =>
      prev.includes(teamId)
        ? prev.filter(id => id !== teamId)
        : [...prev, teamId]
    );
  };

  const handleSelectAllTeams = () => setAllowedTeamIds(allTeams.map(t => t.id));
  const handleDeselectAllTeams = () => setAllowedTeamIds([]);

  const handleSavePermissions = async () => {
    if (!selectedUserId) return;
    
    setIsSaving(true);
    const selectedUser = allUsers.find(u => u.id === selectedUserId);
    if (!selectedUser) {
      setIsSaving(false);
      return;
    }

    try {
      const updatePromises = allRoutes.map(route => {
        const isCurrentlyAllowed = route.allowed_user_emails?.includes(selectedUser.email);
        const shouldBeAllowed = allowedRouteIds.includes(route.id);

        if (isCurrentlyAllowed === shouldBeAllowed) return Promise.resolve();

        const newEmails = shouldBeAllowed
          ? [...(route.allowed_user_emails || []), selectedUser.email]
          : (route.allowed_user_emails || []).filter(email => email !== selectedUser.email);
        
        // Remove duplicates and sort to ensure consistent arrays
        const uniqueNewEmails = Array.from(new Set(newEmails)).sort();

        return GpxTrack.update(route.id, { allowed_user_emails: uniqueNewEmails });
      });
      
      await Promise.all(updatePromises);
      await loadData();
    } catch (error) {
      console.error("Error updating user access:", error);
      alert(en ? 'Error saving route permissions.' : 'Error al guardar los permisos de rutas.');
    } finally {
      setIsSaving(false);
    }
  };

  // New function to save team permissions
  const handleSaveTeamPermissions = async () => {
    if (!selectedUserIdTeams) return;
    
    setIsSavingTeams(true);
    const selectedUser = allUsers.find(u => u.id === selectedUserIdTeams);
    if (!selectedUser) {
      setIsSavingTeams(false);
      return;
    }

    try {
      const updatePromises = allTeams.map(team => {
        const isCurrentlyAllowed = team.allowed_user_emails?.includes(selectedUser.email);
        const shouldBeAllowed = allowedTeamIds.includes(team.id);

        if (isCurrentlyAllowed === shouldBeAllowed) return Promise.resolve();

        const newEmails = shouldBeAllowed
          ? [...(team.allowed_user_emails || []), selectedUser.email]
          : (team.allowed_user_emails || []).filter(email => email !== selectedUser.email);
        
        const uniqueNewEmails = Array.from(new Set(newEmails)).sort();

        return Team.update(team.id, { allowed_user_emails: uniqueNewEmails });
      });
      
      await Promise.all(updatePromises);
      await loadData();
    } catch (error) {
      console.error("Error updating team access:", error);
      alert(en ? 'Error saving team permissions.' : 'Error al guardar los permisos de equipos.');
    } finally {
      setIsSavingTeams(false);
    }
  };

  const handleToggleUserRole = async (userId, currentRole) => {
    const newRole = currentRole === 'admin' ? 'user' : 'admin';
    const confirmMessage = en ? `Are you sure you want to ${newRole === 'admin' ? 'grant administrator permissions to' : 'remove administrator permissions from'} this user?` : `¿Estás seguro de que quieres ${newRole === 'admin' ? 'dar permisos de administrador' : 'quitar permisos de administrador'} a este usuario?`;
    
    if (confirm(confirmMessage)) {
      try {
        await User.update(userId, { role: newRole });
        if(newRole === 'admin') {
            setSelectedUserId(""); // Deselect user if they become admin (routes tab)
            setSelectedUserIdTeams(""); // Deselect user if they become admin (teams tab)
        }
        await loadData();
      } catch (error) {
        console.error("Error updating user role:", error);
        alert(en ? 'Error changing user role.' : 'Error al cambiar el rol del usuario');
      }
    }
  };

  // Tipo de usuario: usuario normal, organizador de carreras o administrador.
  const ROLE_LABEL = { user: en ? 'User' : 'Usuario', organizer: en ? 'Race organiser' : 'Organizador de carreras', admin: en ? 'Administrator' : 'Administrador' };
  const handleSetRole = async (user, role) => {
    if (role === (user.role || 'user')) return;
    if (!confirm(en ? `Change ${user.full_name || user.email} to «${ROLE_LABEL[role]}»?` : `¿Cambiar a ${user.full_name || user.email} a «${ROLE_LABEL[role]}»?`)) return;
    try {
      await User.update(user.id, { role, ...(role === 'organizer' ? { can_upload_routes: true } : {}) });
      if (role === 'admin') { setSelectedUserId(""); setSelectedUserIdTeams(""); }
      await loadData();
    } catch (error) { alert(error.message || (en ? 'Error changing the user type.' : 'Error al cambiar el tipo de usuario.')); }
  };
  const handleDeleteUser = async (user) => {
    if (user.id === me?.id) return;
    if (!confirm(en ? `Delete the user ${user.email}? They will no longer be able to sign in.` : `¿Borrar el usuario ${user.email}? Ya no podrá entrar en la app.`)) return;
    try {
      await User.delete(user.id);
      if (selectedUserId === user.id) setSelectedUserId("");
      if (selectedUserIdTeams === user.id) setSelectedUserIdTeams("");
      await loadData();
    } catch (error) { alert(error.message || (en ? 'Error deleting the user.' : 'Error al borrar el usuario.')); }
  };
  const handleCreateUser = async (event) => {
    event.preventDefault();
    setSavingNewUser(true); setNewUserError("");
    try {
      if (newUser.password.length < 10) throw new Error(en ? 'The password needs at least 10 characters.' : 'La contraseña necesita al menos 10 caracteres.');
      if (allUsers.some((u) => String(u.email).toLowerCase() === newUser.email.trim().toLowerCase())) throw new Error(en ? 'There is already a user with that email.' : 'Ya existe un usuario con ese email.');
      await User.create({ email: newUser.email.trim().toLowerCase(), full_name: newUser.full_name.trim() || newUser.email.trim(), password: newUser.password, role: newUser.role, can_upload_routes: newUser.role !== 'user' });
      setNewUser(null);
      await loadData();
    } catch (error) { setNewUserError(error.message); } finally { setSavingNewUser(false); }
  };

  // NEW: Toggle upload routes permission
  const handleToggleUploadPermission = async (userId, currentValue) => {
    const newValue = !currentValue;
    const confirmMessage = newValue 
      ? (en ? 'Allow this user to upload their own routes?' : "¿Permitir que este usuario suba sus propias rutas?")
      : (en ? 'Remove route upload permission?' : "¿Quitar permiso para subir rutas?");
    
    if (confirm(confirmMessage)) {
      try {
        await User.update(userId, { can_upload_routes: newValue });
        await loadData();
      } catch (error) {
        console.error("Error updating upload permission:", error);
        alert(en ? 'Error changing route upload permission.' : 'Error al cambiar el permiso de subida de rutas');
      }
    }
  };

  // Permiso para añadir/borrar corredores y dispositivos de sus equipos («Mi equipo»).
  const handleToggleRunnerPermission = async (userId, currentValue) => {
    const newValue = !currentValue;
    const confirmMessage = newValue
      ? (en ? 'Allow this user to add and delete runners and devices of their teams?' : '¿Permitir que este usuario añada y borre corredores y dispositivos de sus equipos?')
      : (en ? 'Remove permission to manage runners?' : '¿Quitar el permiso para gestionar corredores?');
    if (confirm(confirmMessage)) {
      try {
        await User.update(userId, { can_manage_runners: newValue });
        await loadData();
      } catch (error) {
        console.error("Error updating runner permission:", error);
        alert(en ? 'Error changing runner permission.' : 'Error al cambiar el permiso de corredores');
      }
    }
  };

  if (isLoading) {
    return (
      <div className="text-center py-12">
        <div className="w-12 h-12 border-4 border-slate-300 border-t-blue-600 rounded-full animate-spin mx-auto mb-4"></div>
        <p className="text-slate-500">{en ? 'Loading users...' : 'Cargando usuarios...'}</p>
      </div>
    );
  }

  const uq = userQuery.trim().toLowerCase();
  const matchesQuery = (u) => !uq || `${u.full_name || ''} ${u.email || ''}`.toLowerCase().includes(uq);
  const adminUsers = allUsers.filter(u => u.role === 'admin' && matchesQuery(u));
  const regularUsers = allUsers.filter(u => u.role !== 'admin' && matchesQuery(u))
    .sort((a, b) => (a.role === 'organizer' ? 0 : 1) - (b.role === 'organizer' ? 0 : 1) || String(a.full_name || a.email).localeCompare(String(b.full_name || b.email), 'es'));

  return (
    <div className="max-w-7xl mx-auto py-5 sm:py-6 px-4 sm:px-6">
      <div className="flex justify-between items-center mb-5">
        <div>
          <h1 className="text-3xl font-bold text-slate-800 flex items-center gap-3">
            <Users className="w-8 h-8 text-[#0F3D7A]" />
            {en ? 'User Management' : 'Gestión de Usuarios'}
          </h1>
          <p className="text-slate-500 text-sm sm:text-base">
            {en ? 'Manage roles, route upload permissions, and route and team access for each user.' : 'Gestiona roles, permisos de subida de rutas y acceso a rutas y equipos para cada usuario.'}
          </p>
        </div>
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <label className="flex h-10 min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-[#E3E7ED] bg-white px-3 sm:max-w-sm">
          <Search className="h-4 w-4 shrink-0 text-[#5B6474]" />
          <input type="search" value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder={en ? 'Search user…' : 'Buscar usuario…'} aria-label={en ? 'Search user' : 'Buscar usuario'}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none" style={{ height: '100%', border: 0, padding: 0 }} />
        </label>
        <Button className="ml-auto h-10 bg-[#0F3D7A] hover:bg-[#0B2F5E]" onClick={() => { setNewUserError(""); setNewUser({ full_name: '', email: '', password: '', role: 'user' }); }}>
          <UserPlus className="w-4 h-4 mr-2" />{en ? 'New user' : 'Nuevo usuario'}
        </Button>
      </div>
      {newUser && (
        <div className="fixed inset-0 z-[3000] flex items-end justify-center bg-[#111827]/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={en ? 'New user' : 'Nuevo usuario'}>
          <form onSubmit={handleCreateUser} className="w-full max-w-md space-y-3 rounded-[22px] bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[13px] bg-[#E3ECF8] text-[#0F3D7A]"><UserPlus className="h-5 w-5" /></span>
              <h2 className="flex-1 text-xl font-bold">{en ? 'New user' : 'Nuevo usuario'}</h2>
              <button type="button" onClick={() => setNewUser(null)} aria-label={en ? 'Close' : 'Cerrar'} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[#F3F5F8]"><X className="h-5 w-5" /></button>
            </div>
            <div>
              <span className="mb-1.5 block text-xs font-semibold text-[#5B6474]">{en ? 'Type' : 'Tipo de usuario'}</span>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup">
                {[['user', en ? 'User' : 'Usuario', Users], ['organizer', en ? 'Organiser' : 'Organizador', Flag], ['admin', 'Admin', Shield]].map(([value, label, Icon]) => (
                  <button key={value} type="button" role="radio" aria-checked={newUser.role === value} onClick={() => setNewUser({ ...newUser, role: value })}
                    className={`flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-bold ${newUser.role === value ? 'border-[#0F3D7A] bg-[#E3ECF8] text-[#0F3D7A]' : 'border-[#E3E7ED] text-[#5B6474]'}`}>
                    <Icon className="h-4 w-4" />{label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-[#5B6474]">{newUser.role === 'organizer' ? (en ? 'Creates and runs their own races and sends messages to the teams.' : 'Crea y lleva sus propias carreras y manda mensajes a los equipos.') : newUser.role === 'admin' ? (en ? 'Full access to everything.' : 'Acceso completo a todo.') : (en ? 'A team: their routes and runners, with the access you give them.' : 'Un equipo: sus rutas y corredores, con los accesos que le des.')}</p>
            </div>
            <label className="block text-xs font-semibold text-[#5B6474]">{en ? 'Name' : 'Nombre'}<input className="mt-1 h-11 w-full rounded-xl border border-[#E3E7ED] px-3 text-[15px]" value={newUser.full_name} onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })} /></label>
            <label className="block text-xs font-semibold text-[#5B6474]">Email<input type="email" required className="mt-1 h-11 w-full rounded-xl border border-[#E3E7ED] px-3 text-[15px]" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} /></label>
            <label className="block text-xs font-semibold text-[#5B6474]">{en ? 'Password (10+ characters)' : 'Contraseña (mín. 10 caracteres)'}<input type="password" required minLength={10} autoComplete="new-password" className="mt-1 h-11 w-full rounded-xl border border-[#E3E7ED] px-3 text-[15px]" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} /></label>
            {newUserError && <p className="text-sm text-red-600" role="alert">{newUserError}</p>}
            <Button type="submit" disabled={savingNewUser} className="h-12 w-full bg-[#0F3D7A] text-[15px] hover:bg-[#0B2F5E]">{savingNewUser ? <Loader2 className="h-4 w-4 animate-spin" /> : <><UserPlus className="w-4 h-4 mr-2" />{en ? 'Create user' : 'Crear usuario'}</>}</Button>
          </form>
        </div>
      )}


      {/* Dos columnas: usuarios a la izquierda, permisos a la derecha */}
      <div className="grid gap-5 md:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] md:items-start">
        <div className="space-y-5">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#0F3D7A]" />
              {en ? 'Administrators' : 'Administradores'} ({adminUsers.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {adminUsers.map((user) => (
                <div key={user.id} className="flex items-center justify-between gap-3 p-3 bg-white rounded-xl border border-[#E3E7ED]">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E3ECF8] text-xs font-bold text-[#0F3D7A]">{(user.full_name || user.email || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800">{user.full_name} <span className="ml-1 rounded-full bg-[#E3ECF8] px-2 py-0.5 text-[10px] font-semibold text-[#0F3D7A]">Admin</span></p>
                      <p className="truncate text-sm text-slate-500">{user.email}</p>
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => handleToggleUserRole(user.id, user.role)} className="text-slate-500 hover:text-amber-600" title={en ? 'Revoke administrator permissions' : 'Revocar permisos de administrador'}>
                    <UserMinus className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* NEW: Usuarios Regulares con permisos de subida */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="w-5 h-5 text-[#0F3D7A]" />
              {en ? 'Regular Users' : 'Usuarios Regulares'} ({regularUsers.length})
            </CardTitle>
            <CardDescription>
              {en ? 'Manage individual permissions for each user' : 'Gestiona permisos individuales de cada usuario'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {regularUsers.map((user) => (
                <div
                  key={user.id}
                  role="button"
                  tabIndex={0}
                  onClick={(event) => { if (!event.target.closest('button, select')) { setSelectedUserId(user.id); setSelectedUserIdTeams(user.id); } }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { setSelectedUserId(user.id); setSelectedUserIdTeams(user.id); } }}
                  className={`flex flex-col p-3 rounded-xl border gap-2.5 cursor-pointer transition-colors ${selectedUserId === user.id ? 'bg-[#E3ECF8] border-[#C9D8EF]' : 'bg-white border-[#E3E7ED] hover:bg-[#F7F8FA]'}`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3F5F8] text-xs font-bold text-[#374151]">{(user.full_name || user.email || '?').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-slate-800 truncate">{user.full_name}</p>
                    <p className="text-sm text-slate-500 truncate">{user.email}</p>
                    {user.role === 'organizer' && (
                      <Badge className="mt-1 mr-1 bg-[#FFF1D6] text-[#8A4B00] border-transparent hover:bg-[#FFF1D6]">
                        {en ? 'Race organiser' : 'Organizador de carrera'}
                      </Badge>
                    )}
                    {user.can_upload_routes && (
                      <Badge className="mt-1 bg-[#E7F6EC] text-[#15803D] border-transparent hover:bg-[#E7F6EC]">
                        {en ? 'Can upload routes' : 'Puede subir rutas'}
                      </Badge>
                    )}
                    {user.can_manage_runners && (
                      <Badge className="mt-1 ml-1 bg-[#E3ECF8] text-[#0F3D7A] border-transparent hover:bg-[#E3ECF8]">
                        {en ? 'Manages runners' : 'Gestiona corredores'}
                      </Badge>
                    )}
                  </div>
                  <button type="button" onClick={() => handleDeleteUser(user)} aria-label={en ? 'Delete user' : 'Borrar usuario'} title={en ? 'Delete user' : 'Borrar usuario'}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9AA3AF] hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                  <div className="flex gap-2 pl-12">
                    <Button
                      onClick={() => handleToggleUploadPermission(user.id, user.can_upload_routes)}
                      variant={user.can_upload_routes ? "default" : "outline"}
                      size="sm"
                      className={`h-8 flex-1 rounded-lg px-2 text-xs ${user.can_upload_routes ? "bg-[#0F3D7A] hover:bg-[#0B2F5E] text-white" : ""}`}
                    >
                      <Upload className="w-4 h-4 mr-2" />
                      {user.can_upload_routes ? "Subida Activa" : "Activar Subida"}
                    </Button>
                    <Button
                      onClick={() => handleToggleRunnerPermission(user.id, user.can_manage_runners)}
                      variant={user.can_manage_runners ? "default" : "outline"}
                      size="sm"
                      className={`h-8 flex-1 rounded-lg px-2 text-xs ${user.can_manage_runners ? "bg-[#0F3D7A] hover:bg-[#0B2F5E] text-white" : ""}`}
                      title={en ? 'Add and delete runners and devices of their teams' : 'Añadir y borrar corredores y dispositivos de sus equipos'}
                    >
                      <UserCheck className="w-4 h-4 mr-2" />
                      {user.can_manage_runners ? (en ? "Runners on" : "Corredores: Sí") : (en ? "Allow runners" : "Corredores: No")}
                    </Button>
                    <select value={user.role || 'user'} onChange={(e) => handleSetRole(user, e.target.value)} aria-label={en ? 'User type' : 'Tipo de usuario'}
                      className="h-8 flex-1 rounded-lg border border-[#E3E7ED] bg-white px-2 text-xs font-semibold text-[#111827]">
                      <option value="user">{en ? 'User' : 'Usuario'}</option>
                      <option value="organizer">{en ? 'Organiser' : 'Organizador'}</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        </div>
        <Card className="md:sticky md:top-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[#0F3D7A]" />
              {en ? 'Manage User Permissions' : 'Gestionar Permisos de Usuarios'}
            </CardTitle>
            <CardDescription>
                {en ? 'Select a regular user to manage route and team access.' : 'Selecciona un usuario regular para gestionar el acceso a rutas y equipos.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="routes" className="w-full">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="routes" className="flex items-center gap-2">
                  <RouteIcon className="w-4 h-4" />
                  {en ? 'Route Access' : 'Acceso a Rutas'}
                </TabsTrigger>
                <TabsTrigger value="teams" className="flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  {en ? 'Team Access' : 'Acceso a Equipos'}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="routes" className="mt-6">
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row gap-4 items-center">
                      <Select value={selectedUserId} onValueChange={setSelectedUserId}>
                          <SelectTrigger className="flex-1">
                              <SelectValue placeholder={en ? 'Select a user...' : 'Selecciona un usuario...'} />
                          </SelectTrigger>
                          <SelectContent>
                              {regularUsers.map(user => (
                                  <SelectItem key={user.id} value={user.id}>{user.full_name} ({user.email})</SelectItem>
                              ))}
                          </SelectContent>
                      </Select>
                      {selectedUserId && (
                          <Button onClick={() => handleToggleUserRole(selectedUserId, 'user')} variant="outline" size="sm" className="w-full sm:w-auto">
                              <Shield className="mr-2 h-4 w-4 text-[#0F3D7A]"/> Promover a Admin
                          </Button>
                      )}
                  </div>

                  <AnimatePresence>
                  {selectedUserId && (
                      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="pt-4 border-t border-slate-200 space-y-4">
                          <div className="flex justify-between items-center">
                              <h4 className="font-medium text-slate-700">{en ? 'Manage Route Access' : 'Gestionar Acceso a Rutas'}</h4>
                          </div>
                          
                          <AccessPicker
                            items={allRoutes}
                            allowedIds={allowedRouteIds}
                            setAllowedIds={setAllowedRouteIds}
                            en={en}
                            kind="routes"
                            meta={(route) => (Number.isFinite(Number(route.total_distance)) ? `${Number(route.total_distance).toFixed(1)} km` : '')}
                          />

                          <div className="flex justify-end">
                              <Button onClick={handleSavePermissions} disabled={isSaving}>
                                  {isSaving ? (<div className="flex items-center gap-2"><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>{en ? 'Saving...' : 'Guardando...'}</div>) : (<><Save className="w-4 h-4 mr-2" />{en ? 'Save Changes' : 'Guardar Cambios'}</>)}
                              </Button>
                          </div>
                      </motion.div>
                  )}
                  </AnimatePresence>
                </div>
              </TabsContent>

              <TabsContent value="teams" className="mt-6">
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row gap-4 items-center">
                      <Select value={selectedUserIdTeams} onValueChange={setSelectedUserIdTeams}>
                          <SelectTrigger className="flex-1">
                              <SelectValue placeholder={en ? 'Select a user...' : 'Selecciona un usuario...'} />
                          </SelectTrigger>
                          <SelectContent>
                              {regularUsers.map(user => (
                                  <SelectItem key={user.id} value={user.id}>{user.full_name} ({user.email})</SelectItem>
                              ))}
                          </SelectContent>
                      </Select>
                      {selectedUserIdTeams && (
                          <Button onClick={() => handleToggleUserRole(selectedUserIdTeams, 'user')} variant="outline" size="sm" className="w-full sm:w-auto">
                              <Shield className="mr-2 h-4 w-4 text-[#0F3D7A]"/> Promover a Admin
                          </Button>
                      )}
                  </div>

                  <AnimatePresence>
                    {selectedUserIdTeams && (
                      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="pt-4 border-t border-slate-200 space-y-4">
                        <div className="flex justify-between items-center">
                          <h4 className="font-medium text-slate-700">{en ? 'Manage Team Access' : 'Gestionar Acceso a Equipos'}</h4>
                        </div>
                        
                        {(() => {
                          const selected = regularUsers.find((u) => u.id === selectedUserIdTeams);
                          if (!selected) return null;
                          return (
                            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-[#E3E7ED] bg-[#F7F8FA] p-3">
                              <span className="min-w-0">
                                <span className="block text-sm font-semibold text-[#111827]">{en ? 'Can add and delete runners' : 'Puede añadir y borrar corredores'}</span>
                                <span className="block text-xs text-[#5B6474]">{en ? 'In “My team”: create runners of these teams and register their devices in the tracker. Without it, they can only see them.' : 'En «Mi equipo»: crear corredores de estos equipos y dar de alta sus dispositivos en el tracker. Sin esto, solo puede verlos.'}</span>
                              </span>
                              <input type="checkbox" checked={Boolean(selected.can_manage_runners)} onChange={() => handleToggleRunnerPermission(selected.id, selected.can_manage_runners)} className="mt-1 h-5 w-5 shrink-0 accent-[#0F3D7A]" />
                            </label>
                          );
                        })()}

                        <AccessPicker
                          items={allTeams}
                          allowedIds={allowedTeamIds}
                          setAllowedIds={setAllowedTeamIds}
                          en={en}
                          kind="teams"
                          meta={(team) => team.description || ''}
                          swatch={(team) => team.color}
                        />

                        <div className="flex justify-end">
                          <Button onClick={handleSaveTeamPermissions} disabled={isSavingTeams}>
                            {isSavingTeams ? (<div className="flex items-center gap-2"><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>{en ? 'Saving...' : 'Guardando...'}</div>) : (<><Save className="w-4 h-4 mr-2" />{en ? 'Save Changes' : 'Guardar Cambios'}</>)}
                          </Button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
