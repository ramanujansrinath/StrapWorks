"""Design JSON -> STL for 3D printing and showing people.

    python backend/export_stl.py design.json part.stl

Joins plain meshes with manifold3d and never touches the CAD kernel, so it works on designs the STEP
exporter refuses. Same surfaces, outlines and holes as export_step.py, but without the small fillet
round the hub. For machining use the STEP file.
"""
import json, math, os, sys
import numpy as np
import manifold3d as m3
from design import halves, is_dovetail, others, posts, read, screws, start, sunk, tail

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
unit = lambda v: v / np.linalg.norm(v)  # noqa: E731


def solid(v, f):
    """Mesh to manifold, turned the right way out. Equal corners are merged."""
    v, f = np.asarray(v, float), np.asarray(f, np.uint32)
    _, first, back = np.unique(v.round(5), axis=0, return_index=True, return_inverse=True)
    v, f = v[first], back.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
    p = v - v.mean(0)
    if np.einsum('ij,ij->i', p[f[:, 0]], np.cross(p[f[:, 1]], p[f[:, 2]])).sum() < 0:
        f = f[:, ::-1]
    m = m3.Manifold(m3.Mesh64(vert_properties=v, tri_verts=f.astype(np.uint64)))
    if m.status() != m3.Error.NoError or m.is_empty():
        raise RuntimeError(f'mesh is not closed ({m.status()})')
    return m


def between(low, high):
    """Closed mesh between two grids of points of the same shape (nu, nv, 3)."""
    nu, nv, _ = low.shape
    i = np.arange(nu * nv).reshape(nu, nv)
    a, b, c, d = i[:-1, :-1].ravel(), i[1:, :-1].ravel(), i[1:, 1:].ravel(), i[:-1, 1:].ravel()
    top = np.r_[np.c_[a, b, c], np.c_[a, c, d]]
    rim = np.r_[i[:, 0], i[-1, 1:], i[-2::-1, -1], i[0, -2:0:-1]]
    p, q, n = rim, np.roll(rim, -1), nu * nv
    return solid(np.r_[low.reshape(-1, 3), high.reshape(-1, 3)],
                 np.r_[top[:, ::-1], top + n, np.c_[p, q, q + n], np.c_[p, q + n, p + n]])


def place(m, origin, x, z):
    """Moves a shape built round +Z to `origin`, its Z along `z`."""
    x, z = np.asarray(x, float), np.asarray(z, float)
    return m.transform(np.c_[x, np.cross(z, x), z, np.asarray(origin, float)])


def across(z):
    return unit(np.cross(z, [1, 0, 0] if abs(z[0]) < 0.9 else [0, 1, 0]))


def revolve(profile, origin, axis, n=96):
    """Turned shape from (radius, height) points, listed anticlockwise from the axis."""
    return place(m3.CrossSection([profile]).revolve(n), origin, across(np.asarray(axis, float)), axis)


def rod(origin, axis, r, lo, hi, n=96):
    return revolve([(0, lo), (r, lo), (r, hi), (0, hi)], origin, axis, n)


def build(d):
    P, g, notes = d['params'], d['patch'], []
    grid = lambda k: np.array(g[k], float).reshape(g['nu'], g['nv'], 3)  # noqa: E731
    low, high = grid('bottom'), grid('top')
    T, w = P['footThickness'], P['footWidth'] / 2

    def above(b, a, radius, height):
        """Everything over the underside close to an axis (the same local piece as in export_step.py)."""
        B = low - b
        z = B @ a
        i, j = np.where((np.linalg.norm(B - z[..., None] * a, axis=2) < radius + 2) & (z > -radius - 8))
        piece = low[max(i.min() - 1, 0):i.max() + 2, max(j.min() - 1, 0):j.max() + 2]
        return between(piece, piece + a * height)

    slab, shapes = between(low, high), []

    def outline_of(f):
        o, back = start(f, d), tail(f, d)
        n, s, e, D = (np.array(f[k], float) for k in ('endAxis', 'side', 'endCentre', 'dir'))
        x = np.cross(s, n)
        x *= np.sign(x @ D)
        z = float((o - e) @ n)
        lo, hi = min(0.0, z) - 15, max(0.0, z) + 15
        L = float((e - o) @ x) + back + hi - lo
        t = np.linspace(-np.pi / 2, np.pi / 2, 49)
        outline = np.r_[np.c_[w * np.cos(t), w * np.sin(t)], [[-L, w], [-L, -w]]]
        y = np.cross(n, x)
        prism = m3.CrossSection([outline]).extrude(hi - lo).transform(np.c_[x, y, n, e + lo * n])
        return prism.trim_by_plane(D, float(D @ (o - back * D)))

    shapes += [slab ^ outline_of(f) for f in d['feet']]
    for f in d.get('straps', []):
        a, b = map(outline_of, halves(f))
        shapes.append(slab ^ (a + b))

    def head(c, have={}):
        """The fixed shape of a headpost, and how far down the base it starts."""
        k = 'dovetail' if is_dovetail(c) else 'post-mesh'
        if k not in have:
            m = json.load(open(os.path.join(ROOT, 'src', f'{k}.json')))
            m = m['post'] if k == 'dovetail' else m
            have[k] = solid(np.array(m['positions']).reshape(-1, 3), np.array(m['index']).reshape(-1, 3))
        return have[k], c.get('edge', 0)

    for c in posts(d):
        b, a, deep = np.array(c['base'], float), np.array(c['axis'], float), sunk(d, c)
        top, (shape, edge) = b + c['height'] * a, head(c)
        shapes.append(rod(b, a, c['radius'], -deep, c['height'] - edge) ^ above(b, a, c['radius'], 30 + c['height'] + deep))
        shapes.append(place(shape, top, c['xref'], a))
        shapes.append(rod(top, a, min(c['radius'], 6.35) - 0.3, -1, 1 if not edge else 0.2 - edge))         # ties the touching faces of hub and post together
    body = m3.Manifold.batch_boolean(shapes, m3.OpType.Add) if shapes else m3.Manifold()

    r, R, k, up = P['holeDiameter'] / 2, P['csinkDiameter'] / 2, math.tan(math.radians(P['csinkAngle'] / 2)), 0.8
    drill = [(0, -3), (r, -3), (r, T - (R - r) / k), (R + up * k, T + up), (0, T + up)]
    holes = [revolve(drill, h['point'], h['normal'], 64) for h in screws(d)]
    if holes:
        body -= m3.Manifold.batch_boolean(holes, m3.OpType.Add)

    cuts = []
    for q in others(d):
        try:
            b, a = np.array(q['base'], float), np.array(q['axis'], float)
            deep = q['drop'] + 1.5
            body += revolve([(0, -deep), (q['radius'], -deep), *map(tuple, q['wall']), (0, q['height'])], b, a, 128) ^ above(b, a, q['radius'], q['height'] + deep + 25)
            if q['bore']:
                cuts.append(rod(b, a, q['bore'], -q['drop'] - 6, q['height'] + 1, 128))
            for s in q['screwAxes']:
                u = np.array(s['dir'], float)
                cuts.append(rod(np.array(s['point'], float), u, q['screws']['diameter'] / 2, -q['drop'] - 6, q['height'] / float(u @ a) + 0.6, 32))
        except Exception as e:
            notes.append(f"{q['label']} left out: {e}")
    for q in cuts:
        body -= q
    body = body.as_original().simplify(0.002)        # slivers would collapse in the file's single precision
    pieces = [p for p in body.decompose() if p.volume() > 30]           # drops loose crumbs
    if not pieces:
        raise RuntimeError('there is nothing to build')
    if len(pieces) > d['pieces']:
        notes.append(f"came out as {len(pieces)} separate pieces, {d['pieces']} expected")
    return m3.Manifold.batch_boolean(pieces, m3.OpType.Add), len(pieces), notes


def write(m, path):
    q = m.to_mesh64()
    v = np.asarray(q.vert_properties)[:, :3][np.asarray(q.tri_verts).astype(int)]
    n = np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0])
    n /= np.maximum(np.linalg.norm(n, axis=1), 1e-30)[:, None]
    out = np.zeros(len(v), [('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])
    out['n'], out['v'] = n, v
    with open(path, 'wb') as f:
        f.write(b'StrapWorks, units mm'.ljust(80) + np.uint32(len(v)).tobytes() + out.tobytes())
    return len(v)


def main(design, path):
    m, pieces, notes = build(read(design))
    n = write(m, path)
    print(f'{path}: {pieces} piece(s), {m.volume():.0f} mm3, {n} triangles')
    for t in notes:
        print(f'WARNING {t}')
    return 0


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:3]))
