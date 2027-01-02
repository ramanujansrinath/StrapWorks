"""Local server: serves the UI, lists the skulls and brains in input/, turns designs into STEP files.

    python backend/server.py [--port 8765] [--open]
Listens on this computer only.
"""
import argparse, atexit, hashlib, json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB, IN, OUT = (os.path.join(ROOT, d) for d in ('web', 'input', 'output'))
UPLOADS = tempfile.mkdtemp(prefix='headpost-')
EXPORT_LOCK = threading.Lock()
EXPORT_LIMIT = 600                                    # seconds, for building and for checking each; the largest designs need about half of it


def listed(kind):
    """The STL files in input/skull or input/brain."""
    d = os.path.join(IN, kind)
    return sorted((f for f in os.listdir(d) if f.lower().endswith('.stl') and not f.startswith('.')), key=str.lower) if os.path.isdir(d) else []


def skull_path(skull):
    """A skull is either a file in input/skull/ or one uploaded earlier in this session."""
    if re.fullmatch(r'[0-9a-f]{64}', str(skull.get('id', ''))):
        p = os.path.join(UPLOADS, skull['id'] + '.stl')
        if os.path.exists(p):
            return p
        for n in listed('skull'):                     # uploads are forgotten on restart; it may be one of ours
            with open(os.path.join(IN, 'skull', n), 'rb') as f:
                if hashlib.file_digest(f, 'sha256').hexdigest() == skull['id']:
                    return os.path.join(IN, 'skull', n)
        return None
    return os.path.join(IN, 'skull', skull['name']) if skull.get('name') in listed('skull') else None


def free_name(name, ends=('.step', '.json')):
    name = re.sub(r'[^\w.-]+', '_', name).strip('._')[:60] or 'headpost'
    base, i = name, 2
    while any(os.path.exists(os.path.join(OUT, name + e)) for e in ends):
        name, i = f'{base}-{i}', i + 1
    return name


def export(req):
    d = req['design']
    path = skull_path(d.get('skull') or {})
    d['skull'] = {'file': path, 'scale': float(d['skull']['scale'])} if path else {}
    os.makedirs(OUT, exist_ok=True)
    with EXPORT_LOCK:
        name = free_name(str(req.get('name', 'headpost')))
        j, s = (os.path.join(OUT, name + e) for e in ('.json', '.step'))
        json.dump(d, open(j, 'w'))
        log, ok = '', False
        try:
            for script in ('export_step.py', 'validate_step.py'):
                r = subprocess.run([sys.executable, os.path.join(ROOT, 'backend', script), j, s],
                                   cwd=ROOT, capture_output=True, text=True, timeout=EXPORT_LIMIT)
                log += r.stdout + (r.stderr if r.returncode and not r.stdout.strip() else '')
                ok = r.returncode == 0
                if not ok:
                    break
        except subprocess.TimeoutExpired:
            log, ok = log + f'Timed out after {EXPORT_LIMIT // 60} minutes.\n', False
        written = os.path.exists(s)
        if not ok and written:                        # never leave a part that failed its checks
            os.replace(s, s + '.failed')
        if not written:
            os.remove(j)
    return {'ok': ok, 'name': name, 'file': f'output/{name}.step' if ok else None, 'log': log.replace(ROOT + os.sep, '')}


def save(req):
    """The design file and an STL of it. The design is kept even if the STL cannot be made."""
    if req['saved'].get('app') != 'strapworks':
        raise ValueError('not a design')
    os.makedirs(OUT, exist_ok=True)
    with EXPORT_LOCK:
        name = free_name(str(req.get('name', 'headpost')), ('.design.json', '.stl'))
        with open(os.path.join(OUT, name + '.design.json'), 'w') as f:
            json.dump(req['saved'], f, indent=1)
        stl, log = os.path.join(OUT, name + '.stl'), 'the part could not be computed'
        if req.get('design'):
            j = os.path.join(UPLOADS, 'stl.json')
            with open(j, 'w') as f:
                json.dump(req['design'], f)
            try:
                r = subprocess.run([sys.executable, os.path.join(ROOT, 'backend', 'export_stl.py'), j, stl],
                                   cwd=ROOT, capture_output=True, text=True, timeout=60)
                log = r.stdout or r.stderr.strip().split('\n')[-1]
            except subprocess.TimeoutExpired:
                log = 'timed out'
    ok = os.path.exists(stl)
    return {'design': f'output/{name}.design.json', 'stl': f'output/{name}.stl' if ok else None,
            'log': '\n'.join(t for t in log.split('\n') if not ok or t.startswith('WARNING'))}


SCAN, SCAN_PORT, SCAN_LOCK = os.path.join(ROOT, 'scan-prep'), 8770, threading.Lock()


def scan_answers():
    """Whether scan-prep runs already. An error if something else has its place."""
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{SCAN_PORT}/api/progress', timeout=3) as r:
            app = json.load(r).get('app')
    except urllib.error.HTTPError:
        app = None
    except OSError:
        return False
    except ValueError:
        app = None
    if app != 'scan-prep 2':
        raise ValueError(f'an older scan prep, or another program, is running on port {SCAN_PORT}. Stop it in its terminal with Ctrl-C, then try again')
    return True


def scan_prep():
    """Starts scan-prep, which has its own Python, unless it runs already. It stops together with this server."""
    with SCAN_LOCK:
        if not scan_answers():
            python = next((p for p in (os.path.join(SCAN, '.venv', *w) for w in (('bin', 'python'), ('Scripts', 'python.exe'))) if os.path.exists(p)), None)
            if not python:
                raise ValueError('scan prep is not installed yet. See scan-prep/README.md')
            npm = shutil.which('npm')
            built = npm and subprocess.run([npm, 'run', '-s', 'build'], cwd=SCAN, capture_output=True, timeout=60).returncode == 0
            if not built and not os.path.exists(os.path.join(SCAN, 'web', 'app.js')):
                raise ValueError('the page of scan prep could not be built. See scan-prep/README.md')
            p = subprocess.Popen([python, 'server.py', '--port', str(SCAN_PORT)], cwd=SCAN); atexit.register(p.terminate)
            for _ in range(120):
                if p.poll() is not None:
                    raise ValueError('scan prep stopped while starting. The terminal says why')
                if scan_answers():
                    break
                time.sleep(.25)
            else:
                p.terminate(); raise ValueError('scan prep did not start')
    return {'ok': True, 'port': SCAN_PORT}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=WEB, **k)

    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1])[:1] in '45':
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def local(self):
        """Refuse other websites and DNS-rebinding."""
        host = (self.headers.get('Host') or '').rsplit(':', 1)[0]
        origin = self.headers.get('Origin')
        ok = host in ('localhost', '127.0.0.1') and (
            not origin or re.fullmatch(r'http://(localhost|127\.0\.0\.1)(:\d+)?', origin))
        if not ok:
            self.send_error(403)
        return ok

    def reply(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def send_path(self, path, download=None):
        self.send_response(200)
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(os.path.getsize(path)))
        if download:
            self.send_header('Content-Disposition', f'attachment; filename="{download}"')
        self.end_headers()
        with open(path, 'rb') as f:
            while chunk := f.read(1 << 20):
                self.wfile.write(chunk)

    def do_GET(self):
        if not self.local():
            return
        if self.path in ('/api/skulls', '/api/brains'):
            return self.reply(listed(self.path[5:-1]))
        if m := re.match(r'/api/(skull|brain)/(.+)', self.path):
            kind, n = m[1], unquote(m[2])
            return self.send_path(os.path.join(IN, kind, n)) if n in listed(kind) else self.send_error(404)
        if self.path.startswith('/api/step/'):
            n = os.path.basename(unquote(self.path[len('/api/step/'):])) + '.step'
            p = os.path.join(OUT, n)
            return self.send_path(p, n) if re.fullmatch(r'[\w.-]+', n) and os.path.exists(p) else self.send_error(404)
        super().do_GET()

    def do_POST(self):
        if not self.local():
            return
        try:
            n = int(self.headers.get('Content-Length', 0))
            if not 0 < n < 1 << 30:
                return self.send_error(413)
            body = self.rfile.read(n)
            if self.path == '/api/skull':
                h = hashlib.sha256(body).hexdigest()
                with open(os.path.join(UPLOADS, h + '.stl'), 'wb') as f:
                    f.write(body)
                return self.reply({'id': h})
            if self.path == '/api/scan-prep':
                try:
                    return self.reply(scan_prep())
                except (OSError, subprocess.SubprocessError, ValueError) as e:
                    return self.reply({'ok': False, 'log': str(e)}, 503)
            if self.path == '/api/export':
                return self.reply(export(json.loads(body)))
            if self.path == '/api/save':
                return self.reply(save(json.loads(body)))
            self.send_error(404)
        except (KeyError, TypeError, ValueError) as e:
            self.reply({'ok': False, 'log': f'Bad request: {e}'}, 400)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--scan-port', type=int, default=SCAN_PORT)
    ap.add_argument('--open', action='store_true')
    a = ap.parse_args(); SCAN_PORT = a.scan_port
    srv = ThreadingHTTPServer(('127.0.0.1', a.port), Handler)
    url = f'http://localhost:{a.port}/'
    print(f'StrapWorks: {url}  (Ctrl-C to stop)', flush=True)
    if a.open:
        webbrowser.open(url)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit())        # also takes scan-prep down
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
