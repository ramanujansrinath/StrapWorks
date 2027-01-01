"""Re-import a STEP file and measure it against its design JSON and the skull STL.

    python backend/validate_step.py design.json part.step
Exits non-zero if any check fails.
"""
import sys
import numpy as np
import cadquery as cq
from design import all_straps, frame, is_dovetail, near, others, outlines, posts, read, screws, start
from export_step import fit_surface, height_range, misplaced_material, misplaced_parts, placed_post
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from dovetail import AXIS_LENGTH
from post import AXIS_HEIGHT
from OCP.gp import gp_Dir, gp_Lin, gp_Pnt
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector


def crossings(shape, p, d, lo=-6, hi=6):
    """Signed distances along p + t*d where the line crosses the solid's faces."""
    x = IntCurvesFace_ShapeIntersector()
    x.Load(shape.wrapped, 1e-6)
    x.Perform(gp_Lin(gp_Pnt(*map(float, p)), gp_Dir(*map(float, d))), lo, hi)
    return sorted(x.WParameter(i + 1) for i in range(x.NbPnt()))


def skull_distance(d, pts):
    """Signed distance of points to the skull (positive = outside bone), cropped for speed."""
    import trimesh, vtk
    from vtk.util.numpy_support import numpy_to_vtk, numpy_to_vtkIdTypeArray, vtk_to_numpy
    tri = full = trimesh.load(d['skull']['file'], process=False).triangles * d['skull']['scale']
    lo, hi = pts.min(0) - 4, pts.max(0) + 4
    cen = tri.mean(1)
    tri = tri[((cen > lo) & (cen < hi)).all(1)]
    v, f = np.unique(tri.reshape(-1, 3), axis=0, return_inverse=True)
    f = f.reshape(-1, 3)
    pd, vp, ca = vtk.vtkPolyData(), vtk.vtkPoints(), vtk.vtkCellArray()
    vp.SetData(numpy_to_vtk(v, deep=1))
    ca.SetData(3, numpy_to_vtkIdTypeArray(f.ravel().astype(np.int64), deep=1))
    pd.SetPoints(vp); pd.SetPolys(ca)
    fn = vtk.vtkImplicitPolyDataDistance(); fn.SetInput(pd)
    out = vtk.vtkDoubleArray()
    fn.FunctionValue(numpy_to_vtk(pts, deep=1), out)
    dist = vtk_to_numpy(out).copy()
    # Next to an open edge of the scan the sign can be wrong. Only what lines in most directions also find inside is inside.
    low = np.where(dist < -0.02)[0]
    dist[low[~inside_bone(full, pts[low])]] *= -1
    return dist


def inside_bone(tri, pts):
    """Which points are enclosed: lines from there cross the skull an odd number of times, in most of seven directions."""
    votes = np.zeros(len(pts), int)
    for u in np.random.default_rng(1).normal(size=(7, 3)) if len(pts) else ():
        w = np.linalg.qr(np.c_[u, np.eye(3)[:, :2]])[0]                # first axis along the line, the others across it
        T, Q = tri @ w, pts @ w
        a, b, c = (T[:, k, 1:] for k in range(3))
        lo, hi = T[:, :, 1:].min(1), T[:, :, 1:].max(1)
        for i, q in enumerate(Q):
            k = np.where((lo[:, 0] <= q[1]) & (hi[:, 0] >= q[1]) & (lo[:, 1] <= q[2]) & (hi[:, 1] >= q[2]))[0]
            side = lambda m, n: (n[k, 0] - m[k, 0]) * (q[2] - m[k, 1]) - (n[k, 1] - m[k, 1]) * (q[1] - m[k, 0])  # noqa: E731
            s = np.c_[side(b, c), side(c, a), side(a, b)]
            hit = (s > 0).all(1) | (s < 0).all(1)
            z = (s[hit] * T[k[hit], :, 0]).sum(1) / s[hit].sum(1)
            votes[i] += (z > q[0]).sum() % 2
    return votes > 3


def main(design, step):
    d = read(design); P = d['params']; bad = []

    def check(name, ok, text):
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {text}")
        if not ok:
            bad.append(name)
    shape = cq.importers.importStep(step).val()
    solids, parts = shape.Solids(), others(d)
    check('solid', 1 <= len(solids) <= d['pieces'] and shape.isValid() and all(q.Shells()[0].Closed() for q in solids),
          f'{len(solids)} solid(s), valid {shape.isValid()}' + (f", up to {d['pieces']} expected" if d['pieces'] > 1 else ''))
    s = solids[0] if len(solids) == 1 else shape
    heads = [(k, placed_post(k)) for k in posts(d)]
    solid_posts = sum(np.pi * k['radius'] ** 2 * k['height'] + q.Volume() for k, q in heads)
    n = len(all_straps(d))
    longest = sum(P['footWidth'] * (f['endArc'] if 'endArc' in f else f['holes'][-1]['arc']) + np.pi * P['footWidth'] ** 2 / 8 for f in d['feet'])
    longest += sum(P['footWidth'] * (f['endArc'] - f['startArc']) + np.pi * P['footWidth'] ** 2 / 4 for f in d.get('straps', []))
    hi = solid_posts + 1.1 * P['footThickness'] * longest + 15 * n
    ring = [np.pi * (k['radius'] ** 2 - k['bore'] ** 2) for k in parts]
    hi += sum(r * (k['height'] + k['drop']) for r, k in zip(ring, parts))
    check('volume', 0.9 * solid_posts + 0.6 * sum(r * k['height'] for r, k in zip(ring, parts)) < s.Volume() < hi, f'{s.Volume():.0f} mm3 (upper bound {hi:.0f})')

    holes = screws(d)
    wrong = misplaced_material(s, d, skip_holes=True)
    check('material', wrong == 0, f'{wrong} misplaced; every strap present, nothing between them or beside a headpost')
    if parts:
        g = d['patch']
        under = fit_surface(np.array(g['bottom'], float).reshape(g['nu'], g['nv'], 3), g['spacing'])[0]
        wrong = misplaced_parts(s, d, cq.Face(BRepBuilderAPI_MakeFace(under, 1e-6).Face()))
        check('parts', wrong == 0, f"{', '.join(k['label'] for k in parts)}: {wrong} test lines wrong; walls solid from skull to top, openings and angled holes empty")
    at = max(P['csinkDiameter'] / 2 - 0.35, (P['csinkDiameter'] + P['holeDiameter']) / 4)      # just inside its rim
    want = (P['csinkDiameter'] / 2 - at) / np.tan(np.radians(P['csinkAngle'] / 2))
    cyl = [f._geomAdaptor().Cylinder() for f in s.Faces() if f.geomType() == 'CYLINDER']
    cone = [f._geomAdaptor().Cone() for f in s.Faces() if f.geomType() == 'CONE']
    ed, under_post = [], []
    for h in holes:
        p, nn = np.array(h['point']), np.array(h['normal'])

        def match(ax):
            q, a = ax.Location(), ax.Direction()
            q, a = np.array([q.X(), q.Y(), q.Z()]), np.array([a.X(), a.Y(), a.Z()])
            r = p - q
            return np.linalg.norm(r - (r @ a) * a) < 0.005 and abs(a @ nn) > 1 - 1e-6
        ok = any(match(k.Axis()) and abs(2 * k.Radius() - P['holeDiameter']) < 0.002 for k in cyl)
        ok &= any(match(k.Axis()) and abs(abs(np.degrees(k.SemiAngle())) - P['csinkAngle'] / 2) < 0.01 for k in cone)
        # countersink width at the top face, from the vertices of a ring of lines
        u = np.cross(nn, [1, 0, 0] if abs(nn[0]) < .9 else [0, 1, 0]); u /= np.linalg.norm(u)
        w = np.cross(nn, u); top = p + P['footThickness'] * nn
        dep = [-(crossings(s, top + at * (np.cos(t) * u + np.sin(t) * w), nn, -4, 1.0) or [np.nan])[-1] for t in np.arange(8) * np.pi / 4]
        if (h.get('driverClearance') or 0) < 0 and min(dep) < want - 0.02:      # hub or post leans over the screw; the design warned
            under_post.append(h)
            dep = [x for x in dep if x >= want - 0.02] or [want]
        ed.append((min(dep), max(dep), h.get('seatDrop', 0), h.get('seatRise', 0)))
        if not ok:
            bad.append('hole')
    check('holes', 'hole' not in bad, f'{len(holes)} through holes and countersinks on axis, at the right size')
    check('countersink depth', all((lo > want - 0.02 or rise > 0.3) and (hi < want + 0.02 or drop > 0.3) for lo, hi, drop, rise in ed),
          f'{min(e[0] for e in ed):.3f}..{max(e[1] for e in ed):.3f} at r {at:.2f}, expected {want:.3f}' if ed else 'no screws')
    if under_post:
        print(f'WARNING {len(under_post)} screw(s) partly covered by a headpost that leans over them')

    # thickness: along the local normal, at grid nodes well inside a foot and away from screws
    B, U = (np.array(d['patch'][k]) for k in ('bottom', 'top'))
    H, inside = np.array([h['point'] for h in holes] or [[1e9] * 3]), np.zeros(len(B), bool)
    for f in outlines(d):
        D, side, e, ax = (np.array(f[k]) for k in ('dir', 'side', 'endCentre', 'endAxis'))
        x = np.cross(side, ax); x *= np.sign(x @ D)
        o = start(f, d)
        ok = (B - o) @ D > (0 if f['part'] is None else d['components'][f['part']]['radius'] + P['filletRadius'] + 0.5)
        for q in (B, U):
            z, (lo, hi) = (q - e) @ ax, height_range(f, o)
            ok &= (z > lo + 2) & (z < hi - 2) & (np.abs((q - o) @ side) < P['footWidth'] / 2 - 0.1) & ((q - e) @ x < 0)
        inside |= ok
    inside &= ~near(parts, U, 0.5) & ~near(d['components'], B, 1.7 * P['filletRadius'] + 0.5)
    inside &= np.linalg.norm(B[:, None] - H[None], axis=2).min(1) > P['csinkDiameter'] / 2 + 1.8   # cone can widen by 0.8
    pick = np.random.default_rng(0).permutation(np.where(inside)[0])[:100]
    th = [x[-1] - x[0] for i in pick for x in [crossings(s, B[i], U[i] - B[i], -1, 3)] if len(x) > 1]
    if len(pick):
        check('strap thickness', len(th) == len(pick) and max(abs(np.array(th) - P['footThickness'])) < 0.03,
              f'{min(th):.3f}..{max(th):.3f} at {len(th)} points, expected {P["footThickness"]}')
    elif holes:
        print('WARNING strap thickness not measured: every strap is short or covered')

    def in_tool(p, h):
        q, n = p - np.array(h['point']), np.array(h['normal'])
        z = q @ n
        return -3 < z < P['footThickness'] + 0.9 and np.linalg.norm(q - z * n) < P['csinkDiameter'] / 2 + 0.9

    # every post is the right one, whole, and turned the right way: compare it with the original along lines
    for k, head in heads:
        c, A, X, Y = frame(k)
        ends, top, off, n = crossings(s, c, A, -5, k['height'] + P['postHeight'] + 5), c + k['height'] * A, 0, 0
        cut = any(f"opening cuts into {k['label']}" in w for w in d.get('warnings', []))
        rest = [q for q in d['components'] if q is not k]
        for x in np.arange(-6.1, 6.2, 1.3):
            for y in np.arange(-6.1, 6.2, 1.3):
                p = top + x * X + y * Y
                if np.hypot(x, y) > 6.2 or near(rest, np.array([p, p + 8 * A]), 0.2).any():
                    continue
                if any(in_tool(p + z * A, h) for h in under_post for z in np.arange(0, 6, 0.1)):
                    continue                  # that screw's countersink nicks the edge of the post here
                a, b = (crossings(q, p, A, 0.05, P['postHeight'] + 1) for q in (s, head))
                off, n = off + (len(a) != len(b) or any(abs(i - j) > 0.01 for i, j in zip(a, b))), n + 1
        name = k['label']
        check(name, cut or (off == 0 and n > 0), f'{off} of {n} test lines differ from the headpost')
        tall = ends[-1] - ends[0] if ends else 0
        check(f'{name} height', cut or abs(tall - k['height'] - (AXIS_LENGTH if is_dovetail(k) else AXIS_HEIGHT)) < 0.02, f'{tall:.3f}')

    if 'file' not in d['skull']:
        print('WARNING bone contact not checked: the skull file is not available')
    else:
        v, _ = s.tessellate(0.02, 0.15)
        v = np.array([p.toTuple() for p in v])
        low = np.ones(len(v), bool)               # what stands well above the bone needs no measuring
        for k in d['components']:
            b, a, _, _ = frame(k)
            low &= ~(near([k], v, 0.1) & ((v - b) @ a > 3))
        v = v[low]
        dist = skull_distance(d, v)
        bridged = any(f['fit']['bridgedFraction'] > 0 for f in all_straps(d) + d['components'])
        warned = max(f['fit']['penetration'] for f in all_straps(d) + d['components']) > 0.02
        warned |= any(f['fit'].get('overhung', 0) > 1 for f in all_straps(d) + d['components'])
        check('bone contact', dist.min() > -0.02 or warned, f'closest point {dist.min():+.3f} mm from bone over {len(v)} vertices'
              + (' (some of the skull is bridged)' if bridged else '') + (' (design warned of this)' if warned else ''))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:3]))
