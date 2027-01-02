"""Scan prep: from a folder of scans to a skull and a brain for StrapWorks. Local server for the page in web/.

    .venv/bin/python server.py [--port 8770] [--open] [--out ../input]
Listens on this computer only. Scans are only read; results go to <out>/skull and <out>/brain.
"""
import argparse, json, os, re, struct, subprocess, sys, threading, time, traceback, webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import numpy as np, SimpleITK as sitk
import prep, scans

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'input')
LOCK = threading.Lock()                               # one piece of work at a time
BONE = 580                                            # first threshold, in HU


class Work:
    """The scans that are open and everything chosen so far."""
    def __init__(self):
        self.message, self.folder, self.scans = None, None, []
        self.clear()

    def clear(self):
        self.ct = self.hu = self.grid = self.mr = self.tx = self.bone = self.skull = self.brain = self.even = self.inside = None
        self.ids, self.settings, self.meshes = {}, dict(level=BONE, fill=1., planes=[], skullEdits=[], made=False, hollow=True, jaw=True, brainLevel=None, trim=1., smooth=.3, brainEdits=[]), {}
        self.masks, self.boneOf = {}, None          # what clearing out found, by threshold; what the bone was made with

    def say(self, text):
        self.message = text

    def state(self):
        g = self.grid
        return dict(folder=self.folder, scans=[{k: v for k, v in s.items() if k != 'files'} for s in self.scans], ids=self.ids, settings=self.settings,
                    grid=g and dict(origin=g.origin.tolist(), step=g.step.tolist(), size=list(g.shape[::-1])), box=self.box if g else None,
                    hasMri=self.mr is not None, aligned=self.tx is not None, hasBrain=self.brain is not None, middle=self.middle() if g else None, out=OUT)

    def middle(self):
        """Middle of the braincase, or of the bone."""
        if self.inside:
            lo, hi = prep._extent(*self.inside)
        else:
            lo, hi = self.box
        return ((np.array(lo) + hi) / 2).tolist()

    # ---------- steps ----------
    def open(self, folder):
        folder = os.path.abspath(os.path.expanduser(folder.strip()))
        if not os.path.isdir(folder):
            raise ValueError(f'there is no folder {folder}')
        self.say('Looking for scans… If your computer asks whether this app may read the folder, allow it.')
        found = scans.find(folder); self.clear(); self.folder, self.scans = folder, found
        return self.state()

    def load(self, ct, mr):
        pick = {s['id']: s for s in self.scans}
        self.say('Loading the CT…'); img = scans.load(pick[ct]); m = None
        if mr:
            self.say('Loading the MRI…'); m = sitk.Cast(scans.load(pick[mr]), sitk.sitkFloat32)
        self.clear(); self.ids = dict(ct=ct, mr=mr)
        self.hu = np.clip(sitk.GetArrayViewFromImage(img), -2000, 32000).astype(np.int16); self.grid = prep.Grid.of(img)
        self.ct, self.mr = self.grid.image(self.hu), m
        self.low, self.lowGrid = prep.coarser(self.hu, self.grid, max(1, round(.6 / float(self.grid.step.min()))))
        bone = self.low > BONE
        self.box = [[float(x) for x in e] for e in prep._extent(bone if bone.any() else self.low > -1e9, self.lowGrid)]
        if m is not None:
            a = sitk.GetArrayViewFromImage(m)[::3, ::3, ::3]; self.white = float(np.percentile(a[a > a.mean()], 98)) or 1.
        self.say('Looking for the braincase…'); self.find_inside()
        return self.state()

    def find_inside(self):
        self.inside = None                            # only the brain and clearing out need it
        for level in (self.settings['level'], 580, 450, 345):
            try:
                self.inside = prep.braincase(self.hu, self.grid, level, max(1, round(.9 / float(self.grid.step.min())))); return
            except ValueError:
                pass

    def make_whole(self, level, fill, skullEdits):
        """All the bone, before cutting."""
        self.say('Building the skull…'); s = self.settings; s.update(level=level, fill=fill, skullEdits=skullEdits, made=False)
        self.skull = None; self.meshes.pop('skull', None); self.meshes.pop('removed', None)
        self.make_bone(); self.meshes['whole'] = prep.surface(self.bone, self.lowGrid, 700000)
        return self.meshes['whole']

    def make_bone(self):
        s = self.settings; key = json.dumps([s['level'], s['fill'], s['skullEdits']])
        if key != self.boneOf:
            self.bone, self.boneOf = prep.skull_field(self.low, self.lowGrid, s['level'], s['fill'], [], s['skullEdits']), key

    def clearing(self):
        """What to make solid and to take away -> arguments for skull_field, and whether the lower jaw was found."""
        s = self.settings; level = s['level']; out, jaw = {}, None
        if not (s['hollow'] or s['jaw']) or not self.inside:
            return out, jaw
        lo, hi = prep._extent(prep.biggest(self.low > min(level, 345)), self.lowGrid); b, g = self.lowGrid.box(np.array(lo) - 3, np.array(hi) + 3); low = self.low[b]
        inside = g.sample(self.inside[1].image(self.inside[0].astype(np.float32))) > .5; todo = []
        if s['jaw'] and ('jaw', level) not in self.masks:
            todo.append((('jaw', level), lambda: prep.lower_jaw(low, g, self.hu, self.grid, level, inside)))
        if s['hollow'] and ('in', level) not in self.masks:
            todo.append((('in', level), lambda: prep.insides(low, g, level, inside)))
        if todo:
            self.say('Looking for the lower jaw and clearing out the inside…')
            with ThreadPoolExecutor(2) as ex:
                self.masks = {k: v for k, v in self.masks.items() if k[1] == level}; self.masks.update(zip([k for k, _ in todo], ex.map(lambda t: t[1](), todo)))
        if s['hollow']:
            out['solid'], out['drop'] = ((m, g) for m in self.masks['in', level])
        if s['jaw']:
            jaw = self.masks['jaw', level]
        if jaw is not None:
            out['drop'] = (jaw | out['drop'][0] if 'drop' in out else jaw, g)
        return out, jaw

    def make_cut(self, **new):
        """Cut, and clear out. The meshes 'skull' and 'removed' are then what is kept and what is not."""
        s = self.settings; s.update({k: v for k, v in new.items() if k in ('level', 'fill', 'planes', 'skullEdits', 'hollow', 'jaw')})
        self.make_bone()
        how, jaw = self.clearing(); self.say('Cutting…')
        skull = prep.skull_field(self.low, self.lowGrid, s['level'], s['fill'], s['planes'], s['skullEdits'], **how)
        gone = np.minimum(self.bone, -skull); L, _ = prep.nd.label(gone > 0); z = np.bincount(L.ravel()); gone[(z < 300)[L] & (L > 0)] = -1    # not every crumb
        self.meshes['skull'] = prep.surface(skull, self.lowGrid, 700000); self.skull = skull
        if (gone > 0).any():
            self.meshes['removed'] = prep.surface(gone, self.lowGrid, 300000)
        else:
            self.meshes.pop('removed', None)
        s['made'] = True
        at = lambda f: prep.label_at(f, self.lowGrid)
        return dict(triangles=len(self.meshes['skull'][1]), keep=at(skull), remove=at(gone), jaw=jaw is not None, inside=self.inside is not None)

    def align(self):
        if self.mr is None:
            raise ValueError('no MRI is open')
        ct = sitk.Clamp(sitk.Cast(self.ct, sitk.sitkFloat32), sitk.sitkFloat32, -1000, 1800)
        tx = prep.line_up(ct, self.mr, self.say); self.find_inside()
        if self.inside:
            self.say('Lining up the braincase…'); tx = prep.line_up_braincase(ct, self.mr, tx, *self.inside)
        self.set_tx(tx)
        return self.state()

    def refine(self):
        """From where it is now, such as after moving it by hand."""
        self.find_inside()
        if self.tx is None or not self.inside:
            raise ValueError('line up the MRI first' if self.tx is None else 'no closed braincase was found at this bone threshold')
        self.say('Lining up the braincase…')
        t = sitk.Euler3DTransform(); t.SetCenter(self.middle()); A, b = self.matrix(); t.SetMatrix(A.ravel().tolist(), 1e-4)
        t.SetTranslation((A @ self.middle() + b - self.middle()).tolist())
        ct = sitk.Clamp(sitk.Cast(self.ct, sitk.sitkFloat32), sitk.sitkFloat32, -1000, 1800)
        self.set_tx(prep.line_up_braincase(ct, self.mr, t, *self.inside))
        return self.state()

    def matrix(self):
        b = np.array(self.tx.TransformPoint((0., 0., 0.)))
        return np.array([np.array(self.tx.TransformPoint(tuple(float(x) for x in e))) - b for e in np.eye(3)]).T, b

    def set_tx(self, tx):
        self.tx, self.even, self.brain = tx, None, None; self.meshes.pop('brain', None)

    def nudge(self, move, turn):
        """Move the MRI over the CT by mm, and turn it by degrees about the x, y and z axes through the middle of the braincase."""
        if self.tx is None:
            raise ValueError('line up the MRI first')
        r = sitk.Euler3DTransform(); r.SetCenter(self.middle()); r.SetRotation(*np.radians(turn).tolist()); r.SetTranslation([float(x) for x in move])
        back, (A, b) = r.GetInverse(), self.matrix(); o = np.array(back.TransformPoint((0., 0., 0.)))
        B = np.array([np.array(back.TransformPoint(tuple(float(x) for x in e))) - o for e in np.eye(3)]).T
        t = sitk.AffineTransform(3); t.SetMatrix((A @ B).ravel().tolist()); t.SetTranslation((A @ o + b).tolist()); self.set_tx(t)
        return self.state()

    def make_brain(self, **new):
        self.settings.update({k: v for k, v in new.items() if k in ('brainLevel', 'trim', 'smooth', 'brainEdits')}); s = self.settings
        if self.tx is None:
            raise ValueError('line up the MRI first')
        if self.even is None:
            self.say('Evening out the MRI…'); self.find_inside()
            if not self.inside:
                raise ValueError('no closed braincase was found in the CT at this bone threshold')
            g = prep.brain_grid(*self.inside); mri, m = prep.even_mri(self.mr, self.tx, *self.inside, g)
            self.even = (mri, m, g.sample(self.ct, outside=-1000), g)
        mri, m, hu, g = self.even
        if s['brainLevel'] is None:
            s['brainLevel'] = round(prep.brain_level(mri, m), 1)
        self.say('Building the brain…')
        self.brain = prep.brain_field(mri, m, hu, g, s['brainLevel'], s['level'], s['trim'], s['smooth'], edits=s['brainEdits'])
        self.meshes['brain'] = prep.surface(self.brain, g, 500000)
        return self.meshes['brain']

    # ---------- slices ----------
    def slice(self, axis, i, what):
        """One slice of the CT's voxels, across x, y or z: int16 for the scans, for 'masks' 1 = skull and 2 = brain."""
        g = self.grid; a = 2 - axis; i = min(max(i, 0), g.shape[a] - 1)
        if what == 'ct':
            return np.ascontiguousarray(np.take(self.hu, i, a))
        o = g.origin.copy(); o[axis] += i * g.step[axis]; sh = list(g.shape); sh[a] = 1; one = prep.Grid(o, g.step, sh)
        if what == 'mr':
            if self.mr is None or self.tx is None:
                return np.zeros([n for k, n in enumerate(g.shape) if k != a], np.int16)
            return np.clip(one.sample(self.mr, self.tx).squeeze(a) * (1000 / self.white), 0, 30000).astype(np.int16)
        out = np.zeros([n for k, n in enumerate(g.shape) if k != a], np.int16)
        for bit, f, fg in ((1, self.bone if self.skull is None else self.skull, self.lowGrid), (2, self.brain, self.even and self.even[3])):
            if f is not None:
                out |= np.where(one.sample(fg.image(f), outside=-1).squeeze(a) > 0, bit, 0).astype(np.int16)
        return out

    # ---------- saving ----------
    def save(self, name, parts, stand=None, skullTriangles=500000, brainTriangles=300000):
        name = re.sub(r'[^\w .-]+', '_', name).strip(' ._')[:60] or 'scan'; s = self.settings
        ways = {k: os.path.join(OUT, k) for k in ('skull', 'brain')}
        base, i = name, 2
        while any(os.path.exists(os.path.join(w, name + '.stl')) for w in ways.values()) or os.path.exists(os.path.join(HERE, 'saved', name + '.json')):
            name, i = f'{base} {i}', i + 1
        made = {}
        if 'skull' in parts:
            self.say('Building the skull in full detail…')
            m = self.low > s['level']; cut = prep.beyond(s['planes'], self.lowGrid)
            if cut is not None:
                m = m & (cut < 1)
            lo, hi = prep._extent(m, self.lowGrid) if m.any() else self.box
            for e in s['skullEdits']:                 # bone may have been added outside
                if e['add']:
                    p = np.array(e['points']); lo, hi = np.minimum(lo, p.min(0) - e['r']), np.maximum(hi, p.max(0) + e['r'])
            b, g = self.grid.box(np.array(lo) - 2, np.array(hi) + 2)
            f = prep.skull_field(self.hu[b], g, s['level'], s['fill'], s['planes'], s['skullEdits'], **(self.clearing()[0] if s['made'] else {}))
            self.say('Making the skull lighter…'); made['skull'] = prep.surface(f, g, skullTriangles)
        if 'brain' in parts:
            if self.brain is None:
                self.make_brain()
            self.say('Making the brain lighter…'); made['brain'] = prep.surface(self.brain, self.even[3], brainTriangles)
        if not made:
            raise ValueError('nothing was chosen to save')
        M = np.eye(4)
        if stand is not None:
            M = standing(s['planes'][stand], made.get('skull') or self.meshes.get('skull') or made['brain'])
        self.say('Saving…'); files = []
        for k, (v, t) in made.items():
            os.makedirs(ways[k], exist_ok=True); v = (v @ M[:3, :3].T + M[:3, 3]).astype(np.float32)
            p = os.path.join(ways[k], name + '.stl'); prep.write_stl(p, v, t, f'{k} from scan-prep, mm')
            files.append(dict(part=k, file=os.path.relpath(p, os.path.dirname(OUT)), triangles=len(t), mb=round(os.path.getsize(p) / 1e6, 1), size=[round(float(x), 1) for x in np.ptp(v, 0)]))
        os.makedirs(os.path.join(HERE, 'saved'), exist_ok=True)
        with open(os.path.join(HERE, 'saved', name + '.json'), 'w') as f:       # how it was made
            A, b = self.matrix() if self.tx is not None else (None, None)
            json.dump(dict(folder=self.folder, scans=self.ids, settings=s, scanner_to_file=M.tolist(), ct_to_mri=A is not None and dict(matrix=A.tolist(), offset=b.tolist()), files=files), f, indent=1)
        return dict(name=name, files=files)


def standing(plane, mesh):
    """Turns the head so that it stands on a cut: the cut flat at z = 0 with the head above it, over the origin. -> 4 x 4 matrix, scanner -> file."""
    n = np.array(plane['normal'], float); up = -n / np.linalg.norm(n); z = np.array([0, 0, 1.])
    v, c = np.cross(up, z), float(up[2])
    if c < -.9999:
        R = np.diag([1., -1., -1.])
    else:
        K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]]); R = np.eye(3) + K + K @ K / (1 + c)
    w = mesh[0][::7] @ R.T; mid = (w.min(0) + w.max(0)) / 2; mid[2] = R[2] @ np.array(plane['point'])
    M = np.eye(4); M[:3, :3] = R; M[:3, 3] = -mid
    return M


W = Work()


def choose():
    """The computer's own window for picking a folder. -> path, or None if it was closed or there is none."""
    if sys.platform == 'darwin':
        r = subprocess.run(['osascript', '-e', 'tell me to activate', '-e', 'POSIX path of (choose folder with prompt "Folder with the scans")'], capture_output=True, text=True)
        return r.stdout.strip() or None
    return None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=os.path.join(HERE, 'web'), **k)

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
        ok = host in ('localhost', '127.0.0.1') and (not origin or origin == f'http://{self.headers.get("Host")}')
        if not ok:
            self.send_error(403)
        return ok

    def reply(self, obj, code=200):
        raw = isinstance(obj, bytes); b = obj if raw else json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/octet-stream' if raw else 'application/json')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        if not self.local():
            return
        u = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == '/api/progress':
            return self.reply(dict(message=W.message, app='scan-prep 2'))
        if u.path == '/api/state':
            return self.reply(W.state())
        if u.path == '/api/mesh':
            m = W.meshes.get(q.get('part')); return self.reply(packed(*m)) if m else self.send_error(404)
        if u.path == '/api/slice':
            try:
                return self.reply(W.slice(int(q['axis']), int(q['i']), q['what']).tobytes())
            except (AttributeError, KeyError, ValueError, TypeError, IndexError):     # nothing open, or just being replaced
                return self.send_error(404)
        super().do_GET()

    def do_POST(self):
        if not self.local():
            return
        try:
            n = int(self.headers.get('Content-Length', 0))
            if n > 1 << 27:
                return self.send_error(413)
            r = json.loads(self.rfile.read(n) or b'{}'); do = self.path.removeprefix('/api/')
            if do == 'choose':
                return self.reply(dict(folder=choose()))
            todo = dict(open=W.open, load=W.load, whole=W.make_whole, cut=W.make_cut, align=W.align, refine=W.refine, nudge=W.nudge, brain=W.make_brain, save=W.save).get(do)
            if not todo:
                return self.send_error(404)
            if W.grid is None and do not in ('open', 'load'):
                raise ValueError('no scan is open')
            with LOCK:
                try:
                    out = todo(**r)
                finally:
                    W.say(None)
            self.reply(packed(*out) if isinstance(out, tuple) else out)
        except (KeyError, TypeError, ValueError, IndexError, RuntimeError, OSError) as e:
            if not isinstance(e, ValueError):
                traceback.print_exc()
            self.reply(dict(error=str(e).strip().split('\n')[-1] or type(e).__name__), 400)


def packed(v, t):
    return struct.pack('<II', len(v), len(t)) + v.tobytes() + t.tobytes()


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8770)
    ap.add_argument('--open', action='store_true')
    ap.add_argument('--out', default=OUT, help='folder with skull/ and brain/ in it')
    a = ap.parse_args(); OUT = os.path.abspath(a.out)
    srv = ThreadingHTTPServer(('127.0.0.1', a.port), Handler); url = f'http://localhost:{a.port}/'
    print(f'Scan prep: {url}  (Ctrl-C to stop)', flush=True)
    if a.open:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
