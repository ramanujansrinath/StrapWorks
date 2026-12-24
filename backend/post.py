"""The headpost itself, rebuilt as exact CAD from reference/headpost geom.stl (units mm).
Base centre at the origin, axis +Z, flat front facing -Y. The STL has its base at z = 9.

    python backend/post.py            compare with the STL and rewrite src/post-mesh.json
"""
import math
import cadquery as cq

BASE_R, BASE_H = 6.35, 3.0          # disc at the bottom, 1/2 inch across
SHAFT_R = 5.5626
HEIGHT = 30.0                       # highest point, at the back edge of the sloping top
FRONT, SIDE, SIDE_ANGLE = 3.91, 4.625, 4.5      # distances of the flats from the axis; side taper, degrees
BLEND_R, BLEND_Z = 3.175, 6.96      # flats run out into the shaft on this radius, centred at this height
AXIS_HEIGHT = 29.3185               # top on the axis


def _flat(distance, angle):
    """Material outside a flat whose outward normal is at `angle` degrees, with its run-out blend."""
    a = math.radians(angle)
    plane = cq.Plane((0, 0, 0), (math.cos(a), math.sin(a), 0), (math.sin(a), -math.cos(a), 0))   # x out, y up
    c, k = distance + BLEND_R, math.sqrt(0.5)
    return (cq.Workplane(plane).moveTo(distance, 60).lineTo(distance, BLEND_Z)
            .threePointArc((c - k * BLEND_R, BLEND_Z - k * BLEND_R), (c, BLEND_Z - BLEND_R))
            .lineTo(30, BLEND_Z - BLEND_R).lineTo(30, 60).close().extrude(20, both=True))


def _top():
    """Everything under the rounded top: an arch that widens and rises towards the back."""
    def arch(y):
        r, z = 4.6478 + 0.0782 * y, 33.6705 - 9 + 0.04435 * y
        e = cq.Edge
        P = lambda x, h: cq.Vector(x, y, h)  # noqa: E731
        return cq.Wire.assembleEdges([e.makeThreePointArc(P(-r, z), P(0, z + r), P(r, z)), e.makeLine(P(r, z), P(6.5, z)),
                                      e.makeLine(P(6.5, z), P(6.5, -1)), e.makeLine(P(6.5, -1), P(-6.5, -1)),
                                      e.makeLine(P(-6.5, -1), P(-6.5, z)), e.makeLine(P(-6.5, z), P(-r, z))])
    return cq.Workplane(obj=cq.Solid.makeLoft([arch(-7), arch(7)], True))


def make_shaft():
    """All but the disc. Starts inside the disc, so that it can be fused to it."""
    shaft = cq.Workplane(origin=(0, 0, 1)).circle(SHAFT_R).extrude(HEIGHT + 2)
    shaft = shaft.cut(_flat(FRONT, -90)).cut(_flat(SIDE, -SIDE_ANGLE)).cut(_flat(SIDE, 180 + SIDE_ANGLE)).intersect(_top())
    for z, r in ((21.530 - 9, 1.632), (32.640 - 9, 1.8288)):
        shaft = shaft.cut(cq.Workplane('XZ', origin=(0, 0, z)).circle(r).extrude(10, both=True))
    shaft = shaft.cut(cq.Workplane('XZ', origin=(0, 5.0, 32.640 - 9)).circle(3.1755).extrude(-5))     # spot-face at the back
    return shaft


def make_post():
    body = cq.Workplane().circle(BASE_R).extrude(BASE_H).union(make_shaft()).val()
    solid = body.Solids()
    if len(solid) != 1 or not solid[0].isValid():
        raise RuntimeError('headpost: invalid solid')
    return solid[0]


if __name__ == '__main__':
    import json, os
    import numpy as np, trimesh
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    p = make_post()
    v, f = p.tessellate(0.002, 0.05)
    mine = trimesh.Trimesh([q.toTuple() for q in v], f)
    ref = trimesh.load(f'{root}/reference/headpost geom.stl'); ref.apply_translation([0, 0, -9])
    far = [np.abs(trimesh.proximity.closest_point(b, trimesh.sample.sample_surface(a, 8000, seed=1)[0])[1]) for a, b in ((mine, ref), (ref, mine))]
    print(f'volume {p.Volume():.2f} mm3, STL {ref.volume:.2f}; {len(p.Faces())} faces; bounds {mine.bounds.round(3).tolist()}')
    print('distance between surfaces, mm: max %.4f / %.4f, mean %.4f' % (far[0].max(), far[1].max(), far[0].mean()))
    v, f = p.tessellate(0.01, 0.12)
    json.dump({'positions': [round(x, 4) for q in v for x in q.toTuple()], 'index': [i for t in f for i in t]}, open(f'{root}/src/post-mesh.json', 'w'))
