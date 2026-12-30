"""The pedestal that the arrays plug into and that is screwed onto a pedestal base. Only shown in the app, never exported.
    python scripts/array_pedestal.py            writes src/array-pedestal.json
Bottom centre at the origin, axis +Z, mm. Height, flange and neck diameter are Blackrock's for the 128-channel CerePort
(LB-0514; the 256-channel one has a 10.7 mm neck and is otherwise the same); its eight
holes meet those of the pedestal base (SPECS in src/components.js). All else is estimated from one photo, good to about
3 %; heights of the collar and thickness of the flange less so. The thread is drawn as rings."""
import json, math, os
import cadquery as cq

HEIGHT, FLANGE_R, RIM, SLOPE_TOP = 16.5, 9.5, 1.0, 2.3          # flange: thickness at the rim, and where it meets the neck
NECK_R, COLLAR_R, COLLAR = 6.0, 8.0, (6.5, 10.4)                # the collar has two flats, level with the neck
CREST_R, ROOT_R, PITCH = 7.0, 6.45, 1.3
FACE_R, FACE_Z = 5.85, HEIGHT - 0.3                             # white face with the contacts
LEAN = math.radians(15)
HOLE_AT, HOLE_R, SINK_R = 6.607 + 4.775 * math.tan(LEAN), 0.95, 1.55       # at the bottom of the pedestal, which is the top of the base
SLOT, SLOT_FROM = 1.1, 5.2                                      # three slots, a quarter turn apart; none where the wires leave, at 180 degrees
PADS, PAD = 0.66, 0.36                                          # spacing and size of the contacts


def body():
    p = [(0, 0), (FLANGE_R - 0.15, 0), (FLANGE_R, 0.15), (FLANGE_R, RIM - 0.2), (FLANGE_R - 0.2, RIM), (NECK_R + 0.4, SLOPE_TOP), (NECK_R, SLOPE_TOP + 0.4),
         (NECK_R, COLLAR[0]), (COLLAR_R - 0.5, COLLAR[0]), (COLLAR_R, COLLAR[0] + 0.5), (COLLAR_R, COLLAR[1] - 0.5), (COLLAR_R - 0.5, COLLAR[1]), (ROOT_R, COLLAR[1])]
    z = COLLAR[1] + 0.3
    while z + PITCH < HEIGHT - 0.2:
        p += [(ROOT_R, z), (CREST_R, z + 0.4), (CREST_R, z + 0.7), (ROOT_R, z + 1.1)]
        z += PITCH
    p += [(ROOT_R, HEIGHT), (FACE_R, HEIGHT), (FACE_R, FACE_Z - 1), (0, FACE_Z - 1)]
    s = cq.Workplane('XZ').polyline(p).close().revolve(360, (0, 0), (0, 1))
    for side in (1, -1):
        s = s.cut(cq.Workplane().box(20, 5, COLLAR[1] - COLLAR[0] + 0.001).translate((0, side * (NECK_R + 2.5), sum(COLLAR) / 2)))
    for k in range(8):
        a = math.radians(22.5 + 45 * k); out = cq.Vector(math.cos(a), math.sin(a), 0)
        lean = out * math.sin(LEAN) + cq.Vector(0, 0, math.cos(LEAN))
        s = s.cut(cq.Workplane(obj=cq.Solid.makeCylinder(HOLE_R, 5, out * HOLE_AT - lean * 1, lean)))
        s = s.cut(cq.Workplane(obj=cq.Solid.makeCone(HOLE_R, SINK_R + 0.6, 1.5, out * (HOLE_AT + 0.08) + cq.Vector(0, 0, 0.55), cq.Vector(0, 0, 1))))
    return cut_slots(s, COLLAR[1] + 0.3).val()


def cut_slots(s, low):
    for a in (-90, 0, 90):
        s = s.cut(cq.Workplane().box(5, SLOT, 10).translate((SLOT_FROM + 2.5, 0, low + 5)).rotate((0, 0, 0), (0, 0, 1), a))
    return s


def face():
    return cut_slots(cq.Workplane(origin=(0, 0, FACE_Z - 1)).circle(FACE_R - 0.05).extrude(1), COLLAR[1]).val()


def pads():
    v, f = [], []
    for i in range(12):
        for j in range(11):
            x, y = (i - 5.5) * PADS, (j - 5) * PADS
            if abs(x) + abs(y) > 5.4:                           # cut corners, as in the photo
                continue
            n, h = len(v), PAD / 2
            v += [(x - h, y - h, FACE_Z + 0.03), (x + h, y - h, FACE_Z + 0.03), (x + h, y + h, FACE_Z + 0.03), (x - h, y + h, FACE_Z + 0.03)]
            f += [(n, n + 1, n + 2), (n, n + 2, n + 3)]
    return v, f


def mesh(shape):
    if not shape.isValid():
        raise RuntimeError('invalid solid')
    v, f = [], []
    for q in shape.Faces():                                     # each face by itself, so that edges stay sharp
        a, b = q.tessellate(0.02, 0.2)
        f += [tuple(i + len(v) for i in t) for t in b]; v += [p.toTuple() for p in a]
    return v, f


if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    b = body(); box = b.BoundingBox()
    print(f'{len(b.Solids())} solid, {box.xlen:.2f} x {box.ylen:.2f} x {box.zlen:.2f} mm')
    out = {k: {'positions': [round(x, 3) for p in v for x in p], 'index': [i for t in f for i in t]} for k, (v, f) in (('body', mesh(b)), ('face', mesh(face())), ('pads', pads()))}
    json.dump(out, open(f'{root}/src/array-pedestal.json', 'w'), separators=(',', ':'))
    print({k: len(m['index']) // 3 for k, m in out.items()}, os.path.getsize(f'{root}/src/array-pedestal.json') // 1024, 'kB')
