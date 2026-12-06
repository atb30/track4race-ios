"""Prueba en navegador (Chromium y WebKit) del mapa sin cobertura.

Un servidor de mapas simulado sirve estilo, TileJSON, teselas, letras e
iconos. La página descarga el paquete de un recorrido; después se APAGA el
servidor de mapas y se comprueba que el estilo y las teselas del recorrido
salen del móvil, y que una tesela no descargada devuelve vacío sin romper.
Uso: python3 scripts/e2e/offline_map_browser.py [chromium] [webkit]
"""
import json, os, socket, subprocess, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

def make_map_server(port):
    base = f'http://127.0.0.1:{port}'
    style = {'version': 8, 'sprite': f'{base}/sprites/ofm', 'glyphs': f'{base}/fonts/{{fontstack}}/{{range}}.pbf',
             'sources': {'openmaptiles': {'type': 'vector', 'url': f'{base}/planet'}},
             'layers': [{'id': 'label', 'type': 'symbol', 'source': 'openmaptiles', 'source-layer': 'place',
                         'layout': {'text-font': ['Noto Sans Regular'], 'text-field': '{name}'}}]}
    hits = {'tiles': 0}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def send(self, body, ctype):
            self.send_response(200); self.send_header('Content-Type', ctype); self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers(); self.wfile.write(body)
        def do_GET(self):
            p = self.path
            if p == '/styles/liberty': return self.send(json.dumps(style).encode(), 'application/json')
            if p == '/planet': return self.send(json.dumps({'tiles': [f'{base}/planet/v7/{{z}}/{{x}}/{{y}}.pbf'], 'minzoom': 0, 'maxzoom': 12}).encode(), 'application/json')
            if p.startswith('/planet/v7/'):
                hits['tiles'] += 1
                return self.send(('tile:' + p).encode(), 'application/x-protobuf')
            if p.startswith('/fonts/'): return self.send(('glyph:' + p).encode(), 'application/x-protobuf')
            if p.startswith('/sprites/ofm') and p.endswith('.json'): return self.send(b'{"icon":{"x":0,"y":0,"width":1,"height":1,"pixelRatio":1}}', 'application/json')
            if p.startswith('/sprites/ofm') and p.endswith('.png'): return self.send(b'\x89PNG fake', 'image/png')
            self.send_response(404); self.send_header('Access-Control-Allow-Origin', '*'); self.end_headers()
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, hits

def main(browsers):
    static_port = free_port()
    static = subprocess.Popen([sys.executable, '-m', 'http.server', str(static_port), '--bind', '127.0.0.1', '--directory', ROOT],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try: urllib.request.urlopen(f'http://127.0.0.1:{static_port}/scripts/e2e/offline-harness.html', timeout=1); break
            except Exception: time.sleep(0.2)
        ran = 0
        with sync_playwright() as p:
            for name in browsers:
                try: browser = getattr(p, name).launch()
                except Exception as error: print(f'{name}: no disponible ({str(error)[:80]})'); continue
                map_port = free_port()
                server, hits = make_map_server(map_port)
                page = browser.new_page()
                page.goto(f'http://127.0.0.1:{static_port}/scripts/e2e/offline-harness.html')
                page.wait_for_function('window.__ready === true')
                route = [{'lat': 40.96 + i * 0.001, 'lng': -5.66 + i * 0.001} for i in range(30)]
                result = page.evaluate("""async ([styleUrl, route]) => {
                  const progress = [];
                  const pack = await offline.downloadRoutePack('R1', route, { styleUrl, onProgress: (p) => progress.push(p) });
                  return { pack, last: progress[progress.length - 1] };
                }""", [f'http://127.0.0.1:{map_port}/styles/liberty', route])
                assert result['pack']['complete'], result
                downloaded = hits['tiles']
                server.shutdown(); server.server_close()
                check = page.evaluate("""async (route) => {
                  const bundle = await offline.getStyleBundle({ preferNetwork: true, styleUrl: 'http://127.0.0.1:1/x' });
                  const style = offline.buildLocalStyle(bundle);
                  const z = 12, x = offline.lngToTileX(route[10].lng, z), y = offline.latToTileY(route[10].lat, z);
                  const tile = await offline.protocolHandler({ url: `t4r://tiles/openmaptiles/${z}/${x}/${y}`, type: 'arrayBuffer' });
                  const far = await offline.protocolHandler({ url: `t4r://tiles/openmaptiles/12/100/100`, type: 'arrayBuffer' });
                  const glyph = await offline.protocolHandler({ url: 't4r://glyphs/Noto%20Sans%20Regular/0-255', type: 'arrayBuffer' });
                  const sprite = await offline.protocolHandler({ url: 't4r://sprite/default@2x.json', type: 'json' });
                  const status = await offline.getRoutePackStatus('R1');
                  return { tiles: style.sources.openmaptiles.tiles[0], tileText: new TextDecoder().decode(tile.data), farBytes: far.data.byteLength,
                           glyphText: new TextDecoder().decode(glyph.data), sprite, status };
                }""", route)
                assert check['tiles'] == 't4r://tiles/openmaptiles/{z}/{x}/{y}', check
                assert check['tileText'].startswith('tile:/planet/v7/12/'), check
                assert check['farBytes'] == 0, check
                assert 'Noto%20Sans%20Regular' in check['glyphText'], check
                assert 'icon' in check['sprite']['data'], check
                assert check['status']['complete'], check
                print(f"{name}: OK — paquete de {result['pack']['total']} recursos ({downloaded} teselas) y, con el servidor apagado, estilo, teselas, letras e iconos salen del dispositivo")
                ran += 1
                browser.close()
        if not ran: raise SystemExit('Ningún navegador disponible')
    finally:
        static.terminate()

if __name__ == '__main__':
    main(sys.argv[1:] or ['chromium', 'webkit'])
