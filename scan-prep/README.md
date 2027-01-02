# Scan prep

Makes the skull and the brain for [StrapWorks](../README.md) from a CT and an MRI of the same head. Runs on your computer; the scans are only read and never leave it.

## Install

Needs Python 3.11+ and Node.js. It has its own environment, apart from StrapWorks.

```bash
cd scan-prep
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm install
```

## Launch

```bash
npm start
```

Or press **Make from CT and MRI…** in StrapWorks, under the skull button. **Save and open in StrapWorks** then goes back there with the new skull and brain.

Opens http://localhost:8770. The first time, macOS may ask whether it may read the folder with your scans.

## Steps

1. **Scans.** Choose a folder. It lists the CT and MRI scans in it (DICOM, also NRRD and NIfTI), the finest first. Pick one of each, or only a CT.
2. **Skull.** Set the bone threshold; the slices follow at once. The largest connected piece is kept, closed hollows and narrow gaps are filled. Add or erase with a brush in the slices.
3. **Cut.** Draw a line in a slice or in the 3D view: the skull is cut straight along your line of sight. Adjust it with the arrows and rings in 3D, or drag its line in a slice; **Other side** swaps what goes. Nothing is computed until you press **Make cut**, which then shows the half to keep and the half to remove. It also takes off the lower jaw, all loose pieces, and everything inside the skull: the braincase is emptied, and spongy bone and sinuses become solid, so that only the surface needs triangles. Both can be switched off.
4. **Brain.** The MRI is lined up with the CT, then the brain is taken out of the braincase with its folds. Check the blue bone outline on the MRI. If it is off, move the MRI by hand and press **Line up from here**. **Resolution** sets how well the folds are told apart; correct the rest with the brush.
5. **Save.** Writes `input/skull/<name>.stl` and `input/brain/<name>.stl` in the StrapWorks folder, in the same coordinates, where StrapWorks lists them. It never replaces a file. **Standing on cut** turns both so that the cut is the flat underside and the head points up; otherwise they keep the scanner's coordinates. How they were made, with the matrix from the scanner to the files, is noted in `saved/<name>.json`.

In the slices: click to move the crosshair, scroll for other slices, pinch to zoom, double-click to fit.

## Good to know

- The brain needs a T1-weighted MRI, where fluid is dark and brain is bright.
- The MRI is lined up using the braincase, not the jaw and neck, which lie differently in every scan. Always check the result by eye.
- The 3D view shows a coarser skull. The saved one is made from the full scan, then reduced to the number of triangles you set.
- The lower jaw is found by the gap between clenched teeth. If the teeth are not found, the app says so; then cut the jaw off or erase it with the brush.

## Tests

```bash
npm test
```
