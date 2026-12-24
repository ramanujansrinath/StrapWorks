"""Re-import a STEP file and measure it against its design JSON and the skull STL.

    python backend/validate_step.py design.json part.step
Exits non-zero if any check fails.
"""
import json, sys
import numpy as np
import cadquery as cq
from export_step import fit_surface, frame, height_range, misplaced_material, misplaced_parts, near_parts, placed_post, start
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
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
    tri = trimesh.load(d['skull']['file'], process=False).triangles * d['skull']['scale']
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
    return vtk_to_numpy(out)


def main(design, step):
    d = json.load(open(design)); P = d['params']; bad = []

    def check(name, ok, text):
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {text}")
        if not ok:
            bad.append(name)
    shape = cq.importers.importStep(step).val()
    solids, parts = shape.Solids(), d.get('components', [])
    loose = sum(not k['attached'] for k in parts)
    check('solid', 1 <= len(solids) <= 1 + loose and shape.isValid() and all(q.Shells()[0].Closed() for q in solids),
          f'{len(solids)} solid(s), valid {shape.isValid()}' + (f', {loose} part(s) separate from the headpost' if loose else ''))
    s = solids[0] if len(solids) == 1 else shape
    c, A = np.array(d['pose']['centre']), np.array(d['pose']['axis'])
    hub = np.pi * P['hubDiameter'] ** 2 / 4 * P['hubHeight']
    head = placed_post(d)
    post = head.Volume()
    n = len(d['feet'])
    longest = sum(P['footWidth'] * (f['endArc'] if 'endArc' in f else f['holes'][-1]['arc']) + np.pi * P['footWidth'] ** 2 / 8 for f in d['feet'])
    hi = hub + post + 1.1 * P['footThickness'] * longest + 15 * n
    ring = [np.pi * (k['radius'] ** 2 - k['bore'] ** 2) for k in parts]
    hi += sum(r * (k['height'] + k['drop']) for r, k in zip(ring, parts))
    check('volume', 0.9 * (hub + post) + 0.6 * sum(r * k['height'] for r, k in zip(ring, parts)) < s.Volume() < hi, f'{s.Volume():.0f} mm3 (upper bound {hi:.0f})')

    holes = [h for f in d['feet'] for h in f['holes']]
    wrong = misplaced_material(s, d, skip_holes=True)
    check('material', wrong == 0, f'{wrong} misplaced; every foot present, nothing between them or beside the hub')
    if parts:
        g = d['patch']
        under = fit_surface(np.array(g['bottom'], float).reshape(g['nu'], g['nv'], 3), g['spacing'])[0]
        wrong = misplaced_parts(s, d, cq.Face(BRepBuilderAPI_MakeFace(under, 1e-6).Face()))
        check('parts', wrong == 0, f"{', '.join(k['label'] for k in parts)}: {wrong} test lines wrong; walls solid from skull to top, openings and angled holes empty")
    want = (P['csinkDiameter'] / 2 - 2.4) / np.tan(np.radians(P['csinkAngle'] / 2))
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
        dep = [-(crossings(s, top + 2.4 * (np.cos(t) * u + np.sin(t) * w), nn, -4, 1.0) or [np.nan])[-1] for t in np.arange(8) * np.pi / 4]
        if h.get('driverClearance', 1) < 0 and min(dep) < want - 0.02:      # hub or post leans over the screw; the design warned
            under_post.append(h)
            dep = [x for x in dep if x >= want - 0.02] or [want]
        ed.append((min(dep), max(dep), h.get('seatDrop', 0), h.get('seatRise', 0)))
        if not ok:
            bad.append('hole')
    check('holes', 'hole' not in bad, f'{len(holes)} through holes and countersinks on axis, at the right size')
    check('countersink depth', all((lo > want - 0.02 or rise > 0.3) and (hi < want + 0.02 or drop > 0.3) for lo, hi, drop, rise in ed),
          f'{min(e[0] for e in ed):.3f}..{max(e[1] for e in ed):.3f} at r 2.4, expected {want:.3f}')
    if under_post:
        print(f'WARNING {len(under_post)} screw(s) partly covered by the hub or post, which lean over them')

    # thickness: along the local normal, at grid nodes well inside a foot and away from screws
    B, U = (np.array(d['patch'][k]) for k in ('bottom', 'top'))
    H, inside = np.array([h['point'] for h in holes]), np.zeros(len(B), bool)
    for f in d['feet']:
        D, side, e, ax = (np.array(f[k]) for k in ('dir', 'side', 'endCentre', 'endAxis'))
        x = np.cross(side, ax); x *= np.sign(x @ D)
        o = start(f, d)
        ok = (B - o) @ D > f.get('startRadius', P['hubDiameter'] / 2) + P['filletRadius'] + 0.5
        ok &= np.linalg.norm((B - c) - np.outer((B - c) @ A, A), axis=1) > P['hubDiameter'] / 2 + P['filletRadius'] + 0.5
        for q in (B, U):
            z, (lo, hi) = (q - e) @ ax, height_range(f, o)
            ok &= (z > lo + 2) & (z < hi - 2) & (np.abs((q - o) @ side) < P['footWidth'] / 2 - 0.1) & ((q - e) @ x < 0)
        inside |= ok
    inside &= ~near_parts(d, B, 0.5) & ~near_parts(d, U, 0.5)
    inside &= np.linalg.norm(B[:, None] - H[None], axis=2).min(1) > P['csinkDiameter'] / 2 + 1.8   # cone can widen by 0.8
    pick = np.random.default_rng(0).permutation(np.where(inside)[0])[:100]
    th = [x[-1] - x[0] for i in pick for x in [crossings(s, B[i], U[i] - B[i], -1, 3)] if len(x) > 1]
    if len(pick):
        check('foot thickness', len(th) == len(pick) and max(abs(np.array(th) - P['footThickness'])) < 0.03,
              f'{min(th):.3f}..{max(th):.3f} at {len(th)} points, expected {P["footThickness"]}')
    ends = crossings(s, c, A, -5, P['hubHeight'] + P['postHeight'] + 5)
    cut = any('opening cuts into the post' in w for w in d.get('warnings', []))
    # the post is the right one, whole, and turned the right way: compare it with the original along lines
    X, top = np.array(d['pose']['xref']), np.array(d['pose']['hubTop'])
    Y, off = np.cross(A, X), 0

    def in_tool(p, h):
        q, n = p - np.array(h['point']), np.array(h['normal'])
        z = q @ n
        return -3 < z < P['footThickness'] + 0.9 and np.linalg.norm(q - z * n) < P['csinkDiameter'] / 2 + 0.9
    for x in np.arange(-6.1, 6.2, 1.3):
        for y in np.arange(-6.1, 6.2, 1.3):
            if np.hypot(x, y) > 6.2:
                continue
            p = top + x * X + y * Y
            a, b = (crossings(q, p, A, lo, P['postHeight'] + 1) for q, lo in ((s, 0.05), (head, 0.05)))
            if any(in_tool(top + x * X + y * Y + z * A, h) for h in under_post for z in np.arange(0, 6, 0.1)):
                continue                  # that screw's countersink nicks the edge of the post here
            off += len(a) != len(b) or any(abs(i - j) > 0.01 for i, j in zip(a, b))
    check('headpost', cut or off == 0, f'{off} test lines differ from the headpost, over {len(np.arange(-6.1, 6.2, 1.3)) ** 2} positions')
    check('height', cut or abs(ends[-1] - ends[0] - P['hubHeight'] - AXIS_HEIGHT) < 0.02, f'{ends[-1] - ends[0]:.3f}')

    if 'file' not in d['skull']:
        print('WARNING bone contact not checked: the skull file is not available')
    else:
        v, _ = s.tessellate(0.02, 0.15)
        v = np.array([p.toTuple() for p in v])
        low = (v - c) @ A < P['hubHeight']
        for k in parts:
            b, a, _, _ = frame(k)
            low &= ~(near_parts({'components': [k]}, v, 0.1) & ((v - b) @ a > 3))
        v = v[low]
        dist = skull_distance(d, v)
        bridged = any(f['fit']['bridgedFraction'] > 0 for f in d['feet'] + parts)
        warned = max(f['fit']['penetration'] for f in d['feet'] + parts) > 0.02
        warned |= any(f['fit'].get('overhung', 0) > 1 for f in d['feet'] + parts)
        check('bone contact', dist.min() > -0.02 or warned, f'closest point {dist.min():+.3f} mm from bone over {len(v)} vertices'
              + (' (some of the skull is bridged)' if bridged else '') + (' (design warned of this)' if warned else ''))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:3]))
