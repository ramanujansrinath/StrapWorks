"""Design JSON (from src/conform.js) -> one solid -> STEP.

    python backend/export_step.py design.json out.step [--post fused|none] [--post-step post.step]

Plan: fit B-spline undersides/topsides to the shared grids and close them into an oversized slab.
Every post: a hub trimmed by the same underside surface, its feet (slab cut to their outlines), a
fillet, the post on top. Join those, then the feet of the other components and the free straps, and cut
the screw holes.
Then add chambers and pedestal bases (trimmed by the same underside), and cut the chamber openings
and angled screw holes through everything. Any number of each, also none.
"""
import argparse, math, sys, time
import numpy as np
import cadquery as cq
from scipy.interpolate import BSpline
from design import all_straps, feet_of, frame, halves, is_dovetail, near, others, outlines, posts, read, screws, start, sunk, tail
from dovetail import EDGE, HEIGHT as DOVETAIL_H, make_cutter, make_head
from post import BASE_H, BASE_R, make_post, make_shaft
from OCP.BRepBuilderAPI import (BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace,
                                BRepBuilderAPI_MakeSolid, BRepBuilderAPI_Sewing)
from OCP.BRepPrimAPI import BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakePrism
from OCP.BRepFill import BRepFill
from OCP.BRepLib import BRepLib
from OCP.Geom import Geom_BSplineSurface
from OCP.TColgp import TColgp_Array2OfPnt
from OCP.TColStd import TColStd_Array1OfReal, TColStd_Array1OfInteger
from OCP.TopoDS import TopoDS
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.gp import gp_Ax2, gp_Dir, gp_Lin, gp_Pnt

VERBOSE = '-v' in sys.argv
KNOT_SPACING = 1.0  # mm; keeps the fit within a few microns under the feet


def fit_surface(grid, spacing):
    """Least-squares bicubic B-spline (C2) through an (nu, nv, 3) grid. Returns surface, max error."""
    def basis(n):
        x = np.linspace(0, (n - 1) * spacing, n)
        k = max(1, int(round(x[-1] / KNOT_SPACING)))
        breaks = np.linspace(0, x[-1], k + 1)
        t = np.r_[[breaks[0]] * 3, breaks, [breaks[-1]] * 3]
        return breaks, BSpline.design_matrix(x, t, 3).toarray()
    (bu, Bu), (bv, Bv) = basis(grid.shape[0]), basis(grid.shape[1])
    both = lambda L, G, R: np.moveaxis(L @ np.moveaxis(G, 2, 0) @ R.T, 0, 2)  # noqa: E731
    c = both(np.linalg.pinv(Bu), grid, np.linalg.pinv(Bv))
    err = np.linalg.norm(both(Bu, c, Bv) - grid, axis=2).max()
    poles = TColgp_Array2OfPnt(1, c.shape[0], 1, c.shape[1])
    for i in range(c.shape[0]):
        for j in range(c.shape[1]):
            poles.SetValue(i + 1, j + 1, gp_Pnt(*map(float, c[i, j])))

    def knots(b):
        k, m = TColStd_Array1OfReal(1, len(b)), TColStd_Array1OfInteger(1, len(b))
        for i, x in enumerate(b):
            k.SetValue(i + 1, float(x))
            m.SetValue(i + 1, 4 if i in (0, len(b) - 1) else 1)
        return k, m
    (ku, mu), (kv, mv) = knots(bu), knots(bv)
    return Geom_BSplineSurface(poles, ku, kv, mu, mv, 3, 3), float(err)


def slab(bottom, top, part=None):
    """Closed solid between two B-spline surfaces with ruled sides. part: only this (u0, u1, v0, v1) of them."""
    part = part or bottom.Bounds()
    faces = [BRepBuilderAPI_MakeFace(s, *part, 1e-6).Face() for s in (bottom, top)]
    sew = BRepBuilderAPI_Sewing(1e-4)
    for f in faces:
        sew.Add(f)
    for iso in ('UIso', 'VIso'):
        ends, along = (part[:2], part[2:]) if iso == 'UIso' else (part[2:], part[:2])
        for t in ends:
            a, b = (BRepBuilderAPI_MakeEdge(getattr(s, iso)(t), *along).Edge() for s in (bottom, top))
            sew.Add(BRepFill.Face_s(a, b))
    sew.Perform()
    shell = TopoDS.Shell_s(sew.SewedShape())
    solid = BRepBuilderAPI_MakeSolid(shell).Solid()
    BRepLib.OrientClosedSolid_s(solid)
    return cq.Solid(solid)


V = lambda p: cq.Vector(*map(float, p))  # noqa: E731


def cylinder(p, axis, r, h, seam=None):
    if seam is None:
        return cq.Solid.makeCylinder(r, h, V(p), V(axis))
    ax = gp_Ax2(gp_Pnt(*map(float, p)), gp_Dir(*map(float, axis)), gp_Dir(*map(float, seam)))
    return cq.Solid(TopoDS.Solid_s(BRepPrimAPI_MakeCylinder(ax, r, h).Shape()))


def height_range(foot, centre):
    """Extent of a foot along its end normal, with room to spare but not reaching round the head."""
    z = float((np.array(centre) - np.array(foot['endCentre'])) @ np.array(foot['endAxis']))
    return min(0.0, z) - 15, max(0.0, z) + 15


def stadium(foot, centre, half_width, back):
    """Foot planform extruded along the last hole's normal; round end centred on that hole.
    The inner end is cut parallel to the post, `back` past its axis, so it stays inside the hub."""
    n, s, e = (np.array(foot[k], float) for k in ('endAxis', 'side', 'endCentre'))
    x = np.cross(s, n)
    x *= np.sign(x @ np.array(foot['dir']))
    lo, hi = height_range(foot, centre)
    H = hi - lo
    L = float((e - centre) @ x) + back + H
    P = lambda a, b: V(e + a * x + b * s + lo * n)  # noqa: E731
    w = half_width
    wire = cq.Wire.assembleEdges([
        cq.Edge.makeLine(P(-L, -w), P(0, -w)),
        cq.Edge.makeThreePointArc(P(0, -w), P(w, 0), P(0, w)),
        cq.Edge.makeLine(P(0, w), P(-L, w)),
        cq.Edge.makeLine(P(-L, w), P(-L, -w))])
    prism = cq.Solid.extrudeLinear(wire, [], V(H * n))
    D = np.array(foot['dir'], float)
    keep = cq.Workplane(cq.Plane(V(centre - back * D), V(s), V(D))).rect(4 * H, 8 * H).extrude(8 * H).val()
    return one_solid(prism.intersect(keep), 'strap outline')


def hole_tool(h, P, turn=0.0):
    """Drill and countersink as one revolved solid, so the boolean sees no internal seams.
    The cone continues above the face so nothing is left over on a curved top."""
    p, n = np.array(h['point'], float), np.array(h['normal'], float)
    r, R, T = P['holeDiameter'] / 2, P['csinkDiameter'] / 2, P['footThickness']
    k, up = math.tan(math.radians(P['csinkAngle'] / 2)), 0.8
    z0 = T - (R - r) / k
    prof = [(0, -3), (r, -3), (r, z0), (R + up * k, T + up), (0, T + up)]
    return (cq.Workplane(cq.Plane(V(p), normal=V(n)).rotated((0, 0, turn))).transformed(rotate=(90, 0, 0))
            .polyline(prof).close().revolve(360, (0, 0), (0, 1)).val())


def hole_is_open(body, h, P):
    """Nothing left inside the drill, and the countersink at its depth. Measured with lines, as the
    kernel's volumes can be off by half a hole."""
    p, n = np.array(h['point'], float), np.array(h['normal'], float)
    r, R = P['holeDiameter'] / 2, P['csinkDiameter'] / 2
    u = np.cross(n, [1, 0, 0] if abs(n[0]) < 0.9 else [0, 1, 0]); u /= np.linalg.norm(u)
    ring = lambda q: [(p + q * (math.cos(t) * u + math.sin(t) * np.cross(n, u)), n) for t in np.arange(8) * math.pi / 4 + 0.2]  # noqa: E731
    mid = (r + R) / 2
    top = P['footThickness'] - (R - mid) / math.tan(math.radians(P['csinkAngle'] / 2))
    return (not any(crossings(body, ring(0) + ring(0.93 * r), -2, P['footThickness'] + 0.5))
            and all(x and x[-1] < top + 0.02 for x in crossings(body, ring(mid), -2, P['footThickness'] + 0.5)))


def cut_hole(body, h, P, name):
    """Cut one screw hole; check the result and turn the tool's seam if the boolean went wrong."""
    r, R, T = P['holeDiameter'] / 2, P['csinkDiameter'] / 2, P['footThickness']
    depth = (R - r) / math.tan(math.radians(P['csinkAngle'] / 2))
    flat = math.pi * (r * r * (T - depth) + depth * (R * R + R * r + r * r) / 3)
    v0, n0, seen = body.Volume(), len(body.Solids()), []       # parts with their own feet can be separate solids
    for turn in (0, 50, 115, 200, 290):
        out = body.cut(hole_tool(h, P, turn))
        s = sorted(out.Solids(), key=lambda q: -q.Volume())
        gone = v0 - sum(q.Volume() for q in s)
        seen.append(f'{len(s)} solids {[round(q.Volume(), 2) for q in s[n0:]]}, {gone:.1f} mm3 removed')
        crumbs = sum(q.Volume() for q in s[n0:])   # the cone can cut a corner off a foot's tip
        if len(s) >= n0 and crumbs < 1.0 and all(q.isValid() for q in s[:n0]) and abs(gone - flat) < flat + 15 and hole_is_open(out, h, P):
            return s[0] if n0 == 1 else cq.Compound.makeCompound(s[:n0])
    raise RuntimeError(f'{name}: could not cut a clean hole ({flat:.1f} mm3 expected; {"; ".join(sorted(set(seen)))})')


def cut_holes(body, d):
    """All screw holes in one go, which is many times faster, each of them measured; if any is wrong, one by one."""
    P, todo = d['params'], [(h, f"{f['label']} hole {j + 1}") for f in all_straps(d) for j, h in enumerate(f['holes'])]
    if len(todo) > 1:
        r, R, T = P['holeDiameter'] / 2, P['csinkDiameter'] / 2, P['footThickness']
        depth = (R - r) / math.tan(math.radians(P['csinkAngle'] / 2))
        flat = math.pi * (r * r * (T - depth) + depth * (R * R + R * r + r * r) / 3)
        n0, v0 = len(body.Solids()), body.Volume()
        try:
            out = body.cut(*[hole_tool(h, P) for h, _ in todo])
            s = sorted(out.Solids(), key=lambda q: -q.Volume())
            gone = v0 - sum(q.Volume() for q in s)
            if (len(s) >= n0 and sum(q.Volume() for q in s[n0:]) < 1.0 and all(q.isValid() for q in s[:n0])
                    and abs(gone - flat * len(todo)) < (flat + 15) * len(todo) and all(hole_is_open(out, h, P) for h, _ in todo)):
                return s[0] if n0 == 1 else cq.Compound.makeCompound(s[:n0])
            why = f'{len(s)} solids, {gone:.1f} mm3 removed'
        except Exception as e:
            why = str(e)
        if VERBOSE:
            print(f'  holes all at once: {why}', flush=True)
    for h, name in todo:
        body = cut_hole(body, h, P, name)
    return body


def tidy(shape):
    """Merge faces that lie on one surface. Cosmetic, and occasionally breaks a good solid."""
    out = shape.clean()
    return out if out.isValid() and len(out.Solids()) == len(shape.Solids()) else shape


def one_solid(shape, what):
    s = shape.Solids()
    if len(s) != 1:
        raise RuntimeError(f'{what}: expected 1 solid, got {len(s)}')
    if not s[0].isValid():
        raise RuntimeError(f'{what}: invalid solid')
    return s[0]


def placed_post(c, solid=None):
    """The headpost on top of the hub. Turn 0: its flat front faces away from the 90 degree direction."""
    b, a, x, _ = frame(c)
    return (solid or (make_head() if is_dovetail(c) else make_post())).moved(cq.Location(cq.Plane(V(b + c['height'] * a), V(x), V(a))))


def build(d, post='fused', post_step=None):
    # Merging faces can leave a solid that looks valid but that nothing can be cut from; then do without.
    # If the straps cannot be made as one net, build them one at a time, which can take minutes.
    failed, together = None, True
    for merge in (tidy, lambda shape: shape):
        for net in ((True, False) if together else (False,)):
            try:
                return build_once(d, post, post_step, merge, net)
            except NoNet as e:
                failed, together = failed or e, False
            except RuntimeError as e:
                failed = failed or e
            if VERBOSE:
                print(f"  {'with' if merge is tidy else 'without'} merged faces, straps {'as a net' if net else 'one by one'}: {failed}", flush=True)
            if together:
                break
    raise failed


class NoNet(RuntimeError):
    pass


def strap_net(d, bottom, top):
    """All straps as one body. Each is cut from its own stretch of the surfaces, without what earlier ones cover, so that
    they touch but never overlap: comparing two copies of one curved surface is what takes the kernel minutes."""
    P, g, done, pieces = d['params'], d['patch'], [], []
    B, w = np.array(g['bottom'], float).reshape(g['nu'], g['nv'], 3), P['footWidth'] / 2
    for f in outlines(d):
        o = start(f, d)
        whole = plan = stadium(f, o, w, tail(f, d))
        D, s, e, ax = (np.array(f[k], float) for k in ('dir', 'side', 'endCentre', 'endAxis'))
        x = np.cross(s, ax); x *= np.sign(x @ D)
        z, (lo, hi) = (B - e) @ ax, height_range(f, o)
        i, j = np.where((np.abs((B - o) @ s) < w + 1) & ((B - o) @ D > -tail(f, d) - 1) & ((B - e) @ x < w + 1) & (z > lo) & (z < hi))
        h = g['spacing']
        part = max(i.min() - 1, 0) * h, min(i.max() + 1, g['nu'] - 1) * h, max(j.min() - 1, 0) * h, min(j.max() + 1, g['nv'] - 1) * h
        if done:
            plan = plan.cut(*done)
        done.append(whole)
        if plan.Solids():
            pieces += slab(bottom, top, part).intersect(plan).Solids()
    for glue in (True, False):
        try:
            net = pieces[0].fuse(*pieces[1:], glue=glue) if len(pieces) > 1 else pieces[0]
            bad = [] if all(q.isValid() for q in net.Solids()) else ['invalid']
            bad += [f'{n} material test lines wrong' for n in [misplaced_material(net, d, hubs=False)] if n]
        except Exception as e:
            bad = [str(e)]
        if not bad:
            return net
        if VERBOSE:
            print(f"  straps as a net{', glued' if glue else ''}: {bad[0]}", flush=True)
    raise NoNet(f'the straps could not be joined ({bad[0]})')


def build_once(d, post, post_step, merge, net):
    P, info = d['params'], {'fillet': d['params']['filletRadius'], 'attempts': 0}
    for c in d['components']:
        if c.get('overhang'):
            raise RuntimeError(f"{c['label']} cannot be built here: its wall runs past the edge of the skull; move or tilt it")
    g = d['patch']
    grid = lambda k: np.array(g[k], float).reshape(g['nu'], g['nv'], 3)  # noqa: E731
    bottom, e1 = fit_surface(grid('bottom'), g['spacing'])
    top, e2 = fit_surface(grid('top'), g['spacing'])
    info['fit_error'] = max(e1, e2)   # over the whole patch; smaller under the feet
    net = net and len(outlines(d)) > 0
    sheet, body = None if net else slab(bottom, top), strap_net(d, bottom, top) if net else None

    def join(piece, what):
        if body is None:
            return piece
        out = merge(body.fuse(piece))
        if not all(s.isValid() for s in out.Solids()):
            raise RuntimeError(f'{what}: could not join it to what it crosses; turn it a little')
        return out

    for c in posts(d):
        piece, r, tries = post_piece({**d, 'feet': []} if net else d, c, sheet, bottom, post, post_step, merge)
        body = join(piece, c['label'])
        info['fillet'], info['attempts'] = min(info['fillet'], r), info['attempts'] + tries
    if net:
        body = merge(body)
    for f in [] if net else d['feet']:
        c = d['components'][f['part']]
        if c['type'] == 'post':
            continue
        shape = sheet.intersect(stadium(f, start(f, d), P['footWidth'] / 2, tail(f, d)))
        body = join(one_solid(shape, f['label']), f['label'])
    for f in [] if net else d.get('straps', []):
        a, b = (stadium(h, start(h, d), P['footWidth'] / 2, tail(h, d)) for h in halves(f))
        shape = sheet.intersect(one_solid(tidy(a.fuse(b)), f"{f['label']} outline"))       # one outline, so no seam across the strap
        body = join(one_solid(shape, f['label']), f['label'])
    todo = [c for c in d['components'] if P['filletRadius'] > 0 and straps_at(d, c, net)]
    if net:
        body, todo = collars_together(body, d, todo, bottom, top, merge, post == 'fused' and not post_step)
    for c in todo:
        body, r = collars(body, d, c, bottom, top, merge, post == 'fused' and not post_step, straps_at(d, c, net))
        info['fillet'] = min(info['fillet'], r)
        if r < P['filletRadius']:
            info.setdefault('notes', []).append(f"{c['label']}: fillet of {r:.2f} mm instead of {P['filletRadius']:g} mm on some of its straps")
    # After all straps are joined, so that a crossing foot cannot fill a hole in again
    body = cut_holes(body, d)
    if others(d):
        body = add_parts(body, d, bottom, g, merge)
    if body is None:
        raise RuntimeError('there is nothing to build')
    n = len(body.Solids())
    if n > d['pieces']:
        raise RuntimeError(f"came out as {n} separate pieces, {d['pieces']} expected")
    return body, info


def post_piece(d, c, sheet, bottom, post, post_step, merge):
    """One post with its hub and feet: the solid, its fillet radius, and how many tries it took."""
    P, own, (b, A, X, _) = d['params'], feet_of(d, c), frame(c)
    hubR, low = c['radius'], sunk(d, c)
    alone = {**d, 'feet': own, 'straps': []}
    above = above_near(bottom, d['patch'], b, A, hubR, 30 + c['height'])
    outlines = [stadium(f, b, P['footWidth'] / 2, tail(f, d)) for f in own]
    plan = outlines[0] if own else None
    for o in outlines[1:]:
        plan = plan.fuse(o)

    # The post's disc is as wide as the hub: make the two in one, as fusing equal cylinders is unreliable.
    merged = post == 'fused' and not post_step and not is_dovetail(c) and abs(hubR - BASE_R) < 1e-6
    # A dovetail is cut out of the base instead, made that much taller, see make_cutter.
    carved = is_dovetail(c) and post == 'fused'
    hub_top = c['height'] + (DOVETAIL_H if carved else BASE_H if merged else 0)

    def attempt(seam, radius, together):
        # Hub: starts below the skull-side surface and is trimmed by that same surface, so the
        # undersides of hub and feet are one surface.
        core = cylinder(b - low * A, A, hubR, hub_top + low, seam)
        core = one_solid(core.intersect(above), 'hub')
        if not own:
            return core, radius
        # Fillet the hub against the untrimmed slab, where the junction is one closed loop, and
        # only then trim to the foot outlines. Filleting the trimmed feet is unreliable.
        whole = one_solid(merge(core.fuse(sheet)), 'hub + slab')
        whole, r = fillet(whole, radius, junction_edges(whole, b, A, hubR, hub_top), b, A, hubR)
        body = core
        for o in [plan] if together else outlines:
            body = body.fuse(whole.intersect(o))
        body = merge(one_solid(body, 'hub + feet'))
        wrong = misplaced_material(body, alone)
        if wrong:
            raise RuntimeError(f'hub + straps: {wrong} material test lines are wrong')
        return body, r

    # Booleans can fail, or silently drop a foot, when edges line up badly. Moving the hub's
    # seam changes that; every result is tested, never trusted.
    best, why = None, []
    for seam, together in ((s, t) for t in (True, False) for s in seam_directions(own, c)):
        t0 = time.time()
        try:
            body, r = attempt(seam, P['filletRadius'], together)
        except Exception as e:
            why.append(str(e))
            if VERBOSE:
                print(f"  {c['label']}, attempt {len(why)} ({time.time() - t0:.1f} s): {e}", flush=True)
            continue
        if best is None or r > best[1]:
            best = body, r
        if r == P['filletRadius']:
            break
    if best is None:
        hints = [w for w in d.get('warnings', []) if 'sharp' in w or 'rises' in w]
        raise RuntimeError(f"Could not build {c['label']} as a sound solid (" + '; '.join(sorted(set(why))) + ').'
                           + (' Likely cause: ' + '; '.join(hints) if hints else ''))
    body, r = best
    if carved:
        body = merge(body.cut(placed_post(c, make_cutter())))
    elif post_step:
        part = cq.importers.importStep(post_step).val()
        body = merge(body.fuse(part.moved(cq.Location(cq.Plane(V(b + c['height'] * A), V(X), V(A))))))
    elif post == 'fused':
        body = merge(body.fuse(placed_post(c, make_shaft().val() if merged else None)))
    return one_solid(body, c['label']), r, len(why) + 1


def straps_at(d, c, net):
    """Outlines of the straps that run into a component and have no fillet there yet: unless made as a net, a post's own have."""
    b, a, _, _ = frame(c)

    def meets(f):
        q = np.array(f['profile'], float) - b
        z = q @ a
        return bool(((np.linalg.norm(q - np.outer(z, a), axis=1) < c['radius'] + d['params']['footWidth'] / 2) & (np.abs(z) < c['radius'] + 8)).any())
    own = feet_of(d, c) if c['type'] == 'post' and not net else []
    return [o for f in all_straps(d) if not any(f is q for q in own) and meets(f) for o in (halves(f) if 'startCentre' in f else [f])]


def joint(d, c, bottom, top, merge, disc):
    """For the fillets of one component: a function (seam, straps) -> ring cut from the filleted joint of its outer
    cylinder and the slab, the empty space it fills, the outlines of the straps, and the radius. Also the most it can add."""
    P, (b, A, _, _) = d['params'], frame(c)
    R, is_post = c['radius'], c['type'] == 'post'
    low = sunk(d, c) if is_post else c['drop'] + 1.5
    high = c['height'] + (-EDGE - 0.1 if is_dovetail(c) else BASE_H if is_post and disc and abs(R - BASE_R) < 1e-6 else 0)        # of a dovetail: under its chamfer
    reach = R + 3 * P['filletRadius']
    q = np.array(d['patch']['top'], float) - b
    z = q @ A
    ring = np.abs(np.linalg.norm(q - np.outer(z, A), axis=1) - R) < 1
    tip = min(high, float(z[ring & (z > -R - 8)].max()) + 1.5 * P['filletRadius'] + 0.3)       # as high as the fillet needs
    if not is_post:                              # its wall is added later
        high = tip
    above, plate = above_near(bottom, d['patch'], b, A, R, high + low + 25), slab(bottom, top, patch_near(d['patch'], b, A, reach + 3))

    def make(seam, straps):
        core = one_solid(cylinder(b - low * A, A, R, high + low, seam).intersect(above), 'hub')
        whole = one_solid(merge(core.fuse(plate)), 'hub + slab')
        whole, r = fillet(whole, P['filletRadius'], junction_edges(whole, b, A, R, high), b, A, R)
        if not r:
            raise RuntimeError('no fillet')
        space = cylinder(b - (low + 3) * A, A, R + 3 * r, (high if is_post else tip) + low + 3, seam)
        if not is_post:
            space = space.cut(cylinder(b - (low + 3) * A, A, R - 0.7, high + low + 4, seam))
        return whole.intersect(space), space, [stadium(f, start(f, d), P['footWidth'] / 2, tail(f, d)) for f in straps], r

    def replace(seam, straps):
        """The ring under all straps at once, and what to cut away so that it touches the rest without overlapping it."""
        ring, _, plans, r = make(seam, straps)
        plan = plans[0].fuse(*plans[1:]) if len(plans) > 1 else plans[0]
        band = cylinder(b - (low + 3) * A, A, R + 3 * r, tip + low + 3, seam).cut(cylinder(b - (low + 4) * A, A, R - 0.7, tip + low + 6, seam))
        room = band.intersect(plan)
        whole = ring.intersect(room)
        for o in d['components']:                 # what is there of others stays: there, and only there, the two overlap
            gap, far = np.linalg.norm(np.subtract(c['base'], o['base'])), o['radius'] + 3 * P['filletRadius'] + 0.2
            if o is not c and gap <= R + o['radius'] + 6 * P['filletRadius'] + 3:
                q, u, _, _ = frame(o)
                room = room.cut(cylinder(q - (o['radius'] + 12) * u, u, far, o['radius'] + 12 + o['height'] + BASE_H + 25))
        return whole, room, r
    # Several times what a full ring takes, and for a chamber the strip of wall that comes with it; more is a failed boolean.
    most = 3 * math.pi * P['filletRadius'] ** 2 * (R + P['filletRadius']) + (0 if is_post else 2 * math.pi * R * (high + low))
    return make, replace, most, (b, reach + 6)


def collars_together(body, d, todo, bottom, top, merge, disc):
    """The fillets of all components that stand clear of each other, in one go. With others it fails, or takes longer than
    one by one. Returns the body and the components still to do."""
    fr, got, left = d['params']['filletRadius'], [], []
    for c in todo:
        clear = all(np.linalg.norm(np.subtract(c['base'], o['base'])) > c['radius'] + o['radius'] + 6 * fr + 3 for o in d['components'] if o is not c)
        if not clear:
            left.append(c)
            continue
        met, (_, replace, most, _), found = straps_at(d, c, True), joint(d, c, bottom, top, merge, disc), None
        for seam in seam_directions(met, c):
            try:
                ring, room, r = replace(seam, met)
                if r == fr and ring.Solids() and all(k.isValid() for k in ring.Solids()):
                    found = ring.Solids(), room.Solids(), most
                    break
            except Exception as e:
                if VERBOSE:
                    print(f"  {c['label']}, fillet: {e}", flush=True)
        got, left = got + ([found] if found else []), left + ([] if found else [c])
    if not got:
        return body, todo
    try:
        rings, rooms = ([q for g in got for q in g[k]] for k in (0, 1))
        out = merge(body.cut(*rooms).fuse(*rings, glue=True))
        gain, wrong = out.Volume() - body.Volume(), None
        if len(out.Solids()) > len(body.Solids()) or not all(q.isValid() for q in out.Solids()) or not -0.01 * len(got) < gain < sum(g[2] for g in got):
            wrong = f'{len(out.Solids())} solids, {gain:.2f} mm3 added'
        elif misplaced_material(out, d) > misplaced_material(body, d):
            wrong = 'material test lines wrong'
    except Exception as e:
        wrong = str(e)
    if not wrong:
        return out, left
    if VERBOSE:
        print(f'  fillets of {len(got)} at once: {wrong}', flush=True)
    return body, todo


def collars(body, d, c, bottom, top, merge, disc, met):
    """The fillets between a component and the straps that run into it: a ring cut from the filleted joint of its
    outer cylinder and the slab. disc: do posts carry their own disc on the hub?
    met: the straps. Returns the body and the smallest radius."""
    P, (make, replace, most, close) = d['params'], joint(d, c, bottom, top, merge, disc)
    n, before = len(body.Solids()), misplaced_material(body, d, close=close)

    def add(to, pieces, room=None):
        out = merge((to.cut(*room.Solids()) if room and room.Solids() else to).fuse(*pieces))
        gain, wrong = out.Volume() - to.Volume(), None
        if len(out.Solids()) > n or not all(q.isValid() for q in out.Solids()) or not -0.01 < gain < most:
            wrong = f'{len(out.Solids())} solids, {gain:.2f} mm3 added'
        elif misplaced_material(out, d, close=close) > before:
            wrong = 'material test lines wrong'
        if wrong:
            raise RuntimeError(wrong)
        return out

    left, least = list(met), P['filletRadius']
    for seam in seam_directions(met, c):
        try:
            whole, room, r = replace(seam, left)
            if r == P['filletRadius']:
                return add(body, whole.Solids(), room), r
        except Exception as e:
            if VERBOSE:
                print(f"  {c['label']}, fillet in place of what is there: {e}", flush=True)
    for seam in seam_directions(met, c):
        try:
            ring, _, plans, r = make(seam, left)
            pieces = [(f, ring.intersect(q)) for f, q in zip(left, plans)]
            whole = ring.intersect(plans[0].fuse(*plans[1:]) if len(plans) > 1 else plans[0])       # no piece may cover another
        except Exception as e:
            if VERBOSE:
                print(f"  {c['label']}, fillet: {e}", flush=True)
            continue
        pieces = [(f, q) for f, q in pieces if q.Solids()]
        left = [f for f, _ in pieces]
        # All at once; if that fails, one by one, so that one difficult strap does not cost the others theirs.
        for some in ([pieces] if pieces else []) + ([[q] for q in pieces] if len(pieces) > 1 else []):
            if not all(any(f is k for k in left) for f, _ in some):
                continue
            try:
                body = add(body, [whole] if some is pieces else [q for _, q in some])
                left, least = [k for k in left if not any(k is f for f, _ in some)], min(least, r)
            except Exception as e:
                if VERBOSE:
                    print(f"  {c['label']}, fillet on {', '.join(f['label'] for f, _ in some)}: {e}", flush=True)
        if not left:
            return body, least
    return body, 0.0


def patch_near(g, b, a, radius):
    """The (u0, u1, v0, v1) of the shared surfaces close to an axis."""
    B = np.array(g['bottom'], float).reshape(g['nu'], g['nv'], 3) - b
    z = B @ a
    i, j = np.where((np.linalg.norm(B - z[..., None] * a, axis=2) < radius + 2) & (z > -radius - 8))
    h = g['spacing']
    return max(i.min() - 1, 0) * h, min(i.max() + 1, g['nu'] - 1) * h, max(j.min() - 1, 0) * h, min(j.max() + 1, g['nv'] - 1) * h


def above_near(bottom, g, b, a, radius, height):
    """Everything above the underside close to an axis. Only that piece of the surface is used: seen
    along the axis, the whole sheet can fold over where the head curves away."""
    face = BRepBuilderAPI_MakeFace(bottom, *patch_near(g, b, a, radius), 1e-6).Face()
    return cq.Solid(TopoDS.Solid_s(BRepPrimAPI_MakePrism(face, V(a * height).wrapped).Shape()))


def outer_solid(c, bottom, g, seam):
    """Outside shape of a chamber or pedestal base, reaching down to the shared underside."""
    b, a, x, y = frame(c)
    low = c['drop'] + 1.5
    prof = [(0, -low), (c['radius'], -low)] + [tuple(p) for p in c['wall']] + [(0, c['height'])]
    body = (cq.Workplane(cq.Plane(V(b), V(math.cos(seam) * x + math.sin(seam) * y), V(a))).transformed(rotate=(90, 0, 0))
            .polyline(prof).close().revolve(360, (0, 0), (0, 1)).val())
    above = above_near(bottom, g, b, a, c['radius'], c['height'] + low + 25)
    return one_solid(body.intersect(above), c['label'])


def add_parts(body, d, bottom, g, merge):
    """Fuse the parts on, then cut openings and angled holes. Every try is measured."""
    parts, why = others(d), []
    face = cq.Face(BRepBuilderAPI_MakeFace(bottom, 1e-6).Face())
    for seam in (0.13, 0.9, 1.7, 2.6, 3.9, 5.2):
        t0 = time.time()
        try:
            out, todo = body, [(c, outer_solid(c, bottom, g, seam + 0.37 * k)) for k, c in enumerate(parts)]
            for c, s in todo:                                 # parts that touch nothing stay separate solids
                out = out.fuse(s) if out is not None else s
                if not all(q.isValid() for q in out.Solids()):
                    raise RuntimeError(f"could not join {c['label']}")
            for k, c in enumerate(parts):
                b, a, _, _ = frame(c)
                low = c['drop'] + 6
                if c['bore']:
                    t = seam + 0.37 * k + 1.1
                    _, _, x, y = frame(c)
                    out = out.cut(cylinder(b - low * a, a, c['bore'], c['height'] + low + 1, math.cos(t) * x + math.sin(t) * y))
                for q in c['screwAxes']:
                    p, u = np.array(q['point'], float), np.array(q['dir'], float)
                    out = out.cut(cylinder(p - low * u, u, c['screws']['diameter'] / 2, low + c['height'] / float(u @ a) + 0.6))
            out = merge(out)
            # Openings that cut into another part can leave a sliver of wall attached to nothing.
            crossed = any("opening cuts into it" in w for w in d.get('warnings', []))
            solids = [s for s in out.Solids() if s.Volume() > (30 if crossed else 1)]
            scraps = [s.Volume() for s in out.Solids() if 1 < s.Volume() <= 30] if crossed else []
            if not 1 <= len(solids) <= d['pieces'] or not all(s.isValid() for s in solids):
                raise RuntimeError(f'{len(solids)} solids, valid {[s.isValid() for s in solids]}')
            out = solids[0] if len(solids) == 1 else cq.Compound.makeCompound(solids)
            wrong = misplaced_material(out, d, skip_holes=True) , misplaced_parts(out, d, face)
            if any(wrong):
                raise RuntimeError(f'material test lines wrong: {wrong[0]} in the straps, {wrong[1]} in the chambers and pedestal bases')
            if scraps:
                print(f'WARNING dropped {len(scraps)} loose sliver(s) of wall, {sum(scraps):.1f} mm3, left where chambers overlap')
            return out
        except Exception as e:
            why.append(str(e))
            if VERBOSE:
                print(f'  parts attempt {len(why)} ({time.time() - t0:.1f} s): {e}', flush=True)
    hints = [w for w in d.get('warnings', []) if any(w.startswith(c['label'] + ':') for c in parts) and ('in the way' in w or 'cuts into it' in w)]
    raise RuntimeError('Could not build the chamber or pedestal base in (' + '; '.join(sorted(set(why))) + ').'
                       + (' Likely cause: ' + '; '.join(hints) if hints else ''))


def misplaced_parts(body, d, underside):
    """Test lines along each part's axis: solid wall from the skull to its top, and nothing at all
    in openings and angled holes. `underside` is the fitted face the walls must end on."""
    parts, P, bad = others(d), d['params'], 0
    wide = max(0.0, (P['postDiameter'] - P['hubDiameter']) / 2)        # the post's disc can be wider than its hub
    for k, c in enumerate(parts):
        b, a, x, y = frame(c)
        low = c['drop'] + 1.0
        ring = lambda r, n: [b + r * (math.cos(t) * x + math.sin(t) * y) for t in np.arange(n) * 2 * np.pi / n]  # noqa: E731
        rest = parts[:k] + parts[k + 1:]
        wall = [p for r in ([10.7] if c['bore'] else [0.5, 3.0, 9.2]) for p in ring(r, 16)
                if not near(posts(d), np.array([p, p + c['height'] * a]), wide + 1.5).any() and not near(rest, np.array([p, p + c['height'] * a]), 1).any()]
        def drilled(p):                                       # does the line run into a leaning screw hole? The taller the part, the closer they get to its axis
            z = np.linspace(-low, c['height'], 40)[:, None]
            return any((np.linalg.norm(p + z * a - np.array(q['point'], float) - z / float(np.array(q['dir']) @ a) * np.array(q['dir'], float), axis=1)
                        < c['screws']['diameter'] / 2 / float(np.array(q['dir']) @ a) + 0.2).any() for q in c['screwAxes'])
        lines = [(p, a) for p in wall if not drilled(p)]
        for got, foot in zip(crossings(body, lines, -low - 3, c['height'] + 2), crossings(underside, lines, -low - 3, 1)):
            bad += len(got) != 2 or not foot or abs(got[0] - foot[-1]) > 0.03 or abs(got[1] - c['height']) > 0.01
        if c['bore']:
            empty = [(p, a) for r in (0, 5, c['bore'] - 0.2) for p in ring(r, 16)]
            bad += sum(bool(q) for q in crossings(body, empty, -low - 3, c['height'] + 0.5))
        for q in c['screwAxes']:
            p, u = np.array(q['point'], float), np.array(q['dir'], float)
            bad += bool(crossings(body, [(p, u)], -low - 3, c['height'] / float(u @ a) + 0.3)[0])
    return int(bad)


def seam_directions(feet, c):
    """Candidate hub seams, starting in the middle of the widest gap between feet."""
    _, _, X, Y = frame(c)
    a = sorted(math.degrees(math.atan2(np.dot(f['dir'], Y), np.dot(f['dir'], X))) % 360 for f in feet) or [0.0]
    g, x = max(((a[(i + 1) % len(a)] - v) % 360 or 360, v) for i, v in enumerate(a))
    for t in (x + g / 2, x + g * 0.3, x + 3.7):
        t = math.radians(t)
        yield math.cos(t) * X + math.sin(t) * Y


def test_nodes(d):
    """Grid nodes well inside a foot outline, and nodes just outside every foot."""
    P = d['params']
    B, U = (np.array(d['patch'][k], float) for k in ('bottom', 'top'))
    w = P['footWidth'] / 2
    hidden = near(others(d), U, 0.5) | near(d['components'], B, 1.7 * P['filletRadius'] + 0.3)       # a fillet reaches further where a wall leans
    rng, inside, best = np.random.default_rng(0), [], np.full(len(B), -np.inf)
    for f in outlines(d):
        D, s, e, ax = (np.array(f[k], float) for k in ('dir', 'side', 'endCentre', 'endAxis'))
        x = np.cross(s, ax); x *= np.sign(x @ D)
        ms, o = [], start(f, d)
        for q in (B, U):                              # >0 inside this outline, <0 outside
            along, v = (q - e) @ x, np.abs((q - o) @ s)
            m = np.where(along > 0, w - np.hypot(along, v), w - v)
            z, (lo, hi) = (q - e) @ ax, height_range(f, o)
            ms.append(np.where(((q - o) @ D > 0) & (z > lo + 2) & (z < hi - 2), m, -np.inf))
        inside.append(rng.permutation(np.where((np.minimum(*ms) > 0.35) & ~hidden)[0])[:40])
        best = np.maximum(best, np.maximum(*ms))
    out = np.where((best < -0.35) & (best > -1.5) & ~hidden)[0]
    return np.concatenate(inside or [out[:0]]), rng.permutation(out)[:25 * len(outlines(d))]


LOADED = []            # the shape measured last, and the kernel's preparation of it


def crossings(shape, lines, lo, hi):
    """For each (point, direction): sorted distances where the line crosses the solid's faces."""
    if not LOADED or LOADED[0] is not shape:              # loading takes far longer than a line
        x = IntCurvesFace_ShapeIntersector()
        x.Load(shape.wrapped, 1e-6)
        LOADED[:] = shape, x
    x, out = LOADED[1], []
    for p, u in lines:
        x.Perform(gp_Lin(gp_Pnt(*map(float, p)), gp_Dir(*map(float, u))), lo, hi)
        out.append(sorted(x.WParameter(i + 1) for i in range(x.NbPnt())))
    return out


def misplaced_material(body, d, skip_holes=False, hubs=True, close=None):
    """Count test lines through the plate that do not find exactly one plate thickness. hubs: are the posts there yet?
    close: (point, distance) to look only near there."""
    T = d['params']['footThickness']
    B, U = (np.array(d['patch'][k], float) for k in ('bottom', 'top'))
    a, b = test_nodes(d)
    if skip_holes:
        H = np.array([h['point'] for h in screws(d)] or [[1e9] * 3])
        a = a[np.linalg.norm(B[a][:, None] - H[None], axis=2).min(1) > d['params']['csinkDiameter'] / 2 + 1.8]
    if close:
        a, b = (k[np.linalg.norm(B[k] - close[0], axis=1) < close[1]] for k in (a, b))
    line = lambda k: [(B[i], U[i] - B[i]) for i in k]  # noqa: E731
    bad = sum(not x or abs(x[0]) > 0.05 or abs(x[-1] - T) > 0.05 for x in crossings(body, line(a), -1, T + 1))
    bad += sum(bool(x) for x in crossings(body, line(b), -0.2, T + 0.2))
    # right beside each hub, where there is no foot, there must be nothing at all
    P, w = d['params'], d['params']['footWidth'] / 2 + 0.1
    for k in posts(d) if hubs else []:
        (c, A, X, Y), beside = frame(k), []
        if close and np.linalg.norm(c - close[0]) > close[1] + k['radius']:
            continue
        rest = [o for o in d['components'] if o is not k]
        for t in np.arange(0, 2 * np.pi, np.pi / 45):
            p = c + (k['radius'] + 0.12) * (math.cos(t) * X + math.sin(t) * Y)
            up = p + np.outer([-3, 0, T + P['filletRadius'] + 1], A)              # a line can lean over a strap that is not the post's own
            if (all(((up - start(f, d)) @ np.array(f['dir'])).max() < 0 or np.ptp(np.sign((up - start(f, d)) @ np.array(f['side']))) == 0
                    and np.abs((up - start(f, d)) @ np.array(f['side'])).min() > w for f in outlines(d))
                    and not near(rest, np.array([p + z * A for z in (-3, 0, k['height'])]), P['filletRadius'] + 0.5).any()):
                beside.append((p, A))
        bad += sum(bool(x) for x in crossings(body, beside, -6, k['height'] - 0.05))
    return bad


def junction_edges(body, c, A, hubR, hub_height):
    """Edges where the hub wall meets the top of the slab."""
    out = []
    for e in body.Edges():
        q = np.array([e.positionAt(t).toTuple() for t in np.linspace(0, 1, 9)]) - c
        z = q @ A
        on_wall = np.abs(np.linalg.norm(q - np.outer(z, A), axis=1) - hubR).max() < 0.01
        if on_wall and z.max() < hub_height - 0.05 and np.ptp(z) < 0.95 * e.Length():  # not the seam
            out.append(e)
    return out


def top_height(shape, c, A, r, n=12):
    """Height along A of the top of the slab at n points on a circle of radius r."""
    u = np.cross(A, [1, 0, 0] if abs(A[0]) < 0.9 else [0, 1, 0]); u /= np.linalg.norm(u)
    w = np.cross(A, u)
    ring = [c + r * (np.cos(t) * u + np.sin(t) * w) for t in np.arange(n) * 2 * np.pi / n + 0.1]
    return np.array([max(x, default=np.nan) for x in crossings(shape, [(p, A) for p in ring], -10, 10)])


def fillet(body, radius, edges, c, A, hubR):
    for k in (1.0, 0.8, 0.6, 0.4) if radius > 0 and edges else ():
        r = radius * k
        try:
            out = one_solid(body.fillet(r, edges), 'fillet')
        except Exception:
            continue
        # Measure it: raised by about 0.4 r near the hub (less where a tilted hub meets the
        # skull at an obtuse angle), unchanged beyond its reach.
        near = top_height(out, c, A, hubR + 0.2 * r) - top_height(body, c, A, hubR + 0.2 * r)
        far = top_height(out, c, A, hubR + 3 * r) - top_height(body, c, A, hubR + 3 * r)
        if near.min() > 0.05 * r and near.max() < r and np.abs(far).max() < 0.005:
            return out, r
    return body, 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('design'); ap.add_argument('out')
    ap.add_argument('--post', choices=['fused', 'none'], default='fused')
    ap.add_argument('--post-step')
    ap.add_argument('-v', action='store_true', help='report failed attempts')
    a = ap.parse_args()
    d = read(a.design)
    try:
        body, info = build(d, a.post, a.post_step)
    except RuntimeError as e:
        print(f'NOT EXPORTED: {e}')
        return 2
    cq.exporters.export(cq.Workplane(obj=body), a.out)
    print(f"{a.out}: volume {body.Volume():.1f} mm3, {len(body.Faces())} faces, "
          f"surface fit error {info['fit_error'] * 1000:.1f} um, fillet {info['fillet']:.2f} mm, {max(1, info['attempts'])} attempt(s)")
    for t in info.get('notes') or ([f"fillet reduced from {d['params']['filletRadius']} mm to {info['fillet']:.2f} mm"] if info['fillet'] < d['params']['filletRadius'] else []):
        print(f'WARNING {t}')


if __name__ == '__main__':
    sys.exit(main())
