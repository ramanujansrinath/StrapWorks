"""What goes with the dovetail headpost (backend/dovetail.py): the rod that holds it, the fork that locks it in, its cap, and the screws.
    python scripts/dovetail_kit.py             checks that they fit, then writes reference/dovetail/*.step and src/dovetail.json
In the app they are only for looks; the STEP files are for making them. mm, in the place they have on the post: z = 0 is its shoulder,
-Y its front. Sizes are from one photo, good to about 10 %, then made to fit each other. Threads are plain holes at the size to drill before tapping.

How it locks: the post slides into the open groove of the rod, which touches it on the two slanted sides only. The cross screw goes through
the rod into the post and pulls it in. The fork is screwed to the rod's flat and presses on the shoulders of the wedge, beside the rib."""
import itertools, json, math, os, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.join(root, 'backend'))
import cadquery as cq
from array_pedestal import mesh
from dovetail import ANGLE, BACK, BASE_R, CROSS_Z, FRONT, HEIGHT, RIB, TAP_10_24, TAP_6_32, half_width, make_head, rib, wedge
from machine_screws import thread

POST_BASE = 11.0                            # height of the round base of the sample post, as on the original
# the rod
ROD_R, ROD_LENGTH = 15.875 / 2, 152.4       # 5/8 inch bar, 6 inches long
PROUD = 0.15                                # the wide face of the post stands this far out of the flat, so that the fork presses on it and not on the rod
FLOOR_GAP = 0.2                             # between the narrow face and the bottom of the groove, so that only the slanted sides touch
TOP_GAP = 0.6                               # above the post
FLAT = BACK - PROUD                         # y of the flat
FORK_W, FORK_T = 11.0, 3.0
ROD_Y = FLAT - math.sqrt(ROD_R ** 2 - (FORK_W / 2 + 0.1) ** 2)       # so that the flat is just wider than the fork
FLAT_TO = 38.0                              # upper end of the flat
FORK_Z = 28.0                               # the hole for the fork's screw
FORK_TAP_DEEP = 10.0
CLEAR_10_24, HEAD_10_24, HEAD_DEEP = 5.1, 8.5, 1.5      # hole for the cross screw, and the seat of its head
# the fork
FORK_FROM, FORK_TO, SLOT_TO = 0.3, 36.0, 22.3
SLOT = RIB + 0.4
# the cap
CAP_R, CAP_PLAY, CAP_DOWN = 7.75, 0.2, 5.0   # how far it reaches down over the round base
LID = 4.0
FLANGE_R, FLANGE_T = 11.25, 1.0
CLEAR_6_32, HEAD_6_32, HEAD_6_32_DEEP = 3.8, 7.5, 2.2
X, Y, Z = (cq.Vector(*v) for v in ((1, 0, 0), (0, 1, 0), (0, 0, 1)))
cyl = lambda r, h, p, u: cq.Workplane(obj=cq.Solid.makeCylinder(r, h, cq.Vector(*p), u))        # noqa: E731


def one(s, what):
    s = s.val() if isinstance(s, cq.Workplane) else s
    if len(s.Solids()) != 1 or not s.isValid():
        raise RuntimeError(f'{what}: not one sound solid')
    return s.Solids()[0]


def rod():
    s = cq.Workplane(origin=(0, ROD_Y, 0)).circle(ROD_R).extrude(ROD_LENGTH).faces('<Z or >Z').edges().chamfer(0.5)
    s = s.cut(cq.Workplane('XZ', origin=(0, FLAT + 20, 0)).center(0, FLAT_TO / 2 - 10).rect(40, FLAT_TO + 20).extrude(20))
    lo, hi, end = FRONT - FLOOR_GAP, FLAT + 2, HEIGHT + TOP_GAP
    groove = cq.Workplane(origin=(0, 0, -5)).polyline([(-half_width(lo), lo), (half_width(lo), lo), (half_width(hi), hi), (-half_width(hi), hi)]).close().extrude(60)
    lean = (hi - lo) * math.tan(math.radians(ANGLE))         # its end leans as its sides do, so that one tapered cutter can make all of it
    groove = groove.intersect(cq.Workplane('YZ', origin=(-20, 0, 0)).polyline([(lo, -5), (hi, -5), (hi, end + lean), (lo, end)]).close().extrude(40)).edges('<Y and |Z').fillet(0.3)
    s = s.cut(groove)
    front = ROD_Y - ROD_R
    s = s.cut(cyl(CLEAR_10_24 / 2, 20, (0, front - 5, CROSS_Z), Y)).cut(cyl(HEAD_10_24 / 2, 5 + HEAD_DEEP, (0, front - 5, CROSS_Z), Y))
    return one(s.cut(cyl(TAP_10_24 / 2, FORK_TAP_DEEP + 1, (0, FLAT + 1, FORK_Z), Y * -1)), 'rod')


def fork():
    s = cq.Workplane('XZ', origin=(0, BACK + FORK_T, 0)).center(0, (FORK_FROM + FORK_TO) / 2).rect(FORK_W, FORK_TO - FORK_FROM).extrude(FORK_T).edges('|Y and >Z').fillet(2.5)
    slot = cq.Workplane('XZ', origin=(0, BACK + FORK_T + 1, 0)).center(0, SLOT_TO / 2 - 5).rect(SLOT, SLOT_TO + 10).extrude(FORK_T + 2).edges('|Y and >Z').fillet(1.0)
    return one(s.cut(slot).cut(cyl(CLEAR_10_24 / 2, 10, (0, BACK - 2, FORK_Z), Y)).edges('|Y and <Z').chamfer(0.3), 'fork')


def cap():
    bore, top = BASE_R + CAP_PLAY, HEIGHT + LID
    s = cq.Workplane(origin=(0, 0, -CAP_DOWN)).circle(CAP_R).extrude(top + CAP_DOWN).faces('>Z').edges().chamfer(0.4)
    s = s.union(cq.Workplane(origin=(0, 0, -CAP_DOWN)).circle(FLANGE_R).extrude(FLANGE_T).edges().chamfer(0.2))
    s = s.cut(cq.Workplane(origin=(0, 0, -CAP_DOWN - 1)).circle(bore).extrude(CAP_DOWN + 1.3))
    inside = wedge(-1, HEIGHT + 1, grow=0.25, corner=0.75).union(rib(-1, HEIGHT + 1, grow=0.25)).intersect(cq.Workplane(origin=(0, 0, -2)).circle(bore).extrude(40))
    s = s.cut(inside).cut(cyl(CLEAR_6_32 / 2, 20, (0, 0, HEIGHT - 2), Z)).cut(cyl(HEAD_6_32 / 2, 10, (0, 0, top - HEAD_6_32_DEEP), Z))
    return one(s, 'cap')


def screw(length, major, pitch, head_r, head, across, button=False):
    """Under its head z = 0, pointing down. Threads are rings."""
    crest, core = major / 2, major / 2 - 0.55 * pitch
    top = [(0, head), (head_r * 0.55, head), (head_r * 0.85, head * 0.6), (head_r, 0.25), (head_r, 0)] if button else [(0, head), (head_r - 0.3, head), (head_r, head - 0.3), (head_r, 0)]
    p = [*top, (crest, 0), (crest, -0.4), (core, -0.6), *thread(-0.62, -length + 0.3, crest, core, pitch), (core, -length + 0.25), (core - 0.25, -length), (0, -length)]
    s = cq.Workplane('XZ').polyline(p).close().revolve(360, (0, 0), (0, 1))
    deep = head * (0.6 if button else 0.55)
    return one(s.cut(cq.Workplane(origin=(0, 0, head - deep)).polygon(6, across / math.cos(math.pi / 6)).extrude(deep + 1)), 'screw')


def placed(s, p, out):
    """Puts a screw at p, its head towards `out`."""
    return s.moved(cq.Location(cq.Plane(cq.Vector(*p), X, cq.Vector(*out))))


SEAT = ROD_Y - ROD_R + HEAD_DEEP             # y on which the head of the cross screw rests
GAP = 0.02                                   # touching exactly, two surfaces flicker in the app
def screws():
    return {'cross': placed(screw(12.7, 4.826, 1.058, 3.96, 4.8, 3.97), (0, SEAT - GAP, CROSS_Z), (0, -1, 0)),           # 10-24 x 1/2 inch, socket head
            'lock': placed(screw(9.525, 4.826, 1.058, 4.58, 2.56, 3.18, True), (0, BACK + FORK_T + GAP, FORK_Z), (0, 1, 0)),     # 10-24 x 3/8, button head
            'top': screw(6.35, 3.505, 0.794, 3.33, 1.85, 1.98, True).translate(cq.Vector(0, 0, HEIGHT + LID - HEAD_6_32_DEEP + GAP))}       # 6-32 x 1/4, button head


def fits(parts):
    """Overlap and smallest distance of everything that meets. Returns the lines to print and whether all is well."""
    say, ok = [], True
    for a, b in itertools.combinations(parts, 2):
        if 'cap' in (a, b) and {'rod', 'fork'} & {a, b}:
            continue                                         # never on the post at the same time
        both, apart = parts[a].intersect(parts[b]).Volume(), parts[a].distance(parts[b]); ok &= both < 1e-3
        say.append(f'{a} and {b}: overlap {both:.4f} mm3, closest {apart:.3f} mm')
    return say, ok


if __name__ == '__main__':
    parts = {'post': one(make_head(POST_BASE), 'post'), 'rod': rod(), 'fork': fork(), 'cap': cap()}
    say, ok = fits(parts); print('\n'.join(say))
    # Ways off: with the fork undone the rod goes to the front and the fork to the back; with the cross screw out both go off upwards too; the cap goes upwards.
    for what, who, step in (('rod to the front', 'rod', (0, -0.4, 0)), ('fork to the back', 'fork', (0, 0.4, 0)), ('rod upwards', 'rod', (0, 0, 0.4)), ('fork upwards', 'fork', (0, 0, 0.4)), ('cap upwards', 'cap', (0, 0, 0.4))):
        hit = max(parts[who].translate(cq.Vector(*step) * k).intersect(parts['post']).Volume() for k in range(1, 40, 2)); ok &= hit < 1e-3
        print(f'{what}: {"free" if hit < 1e-3 else f"runs into the post, {hit:.3f} mm3"}')
    if not ok:
        sys.exit('they do not fit; nothing written')
    out = f'{root}/reference/dovetail'; os.makedirs(out, exist_ok=True)
    for k, s in parts.items():
        cq.exporters.export(cq.Workplane(obj=s), f'{out}/{k}.step'); b = s.BoundingBox()
        again = cq.importers.importStep(f'{out}/{k}.step').val()
        if not again.isValid() or abs(again.Volume() / s.Volume() - 1) > 1e-4:
            sys.exit(f'{k}.step does not read back as it was')
        print(f'{k}.step: {b.xlen:.2f} x {b.ylen:.2f} x {b.zlen:.2f} mm, {s.Volume():.0f} mm3')
    metal = screws(); shown = {'post': (make_head(), 0.01, 0.12), **{k: (parts[k], 0.03, 0.25) for k in ('rod', 'fork', 'cap')}, **{k: (s, 0.02, 0.4) for k, s in metal.items()}}
    made = {}
    for k, (s, fine, turn) in shown.items():
        if k == 'post':                                      # all faces at once: it also goes into STL files, where their edges have to match
            v, f = s.tessellate(fine, turn); v = [p.toTuple() for p in v]
        else:
            v, f = mesh(s, fine, turn)
        made[k] = {'positions': [round(x, 4 if k == 'post' else 3) for p in v for x in p], 'index': [i for t in f for i in t]}
    json.dump(made, open(f'{root}/src/dovetail.json', 'w'), separators=(',', ':'))
    print(os.path.getsize(f'{root}/src/dovetail.json') // 1024, 'kB in src/dovetail.json')
