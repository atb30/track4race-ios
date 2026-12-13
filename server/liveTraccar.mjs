// Conexión en vivo con Traccar.
//
// - Una sola sesión (cookie) reutilizada; si caduca (401) se vuelve a iniciar.
// - WebSocket /api/socket con el WebSocket nativo de Node 22; si se cae,
//   reconecta con espera creciente (1 s, 2 s, 4 s… hasta 30 s).
// - Guarda en memoria el último dispositivo y la última posición de cada uno.
//   Las posiciones con fixTime más antiguo que la que ya hay se ignoran para
//   el vivo (son las que Location4Race reenvía en diferido), pero se avisan
//   aparte (`history`) para poder guardarlas en el histórico.
import { EventEmitter } from 'node:events';

const fixTimeMs = (position) => {
  const value = Date.parse(position?.fixTime || position?.deviceTime || position?.serverTime || '');
  return Number.isFinite(value) ? value : 0;
};

export function normalizeTraccarBaseUrl(url) {
  return String(url || '').replace(/\/+$/, '').replace(/\/login\/?$/, '').replace(/\/api\/?$/, '');
}

export class TraccarLive extends EventEmitter {
  constructor({ url, user, password, logger = console, WebSocketImpl = globalThis.WebSocket, fetchImpl = globalThis.fetch } = {}) {
    super();
    this.baseUrl = normalizeTraccarBaseUrl(url);
    this.user = user;
    this.password = password;
    this.logger = logger;
    this.WebSocketImpl = WebSocketImpl;
    this.fetch = fetchImpl;
    this.cookie = null;
    this.loginPromise = null;
    this.devices = new Map();   // deviceId -> dispositivo de Traccar
    this.positions = new Map(); // deviceId -> última posición de Traccar
    this.socket = null;
    this.backoffMs = 1000;
    this.reconnectTimer = null;
    this.stopped = false;
    this.ready = false;
    this.readyPromise = null;
    this.socketConnected = false;
    this.lastMessageAt = 0;
  }

  get configured() { return Boolean(this.baseUrl && this.user && this.password); }

  async login() {
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = (async () => {
      const response = await this.fetch(`${this.baseUrl}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ email: this.user, password: this.password }),
      });
      if (!response.ok) throw Object.assign(new Error(`Autenticación Traccar fallida (${response.status})`), { status: 502 });
      const setCookie = response.headers.get('set-cookie');
      if (!setCookie) throw Object.assign(new Error('Traccar no devolvió sesión'), { status: 502 });
      // Solo el par nombre=valor (JSESSIONID=...), sin atributos.
      this.cookie = setCookie.split(',').map((part) => part.split(';')[0].trim()).filter((part) => part.includes('=')).join('; ');
      return this.cookie;
    })();
    try { return await this.loginPromise; } finally { this.loginPromise = null; }
  }

  // Petición a la API reutilizando la sesión; si caduca, se renueva una vez.
  async request(path, options = {}, retry = true) {
    if (!this.cookie) await this.login();
    const response = await this.fetch(`${this.baseUrl}${path}`, {
      ...options,
      headers: { Accept: 'application/json', ...(options.headers || {}), Cookie: this.cookie },
    });
    if (response.status === 401 && retry) {
      this.cookie = null;
      await this.login();
      return this.request(path, options, false);
    }
    return response;
  }

  async requestJson(path, options = {}) {
    const response = await this.request(path, options);
    if (!response.ok) throw Object.assign(new Error(`Traccar respondió ${response.status} en ${path}`), { status: 502 });
    return response.json();
  }

  // Carga inicial (y tras cada reconexión) por REST, por si el socket no
  // manda el estado completo o se perdieron mensajes mientras estaba caído.
  async resync() {
    const [devices, positions] = await Promise.all([this.requestJson('/api/devices'), this.requestJson('/api/positions')]);
    this.applyDevices(devices);
    this.applyPositions(positions);
    this.ready = true;
  }

  // Posiciones guardadas en Traccar de un dispositivo entre dos instantes
  // (para rellenar lo que llegó mientras este servidor estaba parado).
  async positionsBetween(deviceId, from, to) {
    const query = new URLSearchParams({ deviceId: String(deviceId), from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    return this.requestJson(`/api/positions?${query}`);
  }

  ensureReady() {
    if (this.ready) return Promise.resolve();
    if (!this.readyPromise) {
      this.readyPromise = this.resync().finally(() => { this.readyPromise = null; });
    }
    return this.readyPromise;
  }

  applyDevices(devices = []) {
    const changed = [];
    for (const device of devices) {
      if (!device || device.id === undefined) continue;
      const previous = this.devices.get(device.id);
      this.devices.set(device.id, { ...(previous || {}), ...device });
      if (!previous || previous.status !== device.status || previous.name !== device.name || previous.uniqueId !== device.uniqueId) changed.push(device.id);
    }
    if (changed.length) this.emit('devices', changed);
  }

  applyPositions(positions = []) {
    const changed = [];
    const late = [];
    const accepted = [];
    for (const position of positions) {
      if (!position || position.deviceId === undefined) continue;
      const current = this.positions.get(position.deviceId);
      const incoming = fixTimeMs(position);
      if (current && incoming < fixTimeMs(current)) { late.push(position); continue; }
      if (current && incoming === fixTimeMs(current) && current.id === position.id) continue;
      this.positions.set(position.deviceId, position);
      changed.push(position.deviceId);
      accepted.push(position);
    }
    if (changed.length) this.emit('positions', changed);
    // Todas las posiciones (no solo la última de cada dispositivo del lote):
    // el histórico de actividades necesita cada una.
    const forHistory = [...late, ...accepted];
    if (forHistory.length) this.emit('history', forHistory);
  }

  socketUrl() {
    return `${this.baseUrl.replace(/^http/i, 'ws')}/api/socket`;
  }

  async start() {
    if (!this.configured || this.stopped) return;
    // Red de seguridad: un resync por REST cada minuto por si el socket se
    // quedó mudo sin cerrarse.
    if (!this.safetyTimer) {
      this.safetyTimer = setInterval(() => {
        this.resync().catch((error) => this.logger.warn?.(`Traccar en vivo: resync periódico falló (${error.message})`));
      }, 60000);
      this.safetyTimer.unref?.();
    }
    try {
      await this.login();
      await this.resync();
      this.connectSocket();
    } catch (error) {
      this.logger.warn?.(`Traccar en vivo: ${error.message}`);
      this.scheduleReconnect();
    }
  }

  connectSocket() {
    if (this.stopped || !this.WebSocketImpl) return;
    let socket;
    try {
      // El WebSocket de Node (undici) admite cabeceras; así va la cookie de sesión.
      socket = new this.WebSocketImpl(this.socketUrl(), { headers: { Cookie: this.cookie } });
    } catch (error) {
      this.logger.warn?.(`Traccar en vivo: no se pudo abrir el socket (${error.message})`);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.addEventListener('open', () => {
      this.socketConnected = true;
      this.backoffMs = 1000;
      this.lastMessageAt = Date.now();
      this.emit('status', { connected: true });
      // Recuperar lo que pudo cambiar mientras el socket estaba caído.
      this.resync().catch((error) => this.logger.warn?.(`Traccar en vivo: resync falló (${error.message})`));
    });
    socket.addEventListener('message', (event) => {
      this.lastMessageAt = Date.now();
      let data;
      try { data = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString()); } catch { return; }
      if (Array.isArray(data.devices)) this.applyDevices(data.devices);
      if (Array.isArray(data.positions)) this.applyPositions(data.positions);
    });
    const onDown = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.socketConnected) this.emit('status', { connected: false });
      this.socketConnected = false;
      this.scheduleReconnect();
    };
    socket.addEventListener('close', onDown);
    socket.addEventListener('error', onDown);
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const wait = this.backoffMs;
    this.backoffMs = Math.min(30000, this.backoffMs * 2);
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        // Una sesión caducada hace fallar el socket: se renueva antes de reintentar.
        this.cookie = null;
        await this.login();
        await this.resync();
        this.connectSocket();
      } catch (error) {
        this.logger.warn?.(`Traccar en vivo: reconexión fallida (${error.message})`);
        this.scheduleReconnect();
      }
    }, wait);
    this.reconnectTimer.unref?.();
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.safetyTimer) clearInterval(this.safetyTimer);
    try { this.socket?.close(); } catch { /* ya cerrado */ }
  }
}
