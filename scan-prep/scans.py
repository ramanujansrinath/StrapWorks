"""Finding scans in a folder, and loading one. Only ever reads."""
import os
from concurrent.futures import ProcessPoolExecutor
import numpy as np, pydicom, SimpleITK as sitk

VOLUMES = ('.nrrd', '.nii', '.nii.gz', '.mha')
TAGS = ['Modality', 'SeriesNumber', 'SeriesDescription', 'SeriesInstanceUID', 'ImageOrientationPatient', 'ImagePositionPatient',
        'PixelSpacing', 'Rows', 'Columns', 'NumberOfFrames', 'ProtocolName']


def _header(path):
    try:
        d = pydicom.dcmread(path, stop_before_pixels=True, specific_tags=TAGS)
        if 'ImagePositionPatient' not in d or 'Rows' not in d or int(d.get('NumberOfFrames') or 1) > 1:
            return None
        o = np.array(d.ImageOrientationPatient, float)
        return dict(path=path, uid=str(d.SeriesInstanceUID), kind=str(d.get('Modality', '?')), number=int(d.get('SeriesNumber') or 0),
                    name=str(d.get('SeriesDescription') or d.get('ProtocolName') or 'unnamed'), size=(int(d.Columns), int(d.Rows)),
                    px=[float(x) for x in d.PixelSpacing], o=tuple(o.round(3)), at=float(np.dot(d.ImagePositionPatient, np.cross(o[:3], o[3:]))))
    except Exception:                                 # not DICOM, or not an image
        return None


def find(folder):
    """Every scan in the folder and the folders inside it that is a stack of slices, the finest first."""
    files = [os.path.join(d, f) for d, _, g in os.walk(folder) for f in g if not f.startswith('.')]
    out, groups = [], {}
    loose = [f for f in files if not f.lower().endswith(VOLUMES + ('.stl', '.zip', '.json', '.png', '.jpg', '.mrml', '.txt'))]
    with ProcessPoolExecutor(6) as ex:
        for h in ex.map(_header, loose, chunksize=50):
            if h:
                groups.setdefault((h['uid'], h['o'], h['size']), []).append(h)
    for (uid, o, size), hs in groups.items():
        at = sorted({round(h['at'], 2) for h in hs})
        if len(at) < 20:                              # planning images, single pictures
            continue
        gaps, h = np.diff(at), hs[0]
        out.append(dict(id=f'{uid}{o}', kind=h['kind'], name=h['name'], number=h['number'], images=len(hs), slices=len(at),
                        voxel=[h['px'][1], h['px'][0], round(float(np.median(gaps)), 3)], size=[*size, len(at)],
                        problem=('several images at each position, such as a diffusion scan' if len(hs) > len(at) else
                                 'slices are missing or unevenly spaced' if gaps.max() > 1.05 * gaps.min() + .02 else None),
                        files=[h['path'] for h in sorted(hs, key=lambda h: h['at'])]))
    for f in files:
        if f.lower().endswith(VOLUMES) and '.seg.' not in f.lower():
            try:
                r = sitk.ImageFileReader(); r.SetFileName(f); r.ReadImageInformation()
                if r.GetDimension() == 3 and r.GetNumberOfComponents() == 1 and min(r.GetSize()) >= 20:
                    out.append(dict(id=f, kind='file', name=os.path.basename(f), number=0, images=1, slices=r.GetSize()[2], problem=None,
                                    voxel=[round(x, 3) for x in r.GetSpacing()], size=list(r.GetSize()), files=[f]))
            except RuntimeError:
                pass
    return sorted(out, key=lambda s: (s['kind'] == 'file', bool(s['problem']), np.prod(s['voxel'])))


def load(scan):
    """-> image whose axes are the patient's: x to the left, y to the back, z to the head, in mm. Coordinates are the scanner's own."""
    if scan['problem']:
        raise ValueError(f'this scan cannot be used: {scan["problem"]}')
    img = sitk.ReadImage(scan['files'] if len(scan['files']) > 1 else scan['files'][0])
    img = sitk.DICOMOrient(img, 'LPS')
    if not np.allclose(img.GetDirection(), np.eye(3).ravel(), atol=1e-4):       # taken at an angle
        n, sp = np.array(img.GetSize()), np.array(img.GetSpacing())
        c = np.array([img.TransformContinuousIndexToPhysicalPoint([float(a * (k - 1)) for a, k in zip(q, n)]) for q in np.ndindex(2, 2, 2)])
        lo, hi = c.min(0), c.max(0); low = float(sitk.GetArrayViewFromImage(img).min())
        img = sitk.Resample(img, [int(x) for x in np.ceil((hi - lo) / sp) + 1], sitk.Transform(), sitk.sitkLinear, lo.tolist(), sp.tolist(), np.eye(3).ravel().tolist(), low)
    return img
