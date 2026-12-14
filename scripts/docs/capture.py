"""Capturas de Track4Race para la documentación (datos ficticios).

Arranca el Traccar de demostración, el servidor real con la web compilada
(dist/), carga los datos (seed.mjs), reinicia el servidor para que recupere el
histórico de actividades y recorre las pantallas con Playwright en iPad
(horizontal) e iPhone, en español y en inglés.

Uso: python3 scripts/docs/capture.py <carpeta de salida> [es|en ...]
Variables: VALHALLA_URL (por defecto http://localhost:8002), ONLY=nombre1,nombre2
"""
import json, math, os, re, shutil, socket, subprocess, sys, tempfile, time, traceback, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'capturas')
LANGS = sys.argv[2:] or ['es', 'en']
ONLY = set(filter(None, os.environ.get('ONLY', '').split(',')))
ADMIN = ('admin@track4race-demo.es', 'DemoAdmin2026!')
failures = []


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def wait_http(url, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        try:
            urllib.request.urlopen(url, timeout=2); return
        except Exception:
            time.sleep(0.3)
    raise RuntimeError(f'no responde {url}')


def post(api, path, body, token=None):
    req = urllib.request.Request(api + path, data=json.dumps(body).encode(), method='POST',
                                 headers={'Content-Type': 'application/json', **({'Authorization': f'Bearer {token}'} if token else {})})
    return json.loads(urllib.request.urlopen(req, timeout=30).read() or b'{}')


# ---------------------------------------------------------------- ruta (para mover el GPS del iPad)
gpx = open(os.path.join(ROOT, 'scripts', 'docs', 'demo-route.gpx')).read()
PTS = [(float(a), float(b)) for a, b in re.findall(r'lat="([\d.-]+)" lon="([\d.-]+)"', gpx)]
CUM = [0.0]
for i in range(1, len(PTS)):
    (la1, lo1), (la2, lo2) = PTS[i - 1], PTS[i]
    dl, dn = math.radians(la2 - la1), math.radians(lo2 - lo1)
    h = math.sin(dl / 2) ** 2 + math.cos(math.radians(la1)) * math.cos(math.radians(la2)) * math.sin(dn / 2) ** 2
    CUM.append(CUM[-1] + 2 * 6371 * math.asin(math.sqrt(h)))


def point_at(km):
    i = next((j for j, d in enumerate(CUM) if d >= km), len(CUM) - 1)
    i = max(1, i)
    t = (km - CUM[i - 1]) / max(1e-9, CUM[i] - CUM[i - 1])
    (la1, lo1), (la2, lo2) = PTS[i - 1], PTS[i]
    return {'latitude': la1 + (la2 - la1) * t, 'longitude': lo1 + (lo2 - lo1) * t, 'accuracy': 5}


# ---------------------------------------------------------------- servidor de demostración
def start_stack():
    procs = []
    traccar = subprocess.Popen(['node', os.path.join(ROOT, 'scripts', 'docs', 'demoTraccar.mjs')], stdout=subprocess.PIPE, text=True)
    procs.append(traccar)
    traccar_port = json.loads(traccar.stdout.readline())['port']
    tmp = tempfile.mkdtemp(prefix='t4r-docs-')
    shutil.copytree(os.path.join(ROOT, 'server'), os.path.join(tmp, 'server'))
    os.makedirs(os.path.join(tmp, 'data'))
    os.symlink(os.path.join(ROOT, 'dist'), os.path.join(tmp, 'dist'))
    port = free_port()
    env = dict(os.environ, PORT=str(port), SESSION_SECRET='docs-secret', NODE_ENV='production',
               ADMIN_EMAIL=ADMIN[0], ADMIN_PASSWORD=ADMIN[1],
               TRACCAR_URL=f'http://127.0.0.1:{traccar_port}', TRACCAR_USER='u', TRACCAR_PASSWORD='p',
               VALHALLA_URL=os.environ.get('VALHALLA_URL', 'http://localhost:8002'), ACTIVITY_BACKFILL_HOURS='720')
    api = f'http://127.0.0.1:{port}'

    def run_server():
        p = subprocess.Popen(['node', os.path.join(tmp, 'server', 'index.mjs')], env=env, cwd=tmp)
        wait_http(f'{api}/health')
        return p
    server = run_server()
    seed_out = os.path.join(tmp, 'seed.json')
    subprocess.run(['node', os.path.join(ROOT, 'scripts', 'docs', 'seed.mjs'), api, *ADMIN], check=True, env=dict(os.environ, SEED_OUT=seed_out))
    server.terminate(); server.wait()
    server = run_server()  # recupera de Traccar el histórico de actividades
    time.sleep(8)
    procs.append(server)
    return api, json.load(open(seed_out)), procs


# ---------------------------------------------------------------- navegador
VIEWS = {
    'ipad': dict(viewport={'width': 1194, 'height': 834}, device_scale_factor=2, has_touch=True,
                 user_agent='Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'),
    'iphone': dict(viewport={'width': 393, 'height': 852}, device_scale_factor=3, is_mobile=True, has_touch=True,
                   user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'),
}


class Shooter:
    def __init__(self, browser, api, seed, lang):
        self.browser, self.api, self.seed, self.lang = browser, api, seed, lang
        os.makedirs(os.path.join(OUT, lang), exist_ok=True)

    def token(self, who):
        email, password = (ADMIN if who == 'admin' else (self.seed['accounts'][who]['email'], self.seed['accounts'][who]['password']))
        return post(self.api, '/api/auth/login', {'email': email, 'password': password, 'force': True, 'device': 'iPad · app'})['token']

    def context(self, view, who=None, km=None, extra_storage=None):
        geo = point_at(km) if km is not None else point_at(0.3)
        ctx = self.browser.new_context(**VIEWS[view], locale='es-ES' if self.lang == 'es' else 'en-GB', timezone_id='Europe/Madrid',
                                       permissions=['geolocation'], geolocation=geo)
        storage = {'track4race_language': self.lang, **(extra_storage or {})}
        if who:
            storage['mirat_access_token'] = self.token(who)
        ctx.add_init_script('(() => { const s = %s; for (const k in s) localStorage.setItem(k, s[k]); })();' % json.dumps(storage))
        ctx.set_default_timeout(15000)
        return ctx

    def shot(self, page, name, wait=1.5, full=False):
        if ONLY and name not in ONLY:
            return
        time.sleep(wait)
        path = os.path.join(OUT, self.lang, f'{name}.png')
        page.screenshot(path=path, full_page=full)
        print('  ✓', self.lang, name, flush=True)

    def step(self, name, fn):
        try:
            fn()
        except Exception as error:
            failures.append(f'{self.lang}/{name}: {str(error).splitlines()[0][:200]}')
            print('  ✗', self.lang, name, '—', str(error).splitlines()[0][:200], flush=True)

    def click(self, page, pattern, role='button', exact=False):
        loc = page.get_by_role(role, name=re.compile(pattern, re.I)).first
        loc.click(timeout=8000)
        return loc

    def goto(self, page, path, wait=4):
        page.goto(self.api + path, wait_until='domcontentloaded')
        time.sleep(wait)

    # -------------------------------------------------------------- pantallas
    def run(self):
        L = self.lang == 'en'
        seed = self.seed

        # Acceso (sin sesión)
        for view in ('ipad', 'iphone'):
            ctx = self.context(view)
            page = ctx.new_page()
            self.step(f'login-{view}', lambda: (self.goto(page, '/login', 3), self.shot(page, f'01-login-{view}')))
            self.step(f'login-race-{view}', lambda: (self.click(page, r'^(Carrera|Race)$', role='tab') if page.get_by_role('tab').count() else page.get_by_text(re.compile(r'^(Carrera|Race)$')).first.click(),
                                                     self.shot(page, f'02-login-carrera-{view}')))
            ctx.close()

        # Administrador · iPad
        ctx = self.context('ipad', 'admin', km=2.35)
        page = ctx.new_page()
        self.step('admin-home', lambda: (self.goto(page, '/', 5), self.shot(page, '03-panel-admin-ipad')))

        def navigation():
            self.goto(page, '/Navigation', 12)
            try:
                self.click(page, r'Recon')  # instrucciones paso a paso
            except Exception:
                pass
            for i in range(10):  # rodando hacia Las Bizarricas
                ctx.set_geolocation(point_at(2.35 + i * 0.012)); time.sleep(1)
            self.shot(page, '05-navegacion-mensaje-urgente-ipad', 1)
            try:
                self.click(page, r'^(Entendido|Got it|OK)$')
            except Exception:
                pass
            self.shot(page, '04-navegacion-ipad', 2)
        self.step('navigation', navigation)
        for key, pattern in [('viento', 'Viento|Wind'), ('lluvia', 'Lluvia|Rain'), ('flechas', 'Flechas|Arrows'), ('km', r'^Km$'), ('poi', r'^POI'), ('perfil', 'Perfil|Profile'), ('gps', r'^GPS')]:
            def layer(key=key, pattern=pattern):
                self.click(page, pattern)
                self.shot(page, f'05-navegacion-{key}-ipad', 3)
                self.click(page, pattern)
                time.sleep(1)
            self.step(f'nav-{key}', layer)
        self.step('nav-proximos-pois', lambda: (page.get_by_text(re.compile('Próximos POIs|Upcoming POIs', re.I)).first.click(), self.shot(page, '05-navegacion-proximos-pois-ipad', 2)))
        self.step('nav-corredor', lambda: (self.click(page, r'^(Seguir|Follow)$'), self.shot(page, '05-navegacion-seguir-corredora-ipad', 4)))

        pages = [
            ('06-biblioteca-rutas', '/Routes', 5),
            ('07-planificador', f"/RoutePlanner?routeId={seed['tracks']['stage1']}", 10),
            ('07-planificador-nueva', '/RoutePlanner', 8),
            ('08-subir-gpx', '/UploadGpxPage', 3),
            ('09-pois-ruta', f"/RoutePoiManagement?routeId={seed['tracks']['stage1']}", 6),
            ('10-tipos-poi', '/Management', 4),
            ('11-corredores', '/RunnerManagement', 6),
            ('13-dispositivos-gps', '/GpsDeviceManagement', 5),
            ('14-usuarios', '/UserManagement', 4),
            ('16-actividades-corredora', f"/RunnerActivities?runner={seed['runners'][0]}", 6),
            ('17-acompanante', '/CompanionTracking', 6),
            ('18-carreras-admin', '/RaceOrganizer', 5),
        ]
        for name, path, wait in pages:
            self.step(name, lambda name=name, path=path, wait=wait: (self.goto(page, path, wait), self.shot(page, f'{name}-ipad', 1)))
            if name == '11-corredores':
                self.step('11-corredores-dispositivos', lambda: (self.click(page, r'^(Dispositivos|Devices)', role='tab'), self.shot(page, '11-corredores-dispositivos-ipad', 2)))
                self.step('11-corredores-equipos', lambda: (self.click(page, r'^(Equipos|Teams)', role='tab'), self.shot(page, '11-corredores-equipos-ipad', 2)))
                self.step('12-sensores', lambda: (self.goto(page, '/RunnerManagement', 5), self.click(page, 'Sensores Bluetooth|Bluetooth sensors'), self.shot(page, '12-sensores-remotos-ipad', 4)))
            if name == '16-actividades-corredora':
                def activity():
                    page.locator('a[href*="activity="], [data-activity-id], tr, li').filter(has_text=re.compile(r'km', re.I)).nth(1).click()
                    self.shot(page, '16-actividad-detalle-ipad', 5)
                    page.mouse.wheel(0, 900); self.shot(page, '16-actividad-detalle-2-ipad', 2)
                self.step('16-actividad', activity)
                self.step('16-mejores', lambda: (self.goto(page, f"/RunnerActivities?runner={seed['runners'][0]}&view=bests", 6), self.shot(page, '16-mejores-potencias-ipad', 1)))
            if name == '14-usuarios':
                self.step('14-nuevo-usuario', lambda: (self.click(page, 'Nuevo usuario|New user'), self.shot(page, '14-usuarios-nuevo-ipad', 1.5), page.keyboard.press('Escape')))
        ctx.close()

        # Administrador · iPhone
        ctx = self.context('iphone', 'admin', km=2.35)
        page = ctx.new_page()

        def nav_iphone():
            page.set_viewport_size({'width': 852, 'height': 393})
            self.goto(page, '/Navigation', 12)
            try:
                self.click(page, r'^(Continuar|Continue)$')
            except Exception:
                pass
            try:
                self.click(page, r'^(Entendido|Got it|OK)$')
            except Exception:
                pass
            try:
                self.click(page, r'Recon')
            except Exception:
                pass
            for i in range(8):
                ctx.set_geolocation(point_at(2.35 + i * 0.012)); time.sleep(1)
            self.shot(page, '04-navegacion-iphone', 2)
        self.step('nav-iphone', nav_iphone)
        page.set_viewport_size({'width': 393, 'height': 852})
        self.step('home-iphone', lambda: (self.goto(page, '/', 5), self.shot(page, '03-panel-admin-iphone')))
        self.step('rutas-iphone', lambda: (self.goto(page, '/Routes', 5), self.shot(page, '06-biblioteca-rutas-iphone')))
        ctx.close()

        # Directora del equipo · iPad
        ctx = self.context('ipad', 'director', km=2.35)
        page = ctx.new_page()
        self.step('mi-equipo', lambda: (self.goto(page, '/MyTeam', 8), self.shot(page, '19-mi-equipo-ipad', 2)))
        self.step('equipo-navegacion', lambda: (self.goto(page, '/Navigation', 12), self.shot(page, '19-equipo-navegacion-ipad', 2)))
        self.step('equipo-inicio', lambda: (self.goto(page, '/', 6), self.shot(page, '19-equipo-inicio-ipad', 1)))
        ctx.close()

        # Organización de la carrera · iPad
        ctx = self.context('ipad', 'organizer')
        page = ctx.new_page()
        self.step('org-inicio', lambda: (self.goto(page, '/', 6), self.shot(page, '20-organizador-inicio-ipad', 1)))
        self.step('org-carrera', lambda: (self.goto(page, f"/RaceOrganizer?race={seed['race']['id']}", 6), self.shot(page, '21-organizador-carrera-ipad', 1)))
        for key, pattern in [('mensajes', r'^(Mensajes|Messages)'), ('equipos', r'^(Equipos|Teams)')]:
            self.step(f'org-{key}', lambda key=key, pattern=pattern: (self.click(page, pattern, role='tab'), self.shot(page, f'22-organizador-{key}-ipad', 2)))
        ctx.close()
        ctx = self.context('iphone', 'organizer')
        page = ctx.new_page()
        self.step('org-mensajes-iphone', lambda: (self.goto(page, f"/RaceOrganizer?race={seed['race']['id']}", 6), self.click(page, r'^(Mensajes|Messages)', role='tab'), self.shot(page, '22-organizador-mensajes-iphone', 2)))
        ctx.close()

        # Equipo invitado con el código de la carrera · iPhone
        ctx = self.context('iphone', km=0.6)
        page = ctx.new_page()

        def guest():
            self.goto(page, '/login', 3)
            try:
                self.click(page, r'^(Carrera|Race)$', role='tab')
            except Exception:
                page.get_by_text(re.compile(r'^(Carrera|Race)$')).first.click()
            time.sleep(1)
            page.locator('input').first.fill(seed['race']['code'])
            self.shot(page, '23-invitado-codigo-iphone', 1)
            page.keyboard.press('Enter'); time.sleep(2)
            inputs = page.locator('input:visible')
            if inputs.count():
                inputs.last.fill('Equipo Invitado Demo')
            self.shot(page, '23-invitado-equipo-iphone', 1)
            self.click(page, r'Entrar en la carrera|Enter the race|Join the race|Join race')
            time.sleep(8)
            self.shot(page, '24-invitado-navegacion-vertical-iphone', 2)
            page.set_viewport_size({'width': 852, 'height': 393})
            time.sleep(4)
            try:
                self.click(page, r'^(Continuar|Continue)$')
            except Exception:
                pass
            self.shot(page, '24-invitado-navegacion-iphone', 3)
        self.step('invitado', guest)
        ctx.close()


SENSOR_SETS = [
    [('HRM-Pro:123456', ['heart'], -48), ('ASSIOMA21345U', ['power', 'cadence'], -55)],
    [('Polar H10 8F2A1C', ['heart'], -52), ('Favero Assioma DUO 7731', ['power', 'cadence'], -58)],
    [('HRM-Dual 44A1', ['heart'], -50), ('Rally 210 0912', ['power', 'cadence'], -61)],
    [('TICKR 5B2F', ['heart'], -57), ('Magene P505 2210', ['power', 'cadence'], -63)],
]


def report_sensors(api, stop):
    # Los dispositivos de la demo informan de sus sensores como lo hace la app real.
    import threading
    devices = re.findall(r"device: '([^']+)'", open(os.path.join(ROOT, 'scripts', 'docs', 'demoData.mjs')).read())
    while not stop.is_set():
        for i, device in enumerate(devices):
            sensors = SENSOR_SETS[i % len(SENSOR_SETS)]
            items = [{'id': f'6A1B2C3D-0000-4000-8000-{i:06d}{k:06d}', 'name': n, 'kinds': kinds, 'connected': True, 'rssi': rssi} for k, (n, kinds, rssi) in enumerate(sensors)]
            nearby = items + [{'id': f'6A1B2C3D-0000-4000-8000-{i:06d}000099', 'name': 'Magene S3+', 'kinds': ['cadence'], 'connected': False, 'rssi': -80}]
            try:
                post(api, '/api/l4r/sensors', {'device': device, 'bluetooth': 'poweredOn', 'tracking': True, 'scanning': False, 'appVersion': '1.5', 'platform': 'ios',
                                               'paired': items, 'discovered': nearby, 'telemetry': {'heartRate': 158, 'power': 250, 'cadence': 88}})
            except Exception:
                pass
        stop.wait(3)


def main():
    import threading
    os.makedirs(OUT, exist_ok=True)
    api, seed, procs = start_stack()
    stop = threading.Event()
    threading.Thread(target=report_sensors, args=(api, stop), daemon=True).start()
    time.sleep(4)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(**({'executable_path': os.environ['CHROME_PATH']} if os.environ.get('CHROME_PATH') else {}), args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
            for lang in LANGS:
                print('==', lang, flush=True)
                Shooter(browser, api, seed, lang).run()
            browser.close()
    finally:
        for proc in procs:
            proc.terminate()
    with open(os.path.join(OUT, 'informe.txt'), 'w') as f:
        f.write('\n'.join(failures) or 'sin fallos')
    print('\n'.join(failures) or 'sin fallos')


if __name__ == '__main__':
    main()
