
import React, { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { GpxTrack } from '@/entities/GpxTrack';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Upload, File, BarChart, AlertCircle, CheckCircle } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLanguage } from '../lib/LanguageContext';
import { parseGpx } from '@/lib/gpxTrackData.mjs';

// El análisis del GPX está en src/lib/gpxTrackData.mjs (compartido con Crear / editar ruta).

export default function UploadGpxPage() {
  const navigate = useNavigate();
  const { language } = useLanguage();
  const en = language === 'en';
  const [file, setFile] = useState(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);

  // Handle file selection
  const handleFileChange = useCallback((event) => {
    const selectedFile = event.target.files?.[0];
    if (selectedFile && selectedFile.name.toLowerCase().endsWith('.gpx')) {
      setFile(selectedFile);
      setName(selectedFile.name.replace(/\.gpx$/i, ''));
      setSuccess(false);
      setError(null);
    } else {
      setError('Solo se permiten archivos .gpx');
      setFile(null);
    }
  }, []);

  // Handle drag and drop
  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setIsDragActive(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    setIsDragActive(false);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setIsDragActive(false);
    
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile && droppedFile.name.toLowerCase().endsWith('.gpx')) {
      setFile(droppedFile);
      setName(droppedFile.name.replace(/\.gpx$/i, ''));
      setSuccess(false);
      setError(null);
    } else {
      setError('Solo se permiten archivos .gpx');
      setFile(null);
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) {
      setError('Por favor, selecciona un archivo GPX.');
      return;
    }
    setIsUploading(true);
    setError(null);
    setSuccess(false);

    try {
      const gpxData = await file.text();
      const trackData = parseGpx(gpxData);
      
      const newTrack = {
        name: name || 'Ruta sin nombre',
        description,
        gpx_data: gpxData,
        ...trackData,
        is_active: false,
        allowed_user_emails: [],
      };

      await GpxTrack.create(newTrack);
      
      // NUEVO: Limpiar cache de rutas para que se actualice la lista
      localStorage.removeItem('mirat_routes_cache');
      localStorage.removeItem('mirat_static_cache');
      console.log("Cache de rutas limpiado después de subir nueva ruta");
      
      setSuccess(true);
      setFile(null);
      setName('');
      setDescription('');
      
      // Opcional: Redirigir a la página de rutas después de un delay
      setTimeout(() => {
        window.location.href = '/Routes';
      }, 2000);
      
    } catch (parseError) {
      setError(`Error procesando el archivo GPX: ${parseError.message}`);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto py-8 px-4 sm:px-6">
      <Card className="bg-white border-[#E3E7ED] shadow-none">
        <CardHeader>
          <Button type="button" variant="ghost" className="w-fit -ml-2 text-slate-600" onClick={() => navigate(-1)}>
            ← {en ? 'Back' : 'Volver'}
          </Button>
          <CardTitle className="text-2xl font-bold text-slate-800 flex items-center gap-3">
            <Upload className="w-7 h-7 text-[#0F3D7A]" />
            {en ? 'Upload New GPX Route' : 'Subir Nueva Ruta GPX'}
          </CardTitle>
        </CardHeader>
        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-6">
            {success && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }} 
                animate={{ opacity: 1, y: 0 }} 
                className="bg-green-100 border-l-4 border-green-500 text-green-700 p-4 rounded-md flex items-center gap-3"
              >
                <CheckCircle className="w-5 h-5" />
                <div>
                  <p className="font-bold">{en ? 'Route uploaded successfully!' : '¡Ruta subida con éxito!'}</p>
                  <p className="text-sm">{en ? 'It is now available in the route library.' : 'Ya está disponible en la biblioteca de rutas.'}</p>
                </div>
              </motion.div>
            )}

            {/* File upload area */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`relative p-8 border-2 border-dashed rounded-[18px] text-center cursor-pointer transition-colors ${
                isDragActive ? 'border-[#1E5BB8] bg-[#E3ECF8]' : 'border-[#9DB8E0] bg-[#F1F6FD] hover:border-[#1E5BB8]'
              }`}
            >
              <input
                type="file"
                accept=".gpx"
                onChange={handleFileChange}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-md"><Upload className="w-7 h-7 text-[#0F3D7A]" /></span>
              {file ? (
                <div className="text-slate-700">
                  <p className="font-semibold">{en ? 'Selected file:' : 'Archivo seleccionado:'}</p>
                  <p className="flex items-center justify-center gap-2 mt-2">
                    <File className="w-4 h-4" /> {file.name}
                  </p>
                </div>
              ) : (
                <p className="text-slate-600 font-medium">
                  {isDragActive
                    ? 'Suelta el archivo aquí...'
                    : 'Arrastra y suelta un archivo .gpx aquí, o haz clic para seleccionarlo'}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="name" className="text-sm font-medium text-slate-700">
                {en ? 'Route name' : 'Nombre de la ruta'}
              </label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={en ? 'E.g. Mountain loop' : 'Ej: Vuelta a la Sierra'}
                required
                className="border-slate-300"
              />
            </div>
            
            <div className="space-y-2">
              <label htmlFor="description" className="text-sm font-medium text-slate-700">
                {en ? 'Description (optional)' : 'Descripción (opcional)'}
              </label>
              <Textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={en ? 'Add details about the route...' : 'Añade detalles sobre la ruta...'}
                className="border-slate-300"
              />
            </div>

            {error && (
              <motion.div 
                initial={{ opacity: 0 }} 
                animate={{ opacity: 1 }} 
                className="bg-red-100 border-l-4 border-red-500 text-red-700 p-4 rounded-md flex items-center gap-3"
              >
                <AlertCircle className="w-5 h-5" />
                <p>{error}</p>
              </motion.div>
            )}
          </CardContent>
          
          <CardFooter>
            <Button type="submit" disabled={isUploading} className="w-full bg-[#0F3D7A] hover:bg-[#0B2F5E]">
              {isUploading ? (
                <>
                  <BarChart className="w-4 h-4 mr-2 animate-spin" />
                  Procesando y Subiendo...
                </>
              ) : (en ? 'Save Route' : 'Guardar Ruta')}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
