import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserCheck, X, Save } from "lucide-react";
import { motion } from "framer-motion";
import { useLanguage } from "@/lib/LanguageContext";

export default function RunnerForm({ runner, teams, onSave, onCancel, defaultTeamId = "" }) {
  const { language } = useLanguage(); const en = language === 'en';
  const [formData, setFormData] = useState({
    name: "",
    device_id: "",
    team_id: defaultTeamId,
    phone_number: "",
    notes: "",
    is_active: true,
    ftp_watts: "",
    weight_kg: "",
    member_type: "rider",
    staff_role: ""
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (runner) {
      setFormData({
        name: runner.name || "",
        device_id: runner.device_id || "",
        team_id: runner.team_id || "",
        phone_number: runner.phone_number || "",
        notes: runner.notes || "",
        is_active: runner.is_active ?? true,
        ftp_watts: runner.ftp_watts ?? "",
        weight_kg: runner.weight_kg ?? "",
        member_type: runner.member_type === 'staff' ? 'staff' : 'rider',
        staff_role: runner.staff_role || ""
      });
    }
  }, [runner]);

  const validateForm = () => {
    const newErrors = {};
    
    if (!formData.name.trim()) {
      newErrors.name = en ? "Name is required" : "El nombre es requerido";
    }
    
    if (!formData.device_id.trim()) {
      newErrors.device_id = en ? "Device ID is required" : "El ID del dispositivo es requerido";
    }
    
    if (!formData.team_id) {
      newErrors.team_id = en ? "Select a team" : "Debe seleccionar un equipo";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    try {
      // FTP y peso: número o vacío (para IF, TSS y W/kg del histórico).
      const toNumber = (value) => { const n = Number(String(value).replace(',', '.')); return String(value).trim() && Number.isFinite(n) && n > 0 ? n : null; };
      const staff = formData.member_type === 'staff';
      await onSave({ ...formData, staff_role: staff ? formData.staff_role.trim() : '', ftp_watts: staff ? null : toNumber(formData.ftp_watts), weight_kg: staff ? null : toNumber(formData.weight_kg) });
    } catch (error) {
      console.error("Error saving runner:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleInputChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    // Clear error when user starts typing
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: "" }));
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4 z-50"
    >
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 20, opacity: 0 }}
        className="w-full max-w-md"
      >
        <Card className="t4r-modal-card bg-white border-slate-200 text-slate-800">
          <CardHeader className="flex flex-row items-center justify-between border-b border-slate-200">
            <CardTitle className="flex items-center gap-2 text-slate-800">
              <UserCheck className="w-5 h-5 text-[#0F3D7A]" />
              {formData.member_type === 'staff'
                ? (runner ? (en ? "Edit staff member" : "Editar miembro del staff") : (en ? "New staff member" : "Nuevo miembro del staff"))
                : (runner ? (en ? "Edit Runner" : "Editar Corredor") : (en ? "New Runner" : "Nuevo Corredor"))}
            </CardTitle>
            <Button variant="ghost" size="icon" onClick={onCancel} className="text-slate-500 hover:text-slate-800">
              <X className="w-4 h-4" />
            </Button>
          </CardHeader>
          <form onSubmit={handleSubmit}>
            <CardContent className="p-6 space-y-4">
              {/* Tipo de miembro: corredora o staff (auxiliar, mecánico, coche…). El staff
                  lleva Location4Race y se le pueden mandar mensajes desde la navegación. */}
              <div>
                <Label className="text-slate-600">{en ? 'Type' : 'Tipo'}</Label>
                <div className="mt-1 grid grid-cols-2 gap-2" role="radiogroup">
                  {[['rider', en ? 'Runner' : 'Corredor/a'], ['staff', 'Staff']].map(([value, label]) => (
                    <button key={value} type="button" role="radio" aria-checked={formData.member_type === value}
                      onClick={() => handleInputChange("member_type", value)}
                      className={`rounded-xl border px-3 py-2 text-sm font-semibold ${formData.member_type === value ? 'border-[#0F3D7A] bg-[#0F3D7A]/10 text-[#0F3D7A]' : 'border-slate-300 text-slate-600'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {formData.member_type === 'staff' && <p className="mt-1 text-xs text-slate-500">{en ? 'Staff carry Location4Race and you can message them from navigation.' : 'El staff lleva Location4Race y puedes enviarle mensajes desde la navegación.'}</p>}
              </div>
              <div>
                <Label htmlFor="name" className="text-slate-600">
                  {formData.member_type === 'staff' ? (en ? 'Name' : 'Nombre') : (en ? 'Runner Name' : 'Nombre del Corredor')} *
                </Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => handleInputChange("name", e.target.value)}
                  className={`border-slate-300 ${errors.name ? 'border-red-500' : ''}`}
                  placeholder={en ? 'E.g. John Smith' : 'Ej: Juan Pérez'}
                />
                {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
              </div>

              <div>
                <Label htmlFor="device_id" className="text-slate-600">
                  {en ? 'GPS Device ID' : 'ID del Dispositivo GPS'} *
                </Label>
                <Input
                  id="device_id"
                  value={formData.device_id}
                  onChange={(e) => handleInputChange("device_id", e.target.value)}
                  className={`border-slate-300 font-mono ${errors.device_id ? 'border-red-500' : ''}`}
                  placeholder={en ? 'E.g. GPS001, IMEI123456789' : 'Ej: GPS001, IMEI123456789'}
                />
                {errors.device_id && <p className="text-red-500 text-xs mt-1">{errors.device_id}</p>}
                <p className="text-xs text-slate-500 mt-1">
                  {en ? 'Enter the Traccar uniqueId / IMEI. Do not use the Track&Race record ID.' : 'Introduce el uniqueId / IMEI de Traccar. No uses el ID interno del registro de Track&Race.'}
                </p>
              </div>

              <div>
                <Label htmlFor="team_id" className="text-slate-600">
                  {en ? 'Team' : 'Equipo'} *
                </Label>
                <Select 
                  value={formData.team_id} 
                  onValueChange={(value) => handleInputChange("team_id", value)}
                >
                  <SelectTrigger className={`border-slate-300 ${errors.team_id ? 'border-red-500' : ''}`}>
                    <SelectValue placeholder={en ? 'Select a team...' : 'Selecciona un equipo...'} />
                  </SelectTrigger>
                  <SelectContent>
                    {teams.map((team) => (
                      <SelectItem key={team.id} value={team.id}>
                        <div className="flex items-center gap-2">
                          <div 
                            className="w-3 h-3 rounded-full" 
                            style={{ backgroundColor: team.color }}
                          ></div>
                          {team.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.team_id && <p className="text-red-500 text-xs mt-1">{errors.team_id}</p>}
              </div>

              {formData.member_type === 'staff' ? (
              <div>
                <Label htmlFor="staff_role" className="text-slate-600">{en ? 'Role' : 'Función'}</Label>
                <Input id="staff_role" value={formData.staff_role} maxLength={40}
                  onChange={(e) => handleInputChange("staff_role", e.target.value)} className="border-slate-300"
                  placeholder={en ? 'E.g. Mechanic, Soigneur, Car 2' : 'Ej: Mecánico, Auxiliar, Coche 2'} />
              </div>
              ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ftp_watts" className="text-slate-600">FTP (W)</Label>
                  <Input id="ftp_watts" type="number" inputMode="numeric" min="1" value={formData.ftp_watts}
                    onChange={(e) => handleInputChange("ftp_watts", e.target.value)} className="border-slate-300" placeholder={en ? 'E.g. 245' : 'Ej: 245'} />
                </div>
                <div>
                  <Label htmlFor="weight_kg" className="text-slate-600">{en ? 'Weight (kg)' : 'Peso (kg)'}</Label>
                  <Input id="weight_kg" type="number" inputMode="decimal" min="1" step="0.1" value={formData.weight_kg}
                    onChange={(e) => handleInputChange("weight_kg", e.target.value)} className="border-slate-300" placeholder={en ? 'E.g. 58' : 'Ej: 58'} />
                </div>
                <p className="col-span-2 -mt-1 text-xs text-slate-500">{en ? 'Used for IF, TSS and W/kg in the activity history.' : 'Para el IF, el TSS y los W/kg del histórico de actividades.'}</p>
              </div>
              )}

              <div>
                <Label htmlFor="phone_number" className="text-slate-600">
                  {en ? 'Phone Number' : 'Número de Teléfono'}
                </Label>
                <Input
                  id="phone_number"
                  value={formData.phone_number}
                  onChange={(e) => handleInputChange("phone_number", e.target.value)}
                  className="border-slate-300"
                  placeholder={en ? 'E.g. +34 600 123 456' : 'Ej: +34 600 123 456'}
                />
              </div>

              <div>
                <Label htmlFor="notes" className="text-slate-600">
                  {en ? 'Additional Notes' : 'Notas Adicionales'}
                </Label>
                <Textarea
                  id="notes"
                  value={formData.notes}
                  onChange={(e) => handleInputChange("notes", e.target.value)}
                  className="border-slate-300 h-20"
                  placeholder={en ? 'Additional information about the runner...' : 'Información adicional sobre el corredor...'}
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="is_active"
                  checked={formData.is_active}
                  onChange={(e) => handleInputChange("is_active", e.target.checked)}
                  className="w-4 h-4 text-[#0F3D7A] bg-slate-100 border-slate-300 rounded focus:ring-blue-500"
                />
                <Label htmlFor="is_active" className="text-slate-600 cursor-pointer">
                  {en ? 'Active runner' : 'Corredor activo'}
                </Label>
              </div>
            </CardContent>
            <div className="p-6 pt-0 flex gap-3">
              <Button type="button" variant="outline" onClick={onCancel} className="flex-1" disabled={isSubmitting}>
                {en ? 'Cancel' : 'Cancelar'}
              </Button>
              <Button type="submit" className="flex-1 bg-[#0F3D7A] hover:bg-[#0B2F5E]" disabled={isSubmitting}>
                {isSubmitting ? (en ? "Saving..." : "Guardando...") : (
                  <>
                    <Save className="w-4 h-4 mr-2" />
                    {runner ? (en ? "Update" : "Actualizar") : (en ? "Create" : "Crear")}
                  </>
                )}
              </Button>
            </div>
          </form>
        </Card>
      </motion.div>
    </motion.div>
  );
}
