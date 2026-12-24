"""Picture every design in some folders and write one summary table.
    python scripts/gallery.py output/stress            (each subfolder holds N.json + N.step)"""
import glob, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

root = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__))
steps = sorted(glob.glob(f'{root}/*/*.step'), key=lambda p: (os.path.dirname(p), int(''.join(filter(str.isdigit, os.path.basename(p))) or 0)))


def draw(p):
    b = p[:-5]
    if not os.path.exists(b + '.png') or os.path.getmtime(b + '.png') < os.path.getmtime(p):
        r = subprocess.run([sys.executable, f'{here}/render.py', b + '.json', p, b + '.png'], capture_output=True, text=True)
        if r.returncode:
            return f'{p}: {r.stderr[-300:]}'


with ThreadPoolExecutor(4) as ex:
    bad = [e for e in ex.map(draw, steps) if e]
out = ['# Stress designs', '', 'Gaps are first / inter-hole / last, in mm. Gap under foot and bone are the worst over the design.', '',
       '| Design | Centre x, y | Built in | Feet: angle, holes (gaps) | Max gap under a foot | Cuts into bone | Thinnest bone at a screw | Warnings |', '|---|---|---|---|---|---|---|---|']
for p in steps:
    b = p[:-5]
    d = json.load(open(b + '.json'))
    rel = os.path.relpath(b, root)
    feet = []
    for f in d['feet']:
        a = [h['arc'] for h in f['holes']]
        g = [x - f.get('startRadius', d['params']['hubDiameter'] / 2) for x in a[:1]] + [y - x for x, y in zip(a, a[1:])]
        feet.append(f"{'' if f.get('part') is None else f['label'] + ': '}{f['angle']:.0f}°, {len(a)} ({' / '.join(f'{x:.1f}' for x in g)})")
    bone = [h['boneThickness'] for f in d['feet'] for h in f['holes'] if h['boneThickness'] is not None]
    pen = max(f['fit']['penetration'] for f in d['feet'])
    c = d['pose']['centre']
    out.append(f"| [{rel}]({rel}.png) | {c[0]:.1f}, {c[1]:.1f} | {', '.join(k['label'] for k in d.get('components', [])) or 'nothing'} | {'<br>'.join(feet)} | {max(f['fit']['maxGap'] for f in d['feet']):.2f} mm | "
               f"{f'**{pen:.2f} mm**' if pen > 0.02 else 'no'} | {min(bone, default=0):.1f} mm | {'<br>'.join(d['warnings']) or 'none'} |")
open(f'{root}/README.md', 'w').write('\n'.join(out) + '\n')
print(f'{len(steps)} designs, {len(bad)} picture failures'); print('\n'.join(bad))

import matplotlib; matplotlib.use('Agg')                       # noqa: E402,E702
import matplotlib.pyplot as plt                                # noqa: E402
rows = -(-len(steps) // 5)
fig, axes = plt.subplots(rows, 5, figsize=(20, 3.5 * rows), layout='constrained', squeeze=False)
for ax in axes.flat:
    ax.axis('off')
for ax, p in zip(axes.flat, steps):
    if os.path.exists(p[:-5] + '.png'):
        im = plt.imread(p[:-5] + '.png')
        w = im.shape[1] // 3
        ax.imshow(im[:int(im.shape[1] * 0.3), w:2 * w]); ax.set_title(os.path.relpath(p[:-5], root))
fig.savefig(f'{root}/overview.png', dpi=70)
