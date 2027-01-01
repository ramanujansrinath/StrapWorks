"""The low-profile headpost with a dovetail, as exact CAD (units mm). Its holder, fork and cap are in scripts/dovetail_kit.py.

Measured from a drawing of a commercial one (good to about 0.1 mm) and rounded. z = 0 is the shoulder, the top of the round base,
whose height is set in the app; axis +Z. Seen from above: a wedge, narrow in front (-Y), with a rib behind it that reaches the back.
Threads are drawn as plain holes at the size to drill before tapping."""
import math
import cadquery as cq

BASE_R = 6.35                       # the round base, 1/2 inch across
HEIGHT = 14.0                       # of the dovetail over the shoulder
EDGE = 0.4                          # chamfer around the shoulder, and along the top
ANGLE = 25.0                        # of each side of the wedge
FRONT, BACK = -4.0, 2.35            # y of its narrow and of its wide face
NARROW = 5.13                       # width of the narrow face, to sharp corners
CORNER = 0.5                        # rounding of the four corners
RIB = 5.6                           # width of the rib
RIB_ROUND = 2.5                     # of the upper end of its back
TAP_10_24, TAP_6_32 = 3.797, 2.705  # drills no. 25 and no. 36
CROSS_Z = HEIGHT / 2                # cross hole, front to back; the hole in the top ends in it
SINK_10_24, SINK_6_32 = 4.9, 3.9    # countersinks at the mouths of the holes
AXIS_LENGTH = CROSS_Z - TAP_10_24 / 2       # metal on the axis, from the shoulder to the cross hole


def half_width(y):
    """Of the wedge, at this y."""
    return NARROW / 2 + (y - FRONT) * math.tan(math.radians(ANGLE))


def wedge(z, tall, grow=0.0, corner=CORNER):
    """The wedge alone, as a prism. grow: that much bigger on every side."""
    a = math.radians(ANGLE)
    lo, hi = FRONT - grow, BACK + grow
    w = lambda y: half_width(y) + grow / math.cos(a)        # noqa: E731
    s = cq.Workplane(origin=(0, 0, z)).polyline([(-w(lo), lo), (w(lo), lo), (w(hi), hi), (-w(hi), hi)]).close().extrude(tall)
    return s.edges('|Z').fillet(corner) if corner else s


def rib(z, tall, grow=0.0, back=9.0):
    """The rib alone: starts inside the wedge and runs out of the back."""
    return cq.Workplane(origin=(0, 0, z)).center(0, back / 2).rect(RIB + 2 * grow, back).extrude(tall)


def drill(r, sink, start, along, deep):
    """A hole with a 90 degree countersink at its mouth."""
    p, u = cq.Vector(*start), cq.Vector(*along)
    c, over = sink / 2 - r, 0.3
    return cq.Workplane(obj=cq.Solid.makeCylinder(r, deep + 1, p - u, u)).union(cq.Workplane(obj=cq.Solid.makeCone(sink / 2 + over, r, c + over, p - u * over, u)))


def _standing():
    """What is left standing above the shoulder, before the outside is made round."""
    s = wedge(-2, HEIGHT + 2).union(rib(-2, HEIGHT + 2)).faces('>Z').edges().chamfer(EDGE)
    for hole in (drill(TAP_10_24 / 2, SINK_10_24, (0, FRONT, CROSS_Z), (0, 1, 0), 14), drill(TAP_6_32 / 2, SINK_6_32, (0, 0, HEIGHT), (0, 0, -1), HEIGHT - CROSS_Z)):
        s = s.cut(hole)
    return s


def make_cutter():
    """What to take away from a cylinder of radius BASE_R that is HEIGHT taller than the shoulder. Every cut runs across
    its surface at an angle: joining a dovetail to the base instead would mean fusing two equal cylinders, which is unreliable."""
    block = cq.Workplane().circle(12).extrude(HEIGHT + 3).cut(_standing())
    ring = cq.Workplane('XZ').polyline([(BASE_R - EDGE, 0), (BASE_R - EDGE, 1), (12, 1), (12, -EDGE - (12 - BASE_R))]).close().revolve(360, (0, 0), (0, 1))
    ring = ring.cut(rib(-9, 20, back=14))                    # the rib runs over the edge of the shoulder
    c, z = BASE_R + 0.05 - RIB_ROUND, HEIGHT - RIB_ROUND     # not quite tangent to the outside, for the same reason
    end = (cq.Workplane('XZ').moveTo(c, HEIGHT).threePointArc((c + RIB_ROUND * math.sqrt(0.5), z + RIB_ROUND * math.sqrt(0.5)), (c + RIB_ROUND, z))
           .lineTo(12, z).lineTo(12, HEIGHT + 2).lineTo(c, HEIGHT + 2).close().revolve(360, (0, 0), (0, 1)))
    end = end.intersect(cq.Workplane(origin=(0, 5 + BACK, 0)).box(14, 10, 60))
    s = block.union(ring).union(end).val()
    return s.Solids()[0] if len(s.Solids()) == 1 else s


def make_head(base=EDGE):
    """The dovetail on the topmost `base` mm of its round base."""
    s = cq.Workplane(origin=(0, 0, -base)).circle(BASE_R).extrude(base + HEIGHT).val().cut(make_cutter())
    if len(s.Solids()) != 1 or not s.isValid():
        raise RuntimeError('dovetail headpost: invalid solid')
    return s.Solids()[0]


if __name__ == '__main__':
    p = make_head(11); b = p.BoundingBox()
    print(f'volume {p.Volume():.1f} mm3, {len(p.Faces())} faces, {b.xlen:.2f} x {b.ylen:.2f} x {b.zlen:.2f} mm')
