# StrapWorks

Design a titanium headpost that conforms to a skull, from a CT scan (STL). Runs locally in the browser. Exports STEP for machining and STL for 3D printing.

## Work in progress

A modular version is in development:

- Swap the post for your own
- Add several posts, for example for a 3-point head holding system
- Add straps one by one
- Import other custom hardware (STEP files only)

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

Opens http://localhost:8765. Load your skull with **Open STL…**, or put it in `reference/` to have it listed. Files are saved to `output/`.

## What you can customize

- **Post:** position, tilt, turn
- **Feet:** number, angle, screw holes per foot, gap before the first hole, between holes and before the last
- **Chambers and pedestal bases:** number, position, tilt, turn, feet of their own
- **Keep-outs:** circles and squares, size, turn, margin
- **Hub:** diameter, height, fillet
- **Foot:** thickness, width
- **Screws:** hole diameter, countersink diameter and angle, screwdriver diameter. Defaults suit Synthes 2.7 mm cortex screws
- **Fit:** clearance to bone, minimum bone thickness, how tight a valley to span

The post shape is fixed; it is defined in `backend/post.py`.

## License

[MIT](LICENSE)
