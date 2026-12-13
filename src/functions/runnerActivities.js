import { base44 } from '@/api/base44Client';

// Histórico de actividades por corredora (server/activities.mjs).
// action: 'list' | 'get' | 'bests'
export const runnerActivities = async (data = {}) =>
  (await base44.functions.invoke('runnerActivities', data)).data;
