// Cobertura de Location4Race a partir del corredor en vivo (servidor:
// withCoverage). «lost»: estaba grabando y no llegan posiciones; «recovering»:
// ha vuelto la cobertura y está mandando lo que guardó.
export function coverageStatus(runner, now = Date.now()) {
  if (!runner) return null;
  const queued = Number(runner.queued_reports) || 0;
  const reportMs = Number(runner.l4r_report_ms) || 0;
  if (queued > 1 && now - reportMs < 60000) return { kind: 'recovering', queued };
  const fix = Number(runner.fix_time_ms) || 0;
  if (runner.l4r_tracking && fix && now - fix > 60000 && now - fix < 8 * 3600 * 1000) return { kind: 'lost', since: fix };
  return null;
}

export const hhmm = (ms) => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

export function coverageLabel(status, en) {
  if (!status) return null;
  if (status.kind === 'recovering') return en ? `Recovering ${status.queued} points…` : `Recuperando ${status.queued} puntos…`;
  return en ? `No signal since ${hhmm(status.since)} · saving data` : `Sin cobertura desde ${hhmm(status.since)} · guardando datos`;
}
