"""Prueba en navegador (Chromium y WebKit, el motor de WKWebView/Capacitor) del
vivo por SSE, con origen cruzado como en la app iOS.

Arranca: Traccar simulado, el servidor real (copia temporal) y un servidor
estático con la página de prueba en otro origen. Comprueba:
  1. Llega el estado completo por SSE (estado "live").
  2. Un cambio empujado por Traccar llega al navegador en < 1 s.
  3. Si el SSE no está disponible, pasa a consultar getTraccarData y recibe
     corredores (estado "polling").
Uso: python3 scripts/e2e/live_sse_browser.py [chromium] [webkit]
"""
import base64, hashlib, hmac, json, os, shutil, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

def wait_http(url, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            urllib.request.urlopen(url, timeout=1); return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f'no responde {url}')

def sign(secret, user):
    payload = dict(user, exp=int(time.time() * 1000) + 3600000)
    raw = base64.urlsafe_b64encode(json.dumps(payload).encode()).rstrip(b'=').decode()
    sig = base64.urlsafe_b64encode(hmac.new(secret.encode(), raw.encode(), hashlib.sha256).digest()).rstrip(b'=').decode()
    return f'{raw}.{sig}'

def main(browsers):
    procs = []
    try:
        fake = subprocess.Popen(['node', os.path.join(ROOT, 'server', 'test', 'fakeTraccar.mjs')], stdout=subprocess.PIPE, text=True)
        procs.append(fake)
        traccar_port = json.loads(fake.stdout.readline())['port']

        tmp = tempfile.mkdtemp(prefix='t4r-e2e-')
        os.makedirs(os.path.join(tmp, 'server')); os.makedirs(os.path.join(tmp, 'data'))
        for f in os.listdir(os.path.join(ROOT, 'server')):
            if f.endswith('.mjs'):
                shutil.copy(os.path.join(ROOT, 'server', f), os.path.join(tmp, 'server', f))
        json.dump({'AppConfig': [], 'GpxTrack': [], 'LiveLocation': [], 'Poi': [], 'PoiType': [], 'RunnerLocation': [],
                   'User': [{'id': 'u1', 'email': 'admin@x.es', 'role': 'admin', 'session_id': 's1',
                             'session_started_at': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime())}],
                   'GpsDevice': [{'id': 'dev-a', 'device_imei': '111', 'runner_id': 'r1', 'team_id': 't1'}],
                   'Runner': [{'id': 'r1', 'name': 'Ana', 'team_id': 't1'}], 'Team': [{'id': 't1', 'name': 'Rojo'}]},
                  open(os.path.join(tmp, 'data', 'db.json'), 'w'))
        static_port, api_port = free_port(), free_port()
        page_origin = f'http://127.0.0.1:{static_port}'
        secret = 'e2e-secret'
        env = dict(os.environ, PORT=str(api_port), SESSION_SECRET=secret, NODE_ENV='production',
                   TRACCAR_URL=f'http://127.0.0.1:{traccar_port}', TRACCAR_USER='u', TRACCAR_PASSWORD='p',
                   CORS_EXTRA_ORIGINS=page_origin)
        procs.append(subprocess.Popen(['node', os.path.join(tmp, 'server', 'index.mjs')], env=env))
        procs.append(subprocess.Popen([sys.executable, '-m', 'http.server', str(static_port), '--bind', '127.0.0.1', '--directory', ROOT],
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        api = f'http://127.0.0.1:{api_port}'
        wait_http(f'{api}/health'); wait_http(f'{page_origin}/scripts/e2e/harness.html')
        time.sleep(1.5)  # que el servidor abra el socket de Traccar
        token = sign(secret, {'id': 'u1', 'email': 'admin@x.es', 'role': 'admin', 'sid': 's1'})

        results = {}
        with sync_playwright() as p:
            for name in browsers:
                try:
                    browser = getattr(p, name).launch()
                except Exception as error:
                    print(f'{name}: no disponible ({str(error)[:80]})'); continue
                page = browser.new_page()
                page.goto(f'{page_origin}/scripts/e2e/harness.html?api={api}&token={token}')
                page.wait_for_function("window.__status && window.__status.includes('live')", timeout=10000)
                lat = 40.9 + (len(results) + 1) / 1000
                sent = int(time.time() * 1000)
                urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{traccar_port}/__push', method='POST',
                    data=json.dumps({'positions': [{'id': 100 + len(results), 'deviceId': 7, 'latitude': lat, 'longitude': -5.6,
                                                    'speed': 10, 'course': 90, 'fixTime': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(time.time() + len(results) + 1))}]}).encode()))
                page.wait_for_function(f"window.__log.some(e => e.runners.some(r => r.latitude === {lat}))", timeout=5000)
                arrived = page.evaluate(f"window.__log.find(e => e.runners.some(r => r.latitude === {lat})).at")
                delay = arrived - sent

                fallback = browser.new_page()
                fallback.goto(f'{page_origin}/scripts/e2e/harness.html?api={api}&sse=http://127.0.0.1:1&token={token}')
                fallback.wait_for_function("window.__status.includes('polling') && window.__log.some(e => e.runners.length > 0)", timeout=10000)
                results[name] = {'sse_live': True, 'update_delay_ms': delay, 'fallback_polling': True}
                print(f'{name}: OK — SSE en vivo, cambio en {delay} ms, respaldo por consulta funciona')
                assert delay < 1000, f'{name}: retraso {delay} ms'
                browser.close()
        if not results:
            raise SystemExit('Ningún navegador disponible')
        print(json.dumps(results))
    finally:
        for proc in procs:
            proc.terminate()

if __name__ == '__main__':
    main(sys.argv[1:] or ['chromium', 'webkit'])
