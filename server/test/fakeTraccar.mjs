// Traccar simulado (REST + WebSocket) para pruebas. Como script:
//   node server/test/fakeTraccar.mjs  -> imprime {"port":N} y acepta
//   POST /__push con {"positions":[...]} para empujar posiciones por el socket.
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

function wsFrame(text) {
  const payload = Buffer.from(text);
  const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
  return Buffer.concat([header, payload]);
}

export function startFakeTraccar({ port = 0 } = {}) {
  const state = {
    logins: 0, sockets: [],
    devices: [{ id: 7, uniqueId: '111', name: 'iPhone', status: 'online' }],
    // Posiciones guardadas (para /api/positions?deviceId=&from=&to=).
    archive: [],
    positions: [{ id: 1, deviceId: 7, latitude: 40.96, longitude: -5.66, speed: 10, course: 90, fixTime: new Date(Date.now() - 1000).toISOString(), attributes: {} }],
  };
  state.push = (positions) => {
    for (const p of positions) {
      const i = state.positions.findIndex((x) => x.deviceId === p.deviceId);
      if (i >= 0 && Date.parse(p.fixTime) >= Date.parse(state.positions[i].fixTime)) state.positions[i] = p;
    }
    for (const s of state.sockets) if (!s.destroyed) s.write(wsFrame(JSON.stringify({ positions })));
  };
  const server = http.createServer((req, res) => {
    if (req.url === '/__push' && req.method === 'POST') {
      let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { state.push(JSON.parse(raw).positions); res.end('{}'); });
      return;
    }
    if (req.url === '/api/session' && req.method === 'POST') {
      state.logins += 1;
      res.writeHead(200, { 'Set-Cookie': `JSESSIONID=abc${state.logins}; Path=/; HttpOnly`, 'Content-Type': 'application/json' });
      return res.end('{}');
    }
    if (!String(req.headers.cookie || '').includes('JSESSIONID=')) { res.writeHead(401); return res.end(); }
    if (req.url === '/api/devices') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(state.devices)); }
    if (req.url.startsWith('/api/positions?')) {
      const query = new URL(req.url, 'http://x').searchParams;
      const list = state.archive.filter((p) => String(p.deviceId) === query.get('deviceId'));
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(list));
    }
    if (req.url === '/api/positions') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(state.positions)); }
    res.writeHead(404); res.end();
  });
  server.on('upgrade', (req, socket) => {
    if (req.url !== '/api/socket' || !String(req.headers.cookie || '').includes('JSESSIONID=')) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on('error', () => {});
    socket.on('data', () => {});
    state.sockets.push(socket);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, state, port: server.address().port })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startFakeTraccar();
  console.log(JSON.stringify({ port }));
}
