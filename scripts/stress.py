"""Random designs through conform -> STEP -> validate, in parallel.
    python scripts/stress.py [count] [--skull file.stl --scale k --at x,y --spread mm]"""
import argparse, json, math, os, random, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

ap = argparse.ArgumentParser()
ap.add_argument('count', type=int, nargs='?', default=16)
ap.add_argument('--skull'); ap.add_argument('--scale', default='1'); ap.add_argument('--at', default='0,0')
ap.add_argument('--spread', type=float, default=10); ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--parts', type=int, default=0, help='up to this many chambers and pedestal bases per design')
ap.add_argument('--partfeet', action='store_true', help='give most parts one or two feet of their own')
ap.add_argument('--only', type=int); ap.add_argument('--keep')
a = ap.parse_args()
rnd = random.Random(a.seed)
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tmp = a.keep or os.path.join(root, 'output', 'stress', time.strftime('%Y%m%d-%H%M%S') + f'-seed{a.seed}')
os.makedirs(tmp, exist_ok=True)


def case(i):
    n, ang, feet = rnd.randint(1, 7), rnd.uniform(0, 360), []
    w = [rnd.random() ** 2 for _ in range(n)]             # random gaps of at least 38 deg between feet
    for k in w:
        feet.append(f'{ang % 360:.1f}:{rnd.choice([1, 2, 2, 3, 3, 4])}'
                    f':{rnd.uniform(4, 8):.1f}:{rnd.uniform(5.8, 9):.1f}:{rnd.uniform(5.8, 11):.1f}')
        ang += 38 + (360 - 38 * n) * k / sum(w)
    x, y = (float(k) + rnd.uniform(-a.spread, a.spread) for k in a.at.split(','))
    src = ['--skull', a.skull, '--scale', a.scale] if a.skull else [
        '--synthetic', json.dumps({'radii': [rnd.uniform(28, 40), rnd.uniform(38, 50), rnd.uniform(28, 35)], 'bump': rnd.uniform(0, .5)})]
    parts = []
    for _ in range(rnd.randint(1, a.parts) if a.parts else 0):      # mostly on or near a foot
        t = math.radians(float(rnd.choice(feet).split(':')[0]) + rnd.uniform(-25, 25)) if rnd.random() < 0.8 else rnd.uniform(0, 6.283)
        r = rnd.uniform(16, 30)
        parts.append(f"--part={rnd.choice(['chamber', 'pedestal'])}@{x + r * math.cos(t):.1f},{y + r * math.sin(t):.1f}:{rnd.uniform(0, 45):.0f}"
                     + ('/' + '+'.join(f'{rnd.uniform(-180, 180):.0f}:{rnd.randint(1, 3)}' for _ in range(rnd.randint(1, 2))) if a.partfeet and rnd.random() < 0.8 else ''))
    return i, src + parts + [f'--at={x:.1f},{y:.1f}', '--feet=' + ','.join(feet), f'--tilt={rnd.uniform(-10, 10):.1f},{rnd.uniform(-10, 10):.1f}']


def run(c):
    i, args = c
    j, s = f'{tmp}/{i}.json', f'{tmp}/{i}.step'
    log = ''
    for cmd in (['node', 'scripts/design.mjs', *args, '--out', j], [sys.executable, 'backend/export_step.py', j, s],
                [sys.executable, 'backend/validate_step.py', j, s]):
        try:
            r = subprocess.run(cmd, cwd=root, capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired:
            return i, False, args[-3:], 'timeout ' + cmd[1]
        log += r.stdout + r.stderr
        if r.returncode == 2 and any('too sharply' in l for l in log.splitlines()):
            return i, None, args[-3:], 'refused, and the design step had warned: skull turns up too sharply'
        if 'too far apart around the head' in log:
            return i, None, args[-3:], 'refused at the design step: a part is too far around the head'
        if r.returncode == 2 and 'wall runs past the edge' in log:
            return i, None, args[-3:], 'refused, and the design step had warned: part hangs over the edge of the skull'
        if r.returncode == 2 and 'is in the way of' in log.split('NOT EXPORTED')[-1]:
            return i, None, args[-3:], 'refused, and the design step had warned: parts run into each other'
        if 'No skull under' in log:
            return i, None, args[-3:], 'skipped: the random spot is not over bone'
        if r.returncode:
            keep = [l for l in log.splitlines() if 'FAIL' in l or 'NOT EXP' in l or 'Error' in l or 'WARNING fillet' in l]
            return i, False, args[-3:], ' | '.join(keep)[-400:]
    fil = [l for l in log.splitlines() if 'WARNING fillet' in l]
    n = sum(l.startswith('WARNING') for l in log.splitlines())
    return i, True, args[-3:], ' '.join(fil) + f' [{n} warnings]'


with ThreadPoolExecutor(min(3, os.cpu_count() or 1)) as ex:
    res = list(ex.map(run, [c for c in [case(i) for i in range(a.count)] if a.only in (None, c[0])]))
for i, ok, args, note in res:
    print({True: 'ok     ', None: 'refused', False: 'FAIL   '}[ok], i, *args, note)
print(f'{sum(r[1] is True for r in res)}/{len(res)} valid, {sum(r[1] is None for r in res)} refused with a warning')
sys.exit(any(r[1] is False for r in res))
