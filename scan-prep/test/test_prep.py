"""The processing on a made-up head: a bone shell with a hole in its base and a jaw, and a brain with a fold, seen by an 'MRI' from another position."""
import os, pathlib, sys, tempfile, unittest
import numpy as np, pydicom, SimpleITK as sitk
from pydicom.dataset import FileDataset, FileMetaDataset
from pydicom.uid import CTImageStorage, ExplicitVRLittleEndian, generate_uid
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import prep, scans, server

G = prep.Grid([-45, -60, -50], .8, [120, 150, 114])
MOVED = sitk.Euler3DTransform(); MOVED.SetRotation(.15, -.1, .2); MOVED.SetTranslation((6., -4., 5.))


def parts(p):
    """x, y, z -> how far outside the brain case, whether in the fold, and the jaw."""
    x, y, z = p
    r = np.sqrt((x / 26) ** 2 + (y / 34) ** 2 + (z / 24) ** 2)
    jaw = (np.abs(x - 3) < 12) & (np.abs(y + 44) < 9) & (np.abs(z + 12) < 7)
    hole = (x ** 2 + (y - 12) ** 2 < 16) & (z < 0)
    fold = (np.abs(y - .25 * z) < 1.3) & (z > 6)
    return r, jaw, hole, fold


def head(p):
    r, jaw, hole, fold = parts(p); bone = ((r > 1) & (r < 1.13) & ~hole) | (jaw & (r > 1.1)); skin = r < 1.5
    ct = np.where(bone, 1400., np.where(skin | jaw, 40., -1000.)); brain = (r < .95) & ~fold
    mri = np.where(bone, 10., np.where(r < 1, 25., np.where(skin, 90., 0.))); mri = np.where(brain, np.where(r < .7, 120., 90.), mri)
    return ct.astype(np.float32), mri.astype(np.float32), brain


def places(g, tx=None):
    p = np.stack(np.broadcast_arrays(*(g.axis(i) for i in range(3)))).astype(float)
    if tx is None:
        return p
    A = np.array(tx.GetMatrix()).reshape(3, 3); return np.tensordot(A, p, 1) + np.array(tx.TransformPoint((0., 0., 0.)))[:, None, None, None]


class Head(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.hu, _, cls.brain = head(places(G)); cls.hu = prep.nd.gaussian_filter(cls.hu, .6)
        cls.M = prep.Grid([-60, -75, -62], .9, [140, 165, 135]); cls.mr = cls.M.image(prep.nd.gaussian_filter(head(places(cls.M, MOVED.GetInverse()))[1], .5))
        cls.inside, cls.ig = prep.braincase(cls.hu, G, 600, 1)

    def test_skull_surface(self):
        f = prep.skull_field(self.hu, G, 600); v, t = prep.surface(f, G); r, *_ = parts(v.T)
        up = v[:, 2] > 5; self.assertGreater(len(v), 10000); self.assertGreater(prep.volume(v, t), 0)
        off = np.minimum(np.abs(r - 1), np.abs(r - 1.13))[up] * 28; self.assertLess(np.percentile(off, 99), .6)

    def test_cut_is_flat_and_drops_loose_pieces(self):
        cut = [dict(point=[0, 0, -14.3], normal=[0, 0, -1]), dict(point=[0, -37.5, 0], normal=[0, -2, 0])]
        f = prep.skull_field(self.hu, G, 600, 1., cut); v, t = prep.surface(f, G)
        self.assertAlmostEqual(v[:, 2].min(), -14.3, delta=.05); self.assertGreater(v[:, 1].min(), -37.6)
        self.assertGreater((np.abs(v[:, 2] + 14.3) < .02).sum(), 200)
        self.assertEqual(prep.nd.label(f > 0)[1], 1)

    def test_fills_hollows_and_gaps(self):
        hu = self.hu.copy(); i = tuple(int(round(x)) for x in ((25.5 + 50) / .8, 60 / .8, 45 / .8)); hu[i[0], i[1], i[2]] = 0; hu[:, i[1] + 6, i[2]] = np.where(hu[:, i[1] + 6, i[2]] > 600, 0, hu[:, i[1] + 6, i[2]])
        f = prep.skull_field(hu, G, 600, 2.); self.assertGreater(f[i], 0); self.assertGreater(f[i[0], i[1] + 6, i[2]], 0)
        self.assertLess(prep.skull_field(hu, G, 600, 0.)[i[0], i[1] + 6, i[2]], 0)

    def test_no_bone(self):
        with self.assertRaisesRegex(ValueError, 'no bone'): prep.skull_field(self.hu, G, 5000)

    def test_brush(self):
        at = [0., 0., 25.5]; e = [dict(r=5, add=False, points=[at])]; v, _ = prep.surface(prep.skull_field(self.hu, G, 600, 0, [], e), G)
        self.assertGreater(np.linalg.norm(v - at, axis=1).min(), 4.8)
        e.append(dict(r=5, add=True, points=[at])); v, _ = prep.surface(prep.skull_field(self.hu, G, 600, 0, [], e), G)
        d = np.linalg.norm(v - at, axis=1); self.assertLess(abs(d.min() - 5), .3)

    def test_braincase(self):
        ml = self.inside.sum() * np.prod(self.ig.step) / 1000; true = 4 / 3 * np.pi * 26 * 34 * 24 / 1000; self.assertLess(abs(ml / true - 1), .08)

    def test_clears_out_the_inside(self):
        """Loose and thin bits in the braincase go, hollows in the wall become solid, the outside stays."""
        g = G; x, y, z = (a for a in places(g)); r = parts((x, y, z))[0]; hu = self.hu.copy()
        hu[(np.abs(x - 5) < 1) & (np.abs(y) < 1) & (z > -5) & (r < 1.05)] = 1400          # a thread from the roof
        hu[(x ** 2 + y ** 2 + (z + 5) ** 2) < 9] = 1400                                     # a loose ball
        inside = g.sample(self.ig.image(self.inside.astype(np.float32))) > .5
        wall = (np.abs(r - 1.065) < .03) & (y < -5) & (y > -20) & (z > 5); hu[wall] = 0     # spongy bone
        hu[(r > 1.03) & (r < 1.2) & (np.abs(y + 12) < 1) & (np.abs(x) < 1) & (z > 0)] = 0  # open to outside
        solid, drop = prep.insides(hu, g, 600, inside); f = prep.skull_field(hu, g, 600, solid=(solid, g), drop=(drop, g)); was = prep.skull_field(self.hu, g, 600)
        self.assertEqual(((f > 0) & (r < .9)).sum(), 0); self.assertGreater((f[wall] > 0).mean(), .97); self.assertGreater((prep.skull_field(hu, g, 600) > 0)[(r < .9)].sum(), 20)
        self.assertLess(((f > 0) & ~(was > 0) & (r > 1.16) & (z > 0)).sum(), 25)

    def clenched(self, gap=True):
        """A braincase, an upper jaw with teeth, and a lower jaw that touches it at the teeth and at the joints."""
        g = prep.Grid([-40, -75, -60], .5, [180, 230, 160]); x, y, z = places(g); r = np.sqrt((x / 26) ** 2 + (y / 34) ** 2 + (z / 24) ** 2); hu = np.zeros(g.shape, np.float32) + 40
        row = (np.abs(np.abs(x) - 14) < 4) & (y > -70) & (y < -36)
        hu[(r > 1) & (r < 1.15)] = 1200; hu[row & (z > -14) & (z < 2)] = 1200; hu[(np.abs(x) < 18) & (y > -70) & (y < -24) & (np.abs(z) < 2.5) & (r > 1.1)] = 1200        # palate, to the braincase
        low = (row & (z < -14) & (z > -34)) | ((np.abs(np.abs(x) - 15) < 3) & (y > -37) & (y < -4) & (z < -24) & (z > -34)) | ((np.abs(np.abs(x) - 15) < 3) & (np.abs(y + 7) < 3) & (z < -18) & (z > -34)) | ((np.abs(x) < 18) & (y > -70) & (y < -64) & (z < -20) & (z > -34))
        low &= r > 1.15; hu[low] = 1200; hu[row & (np.abs(z + 14) < 4)] = 2400
        if gap: hu[row & (np.abs(z + 14) < .6)] = 900
        joint = (np.abs(np.abs(x) - 15) < 3) & (np.abs(y + 7) < 3) & (r > 1.13) & (r < 1.19) & (z < 0); hu[joint] = 620
        return g, prep.nd.gaussian_filter(hu, .5), low, r < 1

    def test_lower_jaw_comes_off(self):
        g, hu, low, inside = self.clenched(); coarse, cg = prep.coarser(hu, g, 2); ins = prep.coarser(inside.astype(np.float32), g, 2)[0] > .5; true = prep.coarser(low.astype(np.float32), g, 2)[0] > .5
        self.assertTrue((prep.skull_field(coarse, cg, 500) > 0)[true].mean() > .9)          # attached before
        jaw = prep.lower_jaw(coarse, cg, hu, g, 500, ins); f = prep.skull_field(coarse, cg, 500, drop=(jaw, cg)) > 0
        self.assertLess(f[true].mean(), .03); rest = (prep.skull_field(coarse, cg, 500) > 0) & ~prep.nd.binary_dilation(true, iterations=2); self.assertGreater(f[rest].mean(), .98)

    def test_lower_jaw_not_found(self):
        inside = G.sample(self.ig.image(self.inside.astype(np.float32))) > .5; self.assertIsNone(prep.lower_jaw(self.hu, G, self.hu, G, 600, inside))

    def test_line_up_and_brain(self):
        ct = G.image(self.hu); tx = prep.line_up_braincase(ct, self.mr, prep.line_up(ct, self.mr), self.inside, self.ig)
        for p in ([0, 0, 0], [20, 0, 0], [0, 30, 0], [0, -30, 0], [0, 0, 20]):
            self.assertLess(np.linalg.norm(np.subtract(tx.TransformPoint([float(x) for x in p]), MOVED.TransformPoint([float(x) for x in p]))), .7)
        g = prep.brain_grid(self.inside, self.ig, .5); mri, m = prep.even_mri(self.mr, MOVED, self.inside, self.ig, g)
        f = prep.brain_field(mri, m, g.sample(ct, outside=-1000), g, prep.brain_level(mri, m), 600); true = head(places(g))[2]; got = f > 0
        self.assertGreater(2 * (got & true).sum() / (got.sum() + true.sum()), .96)
        fold = parts(places(g))[3] & (parts(places(g))[0] < .9); self.assertLess(got[fold].mean(), .25)        # the fold stays open

    def test_lighter_and_written(self):
        f = prep.skull_field(self.hu, G, 600); v, t = prep.surface(f, G); a, b = prep.surface(f, G, 20000)
        self.assertLessEqual(len(b), 20000); self.assertLess(abs(prep.volume(a, b) / prep.volume(v, t) - 1), .01)
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, 'x.stl'); prep.write_stl(p, a, b, 'skull'); self.assertEqual(os.path.getsize(p), 84 + 50 * len(b))
            with self.assertRaises(FileExistsError): prep.write_stl(p, a, b, 'skull')

    def test_standing(self):
        v = np.random.default_rng(0).normal(0, 20, (7000, 3)).astype(np.float32); n = np.array([.2, -.5, -.8]); q = dict(point=[3, 4, -10], normal=n.tolist()); M = server.standing(q, (v, None))
        np.testing.assert_allclose(M[:3, :3] @ M[:3, :3].T, np.eye(3), atol=1e-9); self.assertAlmostEqual(np.linalg.det(M[:3, :3]), 1)
        self.assertAlmostEqual((M @ [3, 4, -10, 1])[2], 0); np.testing.assert_allclose(M[:3, :3] @ (-n / np.linalg.norm(n)), [0, 0, 1], atol=1e-9)
        np.testing.assert_allclose(server.standing(dict(point=[0, 0, 0], normal=[0, 0, 1]), (v, None))[:3, :3] @ [0, 0, -1], [0, 0, 1], atol=1e-9)


class Saving(unittest.TestCase):
    def test_moves_by_hand_and_saves_under_a_free_name(self):
        hu = prep.nd.gaussian_filter(head(places(G))[0], .6); W = server.Work(); W.clear(); W.folder = 'x'
        W.hu, W.grid = hu.astype(np.int16), G; W.ct = G.image(W.hu); W.low, W.lowGrid = W.hu.astype(np.float32), G; W.box = [[-30, -50, -28], [30, 40, 28]]; W.find_inside(); W.mr = W.ct
        W.set_tx(sitk.Euler3DTransform(MOVED)); at = np.array(W.middle()); was = np.array(W.tx.TransformPoint(at.tolist()))
        W.nudge([2, 0, -1], [0, 0, 0]); np.testing.assert_allclose(W.tx.TransformPoint((at + [2, 0, -1]).tolist()), was, atol=1e-6)        # what was in the middle is now 2 mm to the left
        W.nudge([-2, 0, 1], [0, 0, 0]); W.nudge([0, 0, 0], [0, 0, 90]); np.testing.assert_allclose(W.tx.TransformPoint((at + [0, 5, 0]).tolist()), MOVED.TransformPoint((at + [5, 0, 0]).tolist()), atol=1e-5)
        with tempfile.TemporaryDirectory() as d:
            old, here = server.OUT, server.HERE; server.OUT, server.HERE = os.path.join(d, 'input'), d
            try:
                W.settings['planes'] = [dict(point=[0, 0, -14], normal=[0, 0, -1])]; a = W.save('my/head', ['skull'], 0); b = W.save('my/head', ['skull'], 0)
                self.assertEqual((a['name'], b['name']), ('my_head', 'my_head 2')); self.assertEqual(sorted(os.listdir(os.path.join(d, 'input', 'skull'))), ['my_head 2.stl', 'my_head.stl'])
            finally:
                server.OUT, server.HERE = old, here


class Dicom(unittest.TestCase):
    def series(self, d, n=24, skip=(), twice=False, uid=None):
        uid = uid or generate_uid(); order = np.random.default_rng(1).permutation(n)
        for name, k in enumerate(order):
            for again in range(2 if twice else 1):
                if k in skip:
                    continue
                m = FileMetaDataset(); m.MediaStorageSOPClassUID = CTImageStorage; m.MediaStorageSOPInstanceUID = generate_uid(); m.TransferSyntaxUID = ExplicitVRLittleEndian
                s = FileDataset(None, {}, file_meta=m, preamble=b'\0' * 128); s.SOPClassUID, s.SOPInstanceUID = CTImageStorage, m.MediaStorageSOPInstanceUID
                s.Modality, s.SeriesInstanceUID, s.SeriesNumber, s.SeriesDescription = 'CT', uid, 3, 'test'; s.Rows, s.Columns = 8, 10; s.PixelSpacing = [.5, .4]; s.ImageOrientationPatient = [-1, 0, 0, 0, 1, 0]; s.ImagePositionPatient = [5, -3, 10 + .7 * int(k)]
                s.SamplesPerPixel, s.PhotometricInterpretation, s.BitsAllocated, s.BitsStored, s.HighBit, s.PixelRepresentation = 1, 'MONOCHROME2', 16, 16, 15, 1; s.RescaleIntercept, s.RescaleSlope = 0, 1
                a = np.full((8, 10), int(k), np.int16); a[:, 0] = 100 + k; s.PixelData = a.tobytes(); s.save_as(os.path.join(d, f'IM_{name}_{again}'), enforce_file_format=True)

    def test_finds_sorts_and_turns(self):
        with tempfile.TemporaryDirectory() as d:
            self.series(d); pathlib.Path(d, 'notes').write_text('not a scan'); found = scans.find(d); self.assertEqual(len(found), 1); s = found[0]
            self.assertEqual((s['kind'], s['size'], s['problem']), ('CT', [10, 8, 24], None)); np.testing.assert_allclose(s['voxel'], [.4, .5, .7])
            i = scans.load(s); self.assertTrue(np.allclose(i.GetDirection(), np.eye(3).ravel())); self.assertEqual(i.GetPixel(i.TransformPhysicalPointToIndex((5., -3., 10 + .7 * 9))), 109); self.assertEqual(i.GetPixel(i.TransformPhysicalPointToIndex((3., -1., 10 + .7 * 20))), 20)

    def test_says_what_cannot_be_used(self):
        with tempfile.TemporaryDirectory() as d:
            self.series(d, skip=(11,)); s, = scans.find(d); self.assertIn('missing', s['problem'])
            with self.assertRaises(ValueError): scans.load(s)
        with tempfile.TemporaryDirectory() as d:
            self.series(d, twice=True); s, = scans.find(d); self.assertIn('several images', s['problem'])


if __name__ == '__main__':
    unittest.main()
