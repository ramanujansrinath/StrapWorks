"""The pedestal that the arrays plug into and that is screwed onto a pedestal base. Only shown in the app, never exported.
    python scripts/array_pedestal.py            writes src/array-pedestal.json
Bottom centre at the origin, axis +Z, mm. Height, flange and neck diameter are Blackrock's for the 128-channel CerePort
(LB-0514; the 256-channel one has a 10.7 mm neck and is otherwise the same); its eight
holes are in line with those of the pedestal base (SPECS in src/components.js). All else is estimated from one photo, good to about
3 %; heights of the collar and thickness of the flange less so. The thread is drawn as rings."""
import json, math, os
import cadquery as cq

HEIGHT, FLANGE_R, RIM, NECK_FROM = 16.5, 9.5, 1.0, 2.3          # flange: thickness at the rim, and where its curve ends in the neck
NECK_R, COLLAR_R, COLLAR = 6.0, 8.0, (6.5, 10.4)                # the collar is an octagon; COLLAR_R: from the axis to its flats
CORNER, BEVEL = 2.0, 0.5                                        # its rounded corners, and its upper and lower edge
CREST_R, ROOT_R, PITCH = 7.0, 6.45, 1.3
FACE_R, FACE_Z = 5.85, HEIGHT - 0.3                             # white face with the contacts
LEAN = math.radians(15)                                         # the flange slopes by this much, and its holes are square to it
HOLE_AT = 6.607 + 4.775 * math.tan(LEAN)                        # at the bottom, exactly on the line of the holes in the base
HOLE_R, SINK_R, SINK = 0.95, 1.2, 0.3                           # countersinks look like 3.7 mm in the photo; wider than 2.4 they would break through the rim here
SLOT, SLOT_FROM = 1.1, 5.2                                      # three slots, a quarter turn apart; none where the wires leave, at 180 degrees
PADS, PAD = 0.66, 0.36                                          # spacing and size of the contacts


def top(r):
    """Height of the sloping top of the flange."""
    return RIM + (FLANGE_R - 0.1 - r) * math.tan(LEAN)


def body():
    low = top(NECK_R + 0.4)
    curve = [(NECK_R + 0.4 * (1 - math.sin(t)), NECK_FROM - (NECK_FROM - low) * math.cos(t)) for t in (math.pi / 2 * k / 6 for k in range(7))]
    p = [(0, 0), (FLANGE_R - 0.15, 0), (FLANGE_R, 0.15), (FLANGE_R, RIM - 0.1), (FLANGE_R - 0.1, RIM), *curve,
         (NECK_R, COLLAR[1] - 0.5), (ROOT_R, COLLAR[1] - 0.5)]
    z = COLLAR[1] + 0.3
    while z + PITCH < HEIGHT - 0.2:
        p += [(ROOT_R, z), (CREST_R, z + 0.4), (CREST_R, z + 0.7), (ROOT_R, z + 1.1)]
        z += PITCH
    p += [(ROOT_R, HEIGHT), (FACE_R, HEIGHT), (FACE_R, FACE_Z - 1), (0, FACE_Z - 1)]
    s = cq.Workplane('XZ').polyline(p).close().revolve(360, (0, 0), (0, 1))
    collar = (cq.Workplane(origin=(0, 0, COLLAR[0])).polygon(8, 2 * COLLAR_R / math.cos(math.pi / 8)).extrude(COLLAR[1] - COLLAR[0])
              .rotate((0, 0, 0), (0, 0, 1), 22.5).edges('|Z').fillet(CORNER).faces('<Z or >Z').edges().chamfer(BEVEL))
    s = s.union(collar)
    for k in range(8):
        a = math.radians(22.5 + 45 * k); out = cq.Vector(math.cos(a), math.sin(a), 0)
        lean = out * math.sin(LEAN) + cq.Vector(0, 0, math.cos(LEAN))
        t = (top(HOLE_AT)) / (math.cos(LEAN) + math.sin(LEAN) * math.tan(LEAN))      # along the hole, from the bottom to the slope
        wide = 0.15 * (SINK_R - HOLE_R) / SINK                  # carried on a little above the slope
        s = s.cut(cq.Workplane(obj=cq.Solid.makeCylinder(HOLE_R, 5, out * HOLE_AT - lean * 1, lean)))
        s = s.cut(cq.Workplane(obj=cq.Solid.makeCone(HOLE_R, SINK_R + wide, SINK + 0.15, out * HOLE_AT + lean * (t - SINK), lean)))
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


def mesh(shape, fine=0.02, turn=0.2):
    if not shape.isValid():
        raise RuntimeError('invalid solid')
    v, f = [], []
    for q in shape.Faces():                                     # each face by itself, so that edges stay sharp
        a, b = q.tessellate(fine, turn)
        f += [tuple(i + len(v) for i in t) for t in b]; v += [p.toTuple() for p in a]
    return v, f


if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    b = body(); box = b.BoundingBox()
    print(f'{len(b.Solids())} solid, {box.xlen:.2f} x {box.ylen:.2f} x {box.zlen:.2f} mm')
    out = {k: {'positions': [round(x, 3) for p in v for x in p], 'index': [i for t in f for i in t]} for k, (v, f) in (('body', mesh(b)), ('face', mesh(face())), ('pads', pads()))}
    json.dump(out, open(f'{root}/src/array-pedestal.json', 'w'), separators=(',', ':'))
    print({k: len(m['index']) // 3 for k, m in out.items()}, os.path.getsize(f'{root}/src/array-pedestal.json') // 1024, 'kB')
