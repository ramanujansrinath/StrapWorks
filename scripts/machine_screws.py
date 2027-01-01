"""The machine screws that hold the array pedestal on its base, and the set screws in the cap of a chamber. Only shown in the app, never exported.
    python scripts/machine_screws.py           writes src/machine-screws.json
Machine screw: axis +Z, mm, z = 0 where its hole starts at the bottom of the pedestal; its head fills the countersink there.
Set screw: along +X, as it stands in the first hole of the cap (scripts/chamber_cap.py), its point in the groove of the chamber.
Assumed: M1.6 (the holes of the base are 1.6 mm) and M2, their lengths, and hexagon sockets. The threads are drawn as rings."""
import json, math, os
import cadquery as cq
from array_pedestal import HOLE_AT, HOLE_R, LEAN, SINK, SINK_R, mesh, top
from chamber_cap import CHAMBER_R, GROOVE

GAP = 0.03                                  # to what is around them: touching, the two flicker
LENGTH, CREST_R, CORE_R, PITCH = 4.0, 0.8 - GAP, 0.58, 0.35        # 4 mm stays inside even the lowest base, 3 mm
SOCKET, SOCKET_DEEP = 0.9, 0.6              # across the flats
SET_LENGTH, SET_CREST_R, SET_CORE_R, SET_PITCH, SET_SOCKET, SET_DEEP = 2.5, 1.0 - GAP, 0.78, 0.4, 0.9, 1.0
FLOOR_R, POINT_R = CHAMBER_R - 0.5, 0.2     # bottom of the groove, whose sides slope by 45 degrees; the end of the screw's cone, which slopes the same


def thread(z, end, crest, core, pitch):
    """Outline of the rings from z down to end, starting and ending on the core."""
    p = []
    while z - pitch > end:
        p += [(core, z), (crest, z - 0.4 * pitch), (crest, z - 0.55 * pitch), (core, z - 0.95 * pitch)]; z -= pitch
    return p


def turned(outline, across, deep):
    """The solid of that outline [(radius, z), ...], from the top down, with a hexagon socket in its top."""
    s, z = cq.Workplane('XZ').polyline(outline).close().revolve(360, (0, 0), (0, 1)), outline[0][1]
    return s.cut(cq.Workplane(origin=(0, 0, z - deep)).polygon(6, across / math.cos(math.pi / 6)).extrude(deep + 1)).val()


def machine_screw():
    z = top(HOLE_AT) / (math.cos(LEAN) + math.sin(LEAN) * math.tan(LEAN)) - 0.02      # the slope around the hole, measured along it
    head = SINK_R - GAP; neck = z - SINK * (head - CREST_R) / (SINK_R - HOLE_R)       # the head narrows as the countersink does
    end = z - LENGTH
    return turned([(0, z), (head, z), (CREST_R, neck), (CORE_R, neck - 0.1), *thread(neck - 0.12, end + 0.2, CREST_R, CORE_R, PITCH), (CORE_R, end + 0.15), (CORE_R - 0.15, end), (0, end)], SOCKET, SOCKET_DEEP)


def set_screw():
    tip = FLOOR_R + 0.05; z = tip + SET_LENGTH; cone = tip + SET_CORE_R - POINT_R
    s = turned([(0, z), (SET_CORE_R, z), *thread(z - 0.02, cone, SET_CREST_R, SET_CORE_R, SET_PITCH), (SET_CORE_R, cone), (POINT_R, tip), (0, tip)], SET_SOCKET, SET_DEEP)
    return s.rotate(cq.Vector(0, 0, 0), cq.Vector(0, 1, 0), 90).translate(cq.Vector(0, 0, -GROOVE))


if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); out = {}
    for k, s in (('machine', machine_screw()), ('set', set_screw())):
        v, f = mesh(s, 0.02, 0.4); b = s.BoundingBox()
        print(f'{k}: {len(s.Solids())} solid, {b.xlen:.2f} x {b.ylen:.2f} x {b.zlen:.2f} mm, {len(f)} triangles')
        out[k] = {'positions': [round(x, 3) for p in v for x in p], 'index': [i for t in f for i in t]}
    json.dump(out, open(f'{root}/src/machine-screws.json', 'w'), separators=(',', ':'))
    print(os.path.getsize(f'{root}/src/machine-screws.json') // 1024, 'kB')
