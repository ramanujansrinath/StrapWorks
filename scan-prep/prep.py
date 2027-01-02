"""The work on the scans: skull, cuts, lining the MRI up with the CT, brain, surfaces.

Images are SimpleITK images with the patient's axes; arrays are [z, y, x]. Points and distances are in mm, in the CT scanner's coordinates.
"""
import itertools, os
from concurrent.futures import ThreadPoolExecutor
import numpy as np, SimpleITK as sitk, fast_simplification
from scipy import ndimage as nd
from skimage.filters import threshold_multiotsu
from skimage.measure import marching_cubes
from skimage.segmentation import watershed

sitk.ProcessObject.SetGlobalDefaultNumberOfThreads(min(8, os.cpu_count() or 4))
EDGE = 400.                                           # steepness, per mm, of made-up edges such as cuts; about that of bone


class Grid:
    """Where the voxels of an array are: first voxel, spacing (x, y, z) and shape (z, y, x)."""
    def __init__(self, origin, step, shape):
        self.origin, self.step, self.shape = np.array(origin, float), np.array(step, float) * np.ones(3), tuple(int(n) for n in shape)

    @classmethod
    def of(cls, img):
        return cls(img.GetOrigin(), img.GetSpacing(), img.GetSize()[::-1])

    def axis(self, i):
        """Positions along x, y or z, shaped to broadcast against an array."""
        return (self.origin[i] + self.step[i] * np.arange(self.shape[2 - i], dtype=np.float32)).reshape([-1 if a == 2 - i else 1 for a in range(3)]).astype(np.float32)

    def box(self, lo, hi):
        """-> slices for the voxels from lo to hi, and the grid they make."""
        a = np.clip(np.floor((np.array(lo) - self.origin) / self.step), 0, np.array(self.shape[::-1]) - 1).astype(int)
        b = np.clip(np.ceil((np.array(hi) - self.origin) / self.step) + 1, a + 1, self.shape[::-1]).astype(int)
        return tuple(slice(a[i], b[i]) for i in (2, 1, 0)), Grid(self.origin + a * self.step, self.step, (b - a)[::-1])

    def image(self, a):
        img = sitk.GetImageFromArray(a); img.SetOrigin(self.origin.tolist()); img.SetSpacing(self.step.tolist()); return img

    def sample(self, img, tx=None, kind=sitk.sitkLinear, outside=0.):
        """An image on this grid, moved by tx (CT point -> point in that image)."""
        return sitk.GetArrayFromImage(sitk.Resample(img, self.shape[::-1], tx or sitk.Transform(), kind, self.origin.tolist(), self.step.tolist(),
                                                    np.eye(3).ravel().tolist(), float(outside), sitk.sitkFloat32))


def coarser(a, grid, k):
    """Averages of k x k x k voxels."""
    n = [x // k * k for x in a.shape]
    b = a[:n[0], :n[1], :n[2]].reshape(n[0] // k, k, n[1] // k, k, n[2] // k, k).mean((1, 3, 5), dtype=np.float32)
    return b, Grid(grid.origin + grid.step * (k - 1) / 2, grid.step * k, b.shape)


def biggest(m):
    """The largest connected piece."""
    L, n = nd.label(m)
    if n < 2:
        return m
    z = np.bincount(L.ravel()); z[0] = 0
    return L == z.argmax()


def depth(m, step):
    """How far each voxel of a mask is from the nearest one outside it, in mm."""
    out = sitk.GetImageFromArray((~m).astype(np.uint8)); out.SetSpacing([float(x) for x in step])
    return np.maximum(sitk.GetArrayFromImage(sitk.SignedMaurerDistanceMap(out, False, False, True)), 0) * m


def ball(a, mm, step, grow):
    """Grow or shrink a mask by a distance in mm."""
    if mm <= 0 or not a.any():
        return a
    return depth(~a, step) <= mm + 1e-3 if grow else depth(a, step) > mm + 1e-3


def beyond(planes, grid):
    """Distance into the removed side of the cuts, the largest of them: positive where something is cut off. None without cuts."""
    out = None
    for p in planes:
        n = np.array(p['normal'], float); n /= np.linalg.norm(n); at = np.dot(n, p['point'])
        d = sum(n[i].astype(np.float32) * grid.axis(i) for i in range(3)) - np.float32(at)
        out = d if out is None else np.maximum(out, d)
    return out


def apply_edits(mask_or_field, grid, edits, high):
    """Brush strokes, in the order they were made: balls where the value becomes high (add) or -high (erase)."""
    a = mask_or_field
    for e in edits:
        r, add = float(e['r']), bool(e['add'])
        for c in e['points']:
            s, g = grid.box(np.array(c) - r - 1, np.array(c) + r + 1)
            d = r - np.sqrt(sum((g.axis(i) - np.float32(c[i])) ** 2 for i in range(3)))           # > 0 inside the ball
            a[s] = np.maximum(a[s], np.minimum(d * EDGE, high)) if add else np.minimum(a[s], np.maximum(-d * EDGE, -high))
    return a


def skull_field(hu, grid, level, fill=0., planes=(), edits=(), solid=None, drop=None):
    """Positive in bone, zero on its surface. Keeps the largest piece after cutting, fills closed cavities and gaps narrower than `fill` mm.
    solid, drop: (mask, grid) of what becomes solid or is taken away first, from `insides` and `lower_jaw`."""
    f = np.clip(hu.astype(np.float32) - np.float32(level), -1500, 1500)
    for m, sign in ((solid, 1), (drop, -1)):
        if m is not None:
            s = (grid.sample(m[1].image(nd.gaussian_filter(m[0].astype(np.float32), .6))) - .5) * 1200
            f = np.maximum(f, s) if sign > 0 else np.minimum(f, -s)
    f = apply_edits(f, grid, edits, 1500.)
    cut = beyond(planes, grid)
    if cut is not None:
        f = np.minimum(f, np.maximum(-cut * np.float32(EDGE), -1500))
    m = biggest(f > 0)
    if not m.any():
        raise ValueError('no bone is left: lower the threshold or move the cuts')
    full = m
    if fill > 0:
        full = ball(ball(np.pad(m, pad := int(np.ceil(fill / min(grid.step))) + 1), fill / 2, grid.step, True), fill / 2, grid.step, False)[(slice(pad, -pad),) * 3] | m
    full = nd.binary_fill_holes(full)
    if cut is not None:
        full &= cut < 0
    f[(f > 0) & ~m] = -1                              # loose pieces
    new = full & ~m
    if new.any():                                     # smooth where it was filled
        soft = nd.gaussian_filter(full.astype(np.float32), .7) - .5
        near = nd.binary_dilation(new, iterations=2)
        f[near] = np.maximum(f[near], soft[near] * 2 * 300)
        if cut is not None:
            f = np.minimum(f, np.maximum(-cut * np.float32(EDGE), -1500))
    return f


def surface(f, grid, triangles=None, level=0.):
    """Closed triangle mesh of the surface where f = level, facing outwards: points in mm, triangles."""
    low = min(float(f.min()), level - 1)
    v, t, _, _ = marching_cubes(np.pad(f, 1, constant_values=low), level)
    v = ((v[:, ::-1] - 1) * grid.step + grid.origin).astype(np.float32)
    if volume(v, t) < 0:
        t = t[:, ::-1]
    if triangles and len(t) > triangles:
        v, t = fast_simplification.simplify(v, np.ascontiguousarray(t, np.int32), target_count=int(triangles), agg=5)
    return v.astype(np.float32), np.ascontiguousarray(t, np.int32)


def label_at(f, grid):
    """A point well inside the largest piece, for its name. None if there is nothing."""
    d = nd.distance_transform_edt(biggest(f[::2, ::2, ::2] > 0))
    return None if not d.any() else (np.array(np.unravel_index(d.argmax(), d.shape))[::-1] * 2 * grid.step + grid.origin).tolist()


def volume(v, t):
    a, b, c = (v[t[:, i]].astype(float) for i in range(3))
    return float(np.einsum('ij,ij->', a, np.cross(b, c)) / 6)


def write_stl(path, v, t, name):
    p = v[t]; n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    out = np.zeros(len(t), np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])); out['n'], out['v'] = n, p
    with open(path, 'xb') as f:                       # never over a file that is there
        f.write(name.encode('ascii', 'replace')[:79].ljust(80)); f.write(np.uint32(len(t)).tobytes()); f.write(out.tobytes())


# ---------- clearing out ----------
def closed(m, mm, grid):
    """A mask with everything filled that a ball of this radius cannot reach from outside."""
    pad = int(np.ceil(mm / min(grid.step))) + 3; a = np.pad(m, pad)
    L, _ = nd.label(depth(~a, grid.step) > mm)
    return (depth(L != L[0, 0, 0], grid.step) > mm)[(slice(pad, -pad),) * 3]


def insides(hu, grid, level, inside, reach=2.5, skin=.9, wide=5.):
    """-> masks of what to make solid (spongy bone, sinuses) and what to take away (anything loose or thin in the braincase).
    Only the outer surface and the wall of the braincase are left. inside: the braincase on this grid."""
    bone = biggest(hu > min(level, 345))              # walls of sinuses are thin and need the lower threshold
    bone |= ball(closed(bone, wide, grid), wide / 2, grid.step, False) & ~inside               # the nose and the sinuses that open into it
    solid = closed(bone, reach, grid) & ~inside
    if level > 345:                                   # faint matter outside the bone must not come back with them
        solid &= closed(biggest(hu > level), reach, grid) | ball(closed(biggest(hu > level), wide, grid), wide / 2, grid.step, False)
    solid = ball(solid, skin, grid.step, False)                                               # the real bone makes the surface
    return solid, ball(closed(inside, 3., grid), .3, grid.step, False)


def bite_plane(hu, grid, near):
    """The plane between clenched teeth: the thin dark gap with bright enamel on both sides. -> normal, offset, the points, or None."""
    h = nd.gaussian_filter(hu.astype(np.float32), .2 / grid.step[0]); n = 2 * round(.9 / grid.step[0]) + 1; hole = nd.grey_closing(h, n) - h
    p = np.argwhere((h + hole > 1500) & (hole > 300) & near)[:, ::-1] * grid.step + grid.origin
    if len(p) * np.prod(grid.step) < 50:
        return None
    best = (0, None, 0)
    for side in (-.2, -.1, 0, .1, .2):                # the head lies about straight from side to side
        for turn in np.radians(np.arange(0, 180, 4)):
            n = np.array([side, np.cos(turn), np.sin(turn)]); n /= np.linalg.norm(n); q = p @ n; o = q.min()
            c = nd.gaussian_filter1d(np.bincount((q - o).astype(int)).astype(float), 1.5); i = int(c.argmax())
            if c[i] > best[0]:
                best = c[i], n, o + i + .5
    share, n, o = best
    for _ in range(8):
        k = np.abs(p @ n - o) < 4
        if k.sum() < 50:
            return None
        v = np.linalg.eigh(np.cov((p[k] - p[k].mean(0)).T))[1][:, 0]; n = v * (np.sign(v @ n) or 1); o = float(n @ p[k].mean(0))
    return (n, o, p[k]) if share > .07 * len(p) else None


def lower_jaw(low, lgrid, hu, grid, level, inside):
    """The mandible, on the coarse grid, also if its teeth and joints touch the skull. None if the teeth are not found.
    Away from the teeth it comes off at some higher threshold; from there it is grown back to this one, meeting the skull in the darkest gap."""
    sol = biggest(closed(biggest(low > level), 2., lgrid) & ~inside); away = depth(~inside, lgrid.step); far = sol & (away > 15)
    if not far.any():
        return None
    b, g = grid.box(*_extent(far, lgrid)); found = bite_plane(hu[b], g, g.sample(lgrid.image((away > 15).astype(np.float32))) > .5)
    if not found:
        return None
    n, o, p = found; middle = np.argwhere(inside).mean(0)[::-1] * lgrid.step + lgrid.origin
    if n @ middle > o:
        n, o = -n, -o                                 # now points away from the braincase
    front = p.mean(0) - middle; front -= n * (front @ n); front /= np.linalg.norm(front)
    along = lambda d: sum(np.float32(d[i]) * lgrid.axis(i) for i in range(3))
    h, u = along(n) - np.float32(o), along(front) - np.float32(np.percentile(p @ front, 2)); face = (u > 3) & (away > 10)
    below, above = face & (h > 8), (away < 3) | (face & (h < -8)); teeth = (u > -4) & (np.abs(h) < 3) & (away > 10)
    for t in range(int(level), int(level) + 1200, 50):
        L, _ = nd.label((low > t) & sol & ~teeth); z = np.bincount(L[below]); z[:1] = 0
        if not z.any():
            return None
        jaw = L == z.argmax(); upper = np.unique(L[above & (L > 0)])
        if z.argmax() not in upper:
            break
    else:
        return None
    if jaw.sum() * np.prod(lgrid.step) < 1000:        # 1 mL
        return None
    w = watershed(-nd.gaussian_filter(low.astype(np.float32), .5), jaw * 2 + np.isin(L, upper), mask=sol)
    d = depth(w != 2, lgrid.step); return (d < 1.5) & (d < depth(w != 1, lgrid.step))


# ---------- lining up ----------
def _small(img, mm):
    sm = sitk.SmoothingRecursiveGaussian(img, mm / 2)
    return sitk.Resample(sm, [max(8, int(a * b / mm)) for a, b in zip(img.GetSize(), img.GetSpacing())], sitk.Transform(), sitk.sitkLinear,
                         img.GetOrigin(), [mm] * 3, img.GetDirection(), float(sitk.GetArrayViewFromImage(img).min()))


def _centre(img, above):
    p = np.argwhere(sitk.GetArrayViewFromImage(img) > above).mean(0)[::-1]
    return np.array(img.TransformContinuousIndexToPhysicalPoint([float(x) for x in p]))


def _match(fixed, moving, tx, steps, stride, share, mask=None):
    r = sitk.ImageRegistrationMethod(); r.SetMetricAsMattesMutualInformation(40)
    r.SetMetricSamplingStrategy(r.RANDOM); r.SetMetricSamplingPercentage(share, 7); r.SetInterpolator(sitk.sitkLinear)
    if mask is not None:
        r.SetMetricFixedMask(mask)
    r.SetOptimizerAsRegularStepGradientDescent(stride, .002, steps); r.SetOptimizerScalesFromPhysicalShift()
    r.SetInitialTransform(tx, True); r.Execute(fixed, moving); return r.GetMetricValue(), tx


def line_up(ct, mr, say=lambda t: None):
    """-> rigid transform, CT point -> MRI point. Tries every way the head could be turned by quarter turns, then refines the best."""
    F, M = _small(ct, 4), _small(mr, 4); cf, cm = _centre(F, 300), _centre(M, np.percentile(sitk.GetArrayViewFromImage(M), 75))
    turns = [np.array([[sg[i] if p[i] == j else 0 for j in range(3)] for i in range(3)], float) for p in itertools.permutations(range(3)) for sg in itertools.product((1, -1), repeat=3)]
    turns, found = [t for t in turns if np.linalg.det(t) > 0], []
    for n, R in enumerate(turns):
        say(f'Lining up the MRI: trying {n + 1} of {len(turns)} directions…')
        t = sitk.Euler3DTransform(); t.SetCenter(cf.tolist()); t.SetMatrix(R.ravel().tolist()); t.SetTranslation((cm - cf).tolist())
        try:
            found.append(_match(F, M, t, 120, 4., .3))
        except RuntimeError:                          # they do not overlap that way round
            pass
    if not found:
        raise ValueError('the MRI could not be lined up with the CT')
    found.sort(key=lambda x: x[0]); best = []
    for n, (_, t) in enumerate(found[:3]):
        say(f'Lining up the MRI: refining {n + 1} of 3…')
        for mm, stride, share in ((2.5, 1., .3), (1.2, .4, .1)):
            v, t = _match(_small(ct, mm), _small(mr, mm), t, 150, stride, share)
        best.append((v, t))
    return min(best, key=lambda x: x[0])[1]


def line_up_braincase(ct, mr, tx, inside, grid):
    """Once more using only the braincase and the bone around it: the jaw and neck are never in the same pose in two scans."""
    near = ball(inside, 8, grid.step, True)
    s, g = grid.box(*_extent(near, grid)); mask = g.image(near[s].astype(np.uint8))
    fine = Grid(g.origin, .8, np.ceil(np.array(g.shape) * g.step[::-1] / .8))
    F = fine.image(fine.sample(sitk.SmoothingRecursiveGaussian(ct, .4), outside=-1000)); M = sitk.SmoothingRecursiveGaussian(mr, .4)
    at = np.array(_extent(near, grid)); tx = sitk.Euler3DTransform(tx); places = lambda t: np.array([t.TransformPoint([float(x) for x in p]) for p in at])
    def settle(tx, was=None):                         # the search can stop early where the head is nearly round: start again until it stays
        for _ in range(6):
            score, tx = _match(F, M, tx, 200, .5, .2, mask); now = places(tx)
            if was is not None and np.abs(now - was).max() < .1:
                break
            was = now
        return score, tx
    best = settle(tx)
    def off(k):                                       # it can also settle beside the best place: once more from a little off it, along each direction
        t = sitk.Euler3DTransform(best[1]); sign = 1 if k % 2 else -1; p = list(t.GetParameters()); p[k % 3] += .03 * sign; p[3 + k % 3] += sign; t.SetParameters(p)
        return _match(F, M, t, 200, .5, .2, mask)
    with ThreadPoolExecutor(3) as ex:
        found = min(ex.map(off, range(6)), key=lambda x: x[0])
    return settle(found[1])[1] if found[0] < best[0] - 1e-4 else best[1]


def _extent(m, grid):
    p = [np.flatnonzero(m.any(tuple(a for a in range(3) if a != 2 - i))) for i in range(3)]
    return [grid.origin[i] + grid.step[i] * p[i][0] for i in range(3)], [grid.origin[i] + grid.step[i] * p[i][-1] for i in range(3)]


# ---------- brain ----------
def braincase(hu, grid, level, k=3):
    """The space inside the skull: what is left enclosed once every opening is stopped up, grown back to the bone. -> mask and its grid, about 1 mm."""
    n = [x // k * k for x in hu.shape]
    b = hu[:n[0], :n[1], :n[2]].reshape(n[0] // k, k, n[1] // k, k, n[2] // k, k).max((1, 3, 5)) > level
    g = Grid(grid.origin + grid.step * (k - 1) / 2, grid.step * k, b.shape)
    d = nd.distance_transform_edt(~b, sampling=g.step[::-1])
    for stop in np.arange(3, 12.5, .5):
        L, _ = nd.label(d > stop); z = np.bincount(L.ravel()); z[0] = 0
        for a in range(3):
            for i in (0, -1):
                z[np.unique(np.take(L, i, a))] = 0
        if z.max() * np.prod(g.step) > 10000:         # 10 mL: no other closed space in a head is as large
            core = L == z.argmax()
            return ball(core, stop + g.step[0], g.step, True) & ~b, g
    raise ValueError('no closed braincase was found in the CT at this bone threshold')


def brain_grid(inside, grid, mm=.4):
    lo, hi = _extent(inside, grid); lo, hi = np.array(lo) - 4, np.array(hi) + 4
    return Grid(lo, mm, np.ceil((hi - lo) / mm)[::-1])


def even_mri(mr, tx, inside, igrid, grid):
    """The MRI on the brain's grid, with the slow brightness changes of the coil taken out, and the braincase on that grid. 100 = middle brightness inside."""
    a = grid.sample(mr, tx); m = grid.sample(igrid.image(inside.astype(np.float32))) > .5
    img, mask = grid.image(np.maximum(a, 0) + 1), grid.image(m.astype(np.uint8))
    n = sitk.N4BiasFieldCorrectionImageFilter(); n.SetMaximumNumberOfIterations([30, 30, 20])
    n.Execute(sitk.Shrink(img, [4] * 3), sitk.Shrink(mask, [4] * 3)); a = a / np.exp(sitk.GetArrayFromImage(n.GetLogBiasFieldAsImage(img)))
    return (a * (100 / np.median(a[m]))).astype(np.float32), m


def brain_level(mri, inside):
    """Brightness between the fluid and the brain: the lower of two thresholds that part fluid, grey and white matter."""
    x = mri[inside]; return float(threshold_multiotsu(np.clip(x, 0, np.percentile(x, 99)), 3)[0])


def brain_field(mri, inside, hu, grid, level, bone, trim=1., smooth=.3, room=1., edits=()):
    """Positive in the brain, at most 50. hu: the CT on the same grid, whose bone (above `bone`) the brain never enters.
    trim: threads thinner than about twice this, such as vessels and membranes, are taken off. room: how far past the braincase to look, in its openings."""
    sm = nd.gaussian_filter(mri, smooth / grid.step[0]) if smooth > 0 else mri
    f = np.minimum(np.clip(sm - np.float32(level), -50, 50), np.clip((np.float32(bone) - hu) / 8, -50, 50))
    f = _inside(f, ball(inside, abs(room), grid.step, room > 0), grid); m = f > 0
    core = biggest(ball(m, trim, grid.step, False))
    if not core.any():
        raise ValueError('no brain was found at this brightness')
    near = ball(core, trim + grid.step[0], grid.step, True)
    f = _inside(f, near, grid); keep = biggest(f > 0)
    f[(f > 0) & ~keep] = -1; f[nd.binary_fill_holes(keep) & ~keep] = 20     # loose bits; the ventricles
    f = apply_edits(f, grid, edits, 50.)
    f[(f > 0) & ~biggest(f > 0)] = -1
    return f


def _inside(f, m, grid):
    """Cut a field off at the edge of a mask, without the mask's steps."""
    return np.minimum(f, (nd.gaussian_filter(m.astype(np.float32), .5 / grid.step[0]) - .5) * 100)
