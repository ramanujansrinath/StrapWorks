"""Random layouts through everything: fit -> STL -> STEP -> measured, as the app does it, in parallel.
    python scripts/stress.py                                       a few of every kind on a made-up skull
    python scripts/stress.py --skull 2                             on a real one from test/skulls.js
    python scripts/stress.py --skull f.stl --scale 0.03937 --up 0,0,1    on any other; --up: where the top of the head points
    python scripts/stress.py --kinds wide,long --count 6 --seed 10  choose what (kinds: test/layouts.js)
    python scripts/stress.py --stl                                  no STEP: seconds instead of minutes
Designs go to a temporary folder unless --keep DIR. A layout may be refused, or fail to export, only if the design had a
serious warning about it. Whatever takes longer than the app allows while several run at once is timed again on its own."""
import argparse, json, os, re, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('--kinds'); ap.add_argument('--count', default='3'); ap.add_argument('--seed', default='1')
ap.add_argument('--skull'); ap.add_argument('--scale', default='1'); ap.add_argument('--up', default='0,0,1'); ap.add_argument('--keep'); ap.add_argument('--stl', action='store_true')
ap.add_argument('--jobs', type=int, default=3)
a = ap.parse_args()
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIMIT = int(re.search(r'EXPORT_LIMIT = (\d+)', open(f'{root}/backend/server.py').read())[1])          # seconds, for export and for check each
SERIOUS = re.compile(r'^cannot|cuts|too sharply|overlap|runs into|cannot be built|in the way|no straight driver', re.I)


def script(name, *args):
    t = time.time()
    try:
        r = subprocess.run([sys.executable, f'{root}/backend/{name}', *args], cwd=root, capture_output=True, text=True, timeout=1.5 * LIMIT)
        return r.returncode, r.stdout + r.stderr, time.time() - t
    except subprocess.TimeoutExpired:
        return 1, 'FAIL stopped: far over the time limit', time.time() - t


def run(tmp, c):
    """-> ok | warned | refused | FAIL, and why"""
    if c.get('refused'):
        return 'refused', c['refused'], {}
    if c['faults']:
        return 'FAIL', 'fit: ' + ' ; '.join(c['faults'])[:400], {}
    j, base = f"{tmp}/{c['name']}.json", f"{tmp}/{c['name']}"
    said, times, notes = [w for w in c['warnings'] if SERIOUS.search(w)], {'fit': c['seconds']}, []
    for what, args in [('export_stl', (j, base + '.stl'))] + ([] if a.stl else [('export_step', (j, base + '.step')), ('validate_step', (j, base + '.step'))]):
        code, log, times[what] = script(what + '.py', *args)
        why = ' | '.join(l for l in log.splitlines() if re.search(r'FAIL|NOT EXP|Error|WARNING', l) and 'not measured' not in l)
        if code or what == 'export_stl' and 'WARNING' in log:
            return ('warned' if said else 'FAIL'), f"{what}: {(why or log)[-400:]}" + (f'   (design warned: {said[0]})' if said else ''), times
        notes += re.findall(r'.*fillet.*', log) if what == 'export_step' else []
        if times[what] > LIMIT:
            return 'slow', f'{what} took {times[what]:.0f} s, the app stops at {LIMIT}', times
    return 'ok', ' | '.join(notes), times


def main(tmp):
    cmd = ['node', f'{root}/scripts/layouts.mjs', '--out', tmp, '--count', a.count, '--seed', a.seed]
    cmd += (['--kinds', a.kinds] if a.kinds else []) + (['--skull', a.skull if a.skull.isdigit() else os.path.abspath(a.skull), '--scale', a.scale, '--up', a.up] if a.skull else [])
    cases = [json.loads(l) for l in subprocess.run(cmd, check=True, capture_output=True, text=True).stdout.splitlines()]
    count, slow, again = {}, [], []

    def results():
        with ThreadPoolExecutor(a.jobs) as pool:
            for c, got in zip(cases, pool.map(lambda c: run(tmp, c), cases)):
                if got[0] == 'slow':
                    again.append(c)
                else:
                    yield c, got
        for c in again:
            kind, why, times = run(tmp, c)
            yield c, ('FAIL' if kind == 'slow' else kind, why + '   (alone)', times)
    for c, (kind, why, times) in results():
        count[kind] = count.get(kind, 0) + 1
        slow.append((sum(times.values()), c['name']))
        size = f"{c['components']} components, {c['straps']} straps, {c['screws']} screws" if 'components' in c else ''
        print(f"{kind:8}{c['name']:12}{size}  " + ' '.join(f"{k.split('_')[-1] if k != 'validate_step' else 'check'} {v:.0f}s" for k, v in times.items()) + f'  {why}', flush=True)
    print(', '.join(f'{n} {k}' for k, n in count.items()) + f'; slowest {max(slow)[1]} at {max(slow)[0]:.0f} s in all')
    return 1 if count.get('FAIL') else 0


if a.keep:
    os.makedirs(a.keep, exist_ok=True)
    sys.exit(main(a.keep))
with tempfile.TemporaryDirectory() as tmp:
    sys.exit(main(tmp))
