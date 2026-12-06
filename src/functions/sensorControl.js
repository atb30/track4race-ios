import { base44 } from '@/api/base44Client';

// Sensores Bluetooth de un iPhone Location4Race: estado y órdenes remotas.
export const sensorControl = async (data = {}) =>
  (await base44.functions.invoke('sensorControl', data)).data;
