# StrapWorks

Design titanium implants that conform to a skull, from a CT scan (STL). Place headposts, recording chambers and pedestal bases, and connect them with straps into one part. Runs locally in the browser. Exports STEP for machining and STL for 3D printing.

## Work in progress

- Adjustable height of headposts, chambers and pedestal bases
- Import your own hardware (STEP), including your own post
- Draw wires on the skull
- Punch craniotomies through the skull, on or off for each one
- Click the front or side view again to see the back or the other side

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

Opens http://localhost:8765. Load your skull with the skull button on the left, or put it in `reference/` to have it listed. Files are saved to `output/`.

## What you can customize

- **Headposts, chambers and pedestal bases:** any mix; position, tilt, turn, straps of their own
- **Their straps:** number, angle, screw holes, gap before the first hole, between holes and before the last
- **Free-standing straps:** straight, anywhere on the skull; position, angle, screw holes, spacing. They join whatever they overlap
- **Craniotomies and arrays:** circles and squares marked on the skull; size, turn. Only marks, nothing is checked against them
- **Dimensions:** strap thickness and width, headpost base diameter and height, fillet where straps meet components
- **Screws:** hole diameter, countersink diameter and angle, screwdriver diameter. Defaults suit Synthes 2.7 mm cortex screws
- **Fit:** clearance to bone, minimum bone thickness, how tight a valley to span

The headpost's shape is fixed; it is defined in `backend/post.py`.

## License

[MIT](LICENSE)
