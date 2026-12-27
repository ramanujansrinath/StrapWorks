# StrapWorks

Design titanium headposts, recording chambers and pedestal bases that conform to a skull, from a CT scan (STL). Runs locally in the browser. Exports STEP for machining and STL for 3D printing.

## Work in progress

A modular version is in development:

- Swap the post for your own
- Draw wires on the skull
- Import other custom hardware (STEP files only)

Known issue: designs with free-standing straps cannot be exported yet, neither as STEP nor as STL. Saving keeps them in the design file.

Place posts, chambers, pedestal holders and custom hardware, then connect them with straps into one customized mount.

## Install

Needs Python 3.11+ and Node.js. macOS or Linux.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm install
```

## Launch

```bash
npm start
```

Opens http://localhost:8765. Load your skull with the folder button on the left, or put it in `reference/` to have it listed. Files are saved to `output/`.

## What you can customize

- **Headposts, chambers and pedestal bases:** number, position, tilt, turn, straps of their own
- **Straps:** number, angle, screw holes per strap, gap before the first hole, between holes and before the last, thickness, width
- **Free-standing straps:** straight, anywhere on the skull; position, angle, number of screw holes, spacing
- **Craniotomies and arrays:** circles and squares marked on the skull, size, turn; only marks, nothing is checked against them
- **Headpost base:** diameter, height, fillet
- **Screws:** hole diameter, countersink diameter and angle, screwdriver diameter. Defaults suit Synthes 2.7 mm cortex screws
- **Fit:** clearance to bone, minimum bone thickness, how tight a valley to span

The headpost's shape is fixed; it is defined in `backend/post.py`.

## License

[MIT](LICENSE)
