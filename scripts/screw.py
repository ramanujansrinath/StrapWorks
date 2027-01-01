"""The screw that is shown in the holes of the straps: VOI (Movora) 2.7 mm titanium cortical screw, 7 mm long, with a 2.4 mm cruciform head
(TI ST 270.07A). Only shown in the app, never exported.
    python scripts/screw.py                    writes src/screw.json
Axis +Z, mm; z = 0 is the flat top of the head. Known: thread 2.7 mm, length 7 mm, head 4.0 mm wide. The rest (core, pitch, neck, the
shape of the tip and of the cross) is ordinary for such screws and assumed. The thread is drawn as rings."""
import json, math, os
import cadquery as cq
from array_pedestal import mesh

LENGTH, HEAD_R, CREST_R, CORE_R, PITCH = 7.0, 2.0, 1.35, 0.95, 1.0
RIM, NECK_R, NECK = 0.12, 1.3, 1.5          # height of the head's edge; the smooth neck, and where it ends
TIP = 1.2                                   # the thread runs out in a point over this length
SLOT, ARM, DEEP = 0.55, 1.3, 0.8            # the cross: width, half length, depth


def screw():
    p = [(0, 0), (HEAD_R - 0.08, 0), (HEAD_R, -0.06), (HEAD_R, -RIM), (NECK_R, -RIM - (HEAD_R - NECK_R)), (NECK_R, -NECK), (CORE_R, -NECK - 0.2)]
    z = NECK + 0.2
    while z + PITCH < LENGTH - TIP * 0.6:
        k = min(1.0, (LENGTH - z - PITCH / 2) / TIP); r = CORE_R + (CREST_R - CORE_R) * k
        p += [(CORE_R, -z - 0.35), (r, -z - 0.55), (r, -z - 0.65), (CORE_R, -z - 0.95)]; z += PITCH
    p += [(0.25, -LENGTH + 0.1), (0, -LENGTH)]
    s = cq.Workplane('XZ').polyline(p).close().revolve(360, (0, 0), (0, 1))
    for a in (0, 90):
        s = s.cut(cq.Workplane().box(2 * ARM, SLOT, 2 * DEEP).rotate((0, 0, 0), (0, 0, 1), a))
    return s.val()


if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    c = screw(); v, f = mesh(c, 0.03, 0.35)
    print(f'{len(c.Solids())} solid, {max(p[2] for p in v) - min(p[2] for p in v):.2f} mm long, {2 * max(math.hypot(*p[:2]) for p in v):.2f} mm wide, {len(f)} triangles')
    json.dump({'positions': [round(x, 3) for p in v for x in p], 'index': [i for t in f for i in t]}, open(f'{root}/src/screw.json', 'w'), separators=(',', ':'))
    print(os.path.getsize(f'{root}/src/screw.json') // 1024, 'kB')
