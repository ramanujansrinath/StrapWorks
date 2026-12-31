"""The cap of a recording chamber: a plain lid that goes over the wall, with holes for the set screws that lock it. Only shown in the app, never exported.
    python scripts/chamber_cap.py              writes src/chamber-cap.json
Axis +Z, mm. z = 0 is the top of the chamber, whatever its height; the set screws point into the middle of the groove,
4 mm below that (SPECS.chamber in src/components.js). Wall and lid are 2 mm thick; how far it reaches down, the play
around the chamber and the size of the holes are assumed."""
import json, os
import cadquery as cq
from array_pedestal import mesh

CHAMBER_R, GROOVE = 12, 4.0                 # as in src/components.js: outer radius, middle of the groove below the top
PLAY, WALL, LID = 0.15, 2.0, 2.0
ABOVE = 0.1                                 # the lid is drawn this far above the chamber: touching, the two flicker
SKIRT = 6.5                                 # how far down the chamber it reaches
HOLES, HOLE_R = 4, 1.0                      # for M2 set screws
EDGE = 0.4


def cap():
    r = CHAMBER_R + PLAY
    s = cq.Workplane(origin=(0, 0, -SKIRT)).circle(r + WALL).extrude(SKIRT + ABOVE + LID).faces('>Z').edges().fillet(EDGE)
    s = s.cut(cq.Workplane(origin=(0, 0, -SKIRT)).circle(r).extrude(SKIRT + ABOVE))
    for k in range(HOLES):
        a = cq.Workplane('YZ', origin=(0, 0, -GROOVE)).circle(HOLE_R).extrude(r + WALL + 1).rotate((0, 0, 0), (0, 0, 1), 360 / HOLES * k)
        s = s.cut(a)
    return s.val()


if __name__ == '__main__':
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    c = cap(); v, f = mesh(c); box = c.BoundingBox()
    print(f'{len(c.Solids())} solid, {box.xlen:.2f} x {box.ylen:.2f} x {box.zlen:.2f} mm, {len(f)} triangles')
    json.dump({'positions': [round(x, 3) for p in v for x in p], 'index': [i for t in f for i in t]}, open(f'{root}/src/chamber-cap.json', 'w'), separators=(',', ':'))
    print(os.path.getsize(f'{root}/src/chamber-cap.json') // 1024, 'kB')
