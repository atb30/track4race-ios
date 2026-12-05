// Histórico de posiciones (RunnerLocation) sin bloquear las respuestas.
//
// - Las posiciones se encolan en memoria y se escriben en lote cada pocos
//   segundos, AÑADIENDO líneas a un archivo JSONL (una posición por línea).
//   No se lee ni reescribe db.json.
// - Duplicados: un índice en memoria con las claves (ruta|corredor|hora) de
//   las últimas 48 h. No recorre todo el histórico.
// - Los registros antiguos que ya estuvieran en db.json siguen visibles al
//   listar RunnerLocation.
import fs from 'node:fs';
import readline from 'node:readline';

const KEY_TTL_MS = 48 * 3600 * 1000;

export const historyKey = (record) => `${record.route_id}|${record.runner_id}|${record.recorded_at}`;

export class RunnerHistory {
  constructor({ file, flushMs = 3000, legacyRecords = () => [], logger = console } = {}) {
    this.file = file;
    this.flushMs = flushMs;
    this.legacyRecords = legacyRecords;
    this.logger = logger;
    this.queue = [];
    this.keys = new Map(); // clave -> momento (ms) de la posición
    this.loading = null;
    this.flushing = null;
    this.timer = null;
  }

  async init() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const cutoff = Date.now() - KEY_TTL_MS;
      const remember = (record) => {
        const at = Date.parse(record?.recorded_at || '');
        if (Number.isFinite(at) && at >= cutoff) this.keys.set(historyKey(record), at);
      };
      for (const record of this.legacyRecords() || []) remember(record);
      if (fs.existsSync(this.file)) {
        const lines = readline.createInterface({ input: fs.createReadStream(this.file, 'utf8'), crlfDelay: Infinity });
        for await (const line of lines) {
          if (!line.trim()) continue;
          try { remember(JSON.parse(line)); } catch { /* línea dañada: se ignora */ }
        }
      }
    })();
    return this.loading;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.flush().catch((error) => this.logger.warn?.(`Histórico: ${error.message}`)); }, this.flushMs);
    this.timer.unref?.();
    this.pruneTimer = setInterval(() => this.prune(), 3600 * 1000);
    this.pruneTimer.unref?.();
  }

  prune(now = Date.now()) {
    for (const [key, at] of this.keys) if (now - at > KEY_TTL_MS) this.keys.delete(key);
  }

  // Devuelve true si se encola (no era duplicado).
  add(record) {
    const key = historyKey(record);
    if (this.keys.has(key)) return false;
    const at = Date.parse(record.recorded_at || '');
    this.keys.set(key, Number.isFinite(at) ? at : Date.now());
    this.queue.push(record);
    return true;
  }

  async flush() {
    if (this.flushing) return this.flushing;
    if (!this.queue.length) return undefined;
    const batch = this.queue.splice(0, this.queue.length);
    this.flushing = fs.promises.appendFile(this.file, batch.map((record) => JSON.stringify(record)).join('\n') + '\n', 'utf8')
      .catch((error) => { this.queue.unshift(...batch); throw error; })
      .finally(() => { this.flushing = null; });
    return this.flushing;
  }

  // Para el listado de la entidad RunnerLocation (lectura bajo demanda).
  async readAll() {
    await this.flush().catch(() => {});
    const records = [...(this.legacyRecords() || [])];
    if (fs.existsSync(this.file)) {
      const lines = readline.createInterface({ input: fs.createReadStream(this.file, 'utf8'), crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.trim()) continue;
        try { records.push(JSON.parse(line)); } catch { /* línea dañada */ }
      }
    }
    return records;
  }
}
