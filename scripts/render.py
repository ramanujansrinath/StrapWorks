"""Picture of a STEP part on its skull, plus true cross-sections along each foot.
    python scripts/render.py design.json part.step out.png"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'backend'))
from design import frame, read, start
import numpy as np, trimesh, vtk, cadquery as cq
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from vtk.util.numpy_support import numpy_to_vtk, numpy_to_vtkIdTypeArray, vtk_to_numpy

design, step, out = sys.argv[1:4]
d = read(design); P = d['params']
c, A, X, _ = frame(d['components'][0])
many = len(d['components']) > 1
v, f = cq.importers.importStep(step).val().tessellate(0.01, 0.1)
part = trimesh.Trimesh([p.toTuple() for p in v], f)
tri = trimesh.load(d['skull']['file'], process=False).triangles * d['skull']['scale']
flat = (part.vertices - c) - np.outer((part.vertices - c) @ A, A)
mid = c + (flat.min(0) + flat.max(0)) / 2 if many else c
zoom = max(27, np.linalg.norm(part.vertices - mid - np.outer((part.vertices - mid) @ A, A), axis=1).max() + 2) if many else 27
near = tri[np.linalg.norm(tri.mean(1) - c, axis=1) < (70 if many else 45)]


def actor(tris, col, op=1.0, smooth=True):
    pd, vp, ca = vtk.vtkPolyData(), vtk.vtkPoints(), vtk.vtkCellArray()
    vp.SetData(numpy_to_vtk(tris.reshape(-1, 3), deep=1)); pd.SetPoints(vp)
    ca.SetData(3, numpy_to_vtkIdTypeArray(np.arange(len(tris) * 3, dtype=np.int64), deep=1)); pd.SetPolys(ca)
    cl = vtk.vtkCleanPolyData(); cl.SetInputData(pd)
    nr = vtk.vtkPolyDataNormals(); nr.SetInputConnection(cl.GetOutputPort()); nr.SetFeatureAngle(25)
    m = vtk.vtkPolyDataMapper(); m.SetInputConnection(nr.GetOutputPort()); m.ScalarVisibilityOff()
    a = vtk.vtkActor(); a.SetMapper(m); a.GetProperty().SetColor(col); a.GetProperty().SetSpecular(.3); return a


def shot(actors, frm, up, zoom, focus):
    w = vtk.vtkRenderWindow(); w.SetOffScreenRendering(1); w.SetSize(800, 640); w.SetMultiSamples(8)
    r = vtk.vtkRenderer(); r.SetBackground(1, 1, 1); w.AddRenderer(r)
    for a in actors: r.AddActor(a)
    k = r.GetActiveCamera(); k.SetFocalPoint(*focus); k.SetPosition(*(focus + 200 * np.array(frm))); k.SetViewUp(*up)
    k.ParallelProjectionOn(); k.SetParallelScale(zoom); r.ResetCameraClippingRange(); w.Render()
    g = vtk.vtkWindowToImageFilter(); g.SetInput(w); g.Update(); im = g.GetOutput(); n = im.GetDimensions()
    return vtk_to_numpy(im.GetPointData().GetScalars()).reshape(n[1], n[0], -1)[::-1]


Y = np.cross(A, X)
sk, pt = (.93, .88, .75), (.45, .55, .68)
u = lambda q: np.array(q) / np.linalg.norm(q)
n = len(d['feet'])
fig = plt.figure(figsize=(17, 6 + 2.6 * ((n + 1) // 2)), layout='constrained')
gs = fig.add_gridspec(1 + (n + 1) // 2, 6, height_ratios=[2.3] + [1] * ((n + 1) // 2))
S = [('On the skull', shot([actor(tri, sk), actor(part.triangles, pt)], u(A - 1.1 * Y + .9 * X), A, 52, c)),
     ('From above', shot([actor(near, sk), actor(part.triangles, pt)], A, Y, zoom, mid)),
     ('Underside', shot([actor(part.triangles, pt)], u(-A + .35 * X - .3 * Y), Y, zoom, mid))]
for i, (t, im) in enumerate(S):
    ax = fig.add_subplot(gs[0, 2 * i:2 * i + 2]); ax.imshow(im); ax.set_title(t); ax.axis('off')
skull = trimesh.Trimesh(*(lambda q: (q[0], q[1].reshape(-1, 3)))(np.unique(near.reshape(-1, 3), axis=0, return_inverse=True)))
for i, ft in enumerate(d['feet']):
    ax = fig.add_subplot(gs[1 + i // 2, 3 * (i % 2):3 * (i % 2) + 3]); D, s = np.array(ft['dir']), np.array(ft['side']); o, ax0 = start(ft, d), np.array(d['components'][ft['part']]['axis'])
    for m, col, lw in ((skull, '#b08a4a', 1.2), (part, '#2b4a75', 1.4)):
        seg = trimesh.intersections.mesh_plane(m, s, o)
        q = seg - o
        ax.add_collection(matplotlib.collections.LineCollection(np.stack([q @ D, q @ ax0], 2), colors=col, lw=lw))
    end = (ft['endArc'] if 'endArc' in ft else ft['holes'][-1]['arc']) + 6
    ax.set_xlim(-6, end); ax.set_ylim(-0.022 * end ** 2 - 4, 18 if many else 7); ax.set_aspect('equal'); ax.grid(alpha=.3)
    g = ft['fit']; ax.set_title(f"Section along {ft['label']} at {ft['angle']:g} deg: gap mean {g['meanGap']:.2f}, max {g['maxGap']:.2f} mm (blue: part, brown: skull)", fontsize=9)
fig.savefig(out, dpi=80)
