"""Export the reference designs in test/designs and check them.
    python scripts/check_designs.py            STL: compared with the recorded volume, size and number of pieces
    python scripts/check_designs.py --step     also build every STEP file and measure it (about two minutes)
    python scripts/check_designs.py --write    record the STL figures, after a change that is meant to alter them"""
import json, os, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(root, 'backend'))
import numpy as np
import trimesh
import export_stl


def stl(tmp, name):
    m, pieces, notes = export_stl.build(json.load(open(f'{tmp}/{name}.json')))
    export_stl.write(m, f'{tmp}/{name}.stl')
    q = trimesh.load(f'{tmp}/{name}.stl')
    got = {'pieces': pieces, 'volume': round(float(m.volume()), 1), 'bounds': np.round(q.bounds, 2).tolist()}
    file = f'{root}/test/designs/{name}.json'
    j = json.load(open(file))
    if '--write' in sys.argv:
        j['stl'] = got
        with open(file, 'w') as f:
            f.write(subprocess.run(['node', '-e', 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(0)),null,1)+"\\n")'],
                                   input=json.dumps(j), capture_output=True, text=True, check=True).stdout)
        return True, got
    was = j['stl']
    ok = q.is_watertight and not notes and got['pieces'] == was['pieces'] and abs(got['volume'] / was['volume'] - 1) < 0.001
    return ok and np.abs(np.subtract(got['bounds'], was['bounds'])).max() < 0.02, f"{got}{'' if q.is_watertight else ' NOT WATERTIGHT'}, was {was}"


def step(tmp, name):
    log = ''
    for script in ('export_step.py', 'validate_step.py'):
        r = subprocess.run([sys.executable, f'{root}/backend/{script}', f'{tmp}/{name}.json', f'{tmp}/{name}.step'], capture_output=True, text=True)
        log += r.stdout + r.stderr
        if r.returncode:
            return False, log
    if 'WARNING fillet' in log or 'mm instead of' in log:
        return False, 'a fillet is missing or too small: ' + log
    return True, f"{log.count(chr(10) + 'ok ')} checks"


with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(['node', f'{root}/scripts/designs.mjs', '--out', tmp], check=True, stdout=subprocess.DEVNULL)
    names, bad = sorted(f[:-5] for f in os.listdir(tmp)), 0
    todo = [('STL', stl)] + ([('STEP', step)] if '--step' in sys.argv else [])
    with ThreadPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
        for kind, work in todo:
            for name, (ok, text) in zip(names, pool.map(lambda n: work(tmp, n), names)):
                print(f"{'ok  ' if ok else 'FAIL'} {kind} {name}: {text}", flush=True)
                bad += not ok
sys.exit(1 if bad else 0)
