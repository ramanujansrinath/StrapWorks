# StrapWorks

Design titanium implants that conform to a skull, from a CT scan (STL). Place headposts, recording chambers and pedestal bases, and connect them with straps into one part. Runs locally in the browser. Exports STEP for machining and STL for 3D printing.

## Work in progress

- Import your own hardware (STEP), including your own post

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

Opens http://localhost:8765. Files are saved to `output/`.

The skull button on the left opens a skull and, if you have one, its brain. Everything in `input/skull/` and `input/brain/` is listed there; **Open skull STL…** and **Open brain STL…** open any other file. A brain must have the coordinates and units of its skull. One with the same file name as the skull opens along with it. It is never exported, but arrays rest on it: tick **See through the skull** to see it, or look through a craniotomy.

To make both from a CT and an MRI, press **Make from CT and MRI…** in the same panel. It starts [scan-prep](scan-prep/README.md), a separate app in this repository that needs installing once, in another tab. What you save there goes into `input/` and can be opened here with one click.

The app works out which way the head is lying. If it gets that wrong, set **Top of head** in the same panel. It turns the view only; exports keep the coordinates of the scan.

## What you can customize

- **Headposts, chambers and pedestal bases:** any mix; position, tilt, turn, height, straps of their own. Each chamber (8 to 40 mm) and pedestal base (3 to 12 mm) has its own height; its groove or screw holes stay in place as seen from the top
- **Two types of headpost:** choose under **Type** in its options. *Taper* is the usual one. *Dovetail* is a low one, 14 mm tall on a round base of 4 to 40 mm (11 mm to start with), which each has for itself and which is always 12.7 mm across. **Show on it** shows its cap, or the rod and fork that hold it. Drag the cap up to lift it off; drag the rod or the fork away from the post and the two come apart, the rod to the front and the fork to the back. Their screws are shown with **Show screws**.
- **Their straps:** number, angle, screw holes, gap before the first hole, between holes and before the last
- **Free-standing straps:** straight, anywhere on the skull; position, angle, screw holes, spacing. They join whatever they overlap
- **Craniotomies:** circles and squares marked on the skull; size, turn, drawn only or cut through. You get a warning for any metal on one, unless it is fully inside a chamber's opening. The warnings never stop an export. If the scan already has a craniotomy, draw one over it to have it checked too
- **Arrays:** a 1 mm base with electrodes; number along each side, spacing, electrode length, with or without corners, turn, and the side the wires leave from (only noted down). The size is worked out from these: 10 x 10 at 400 µm is 4 x 4 mm. Shown as an outline on the skull; inside a craniotomy that is cut through, as a 3D model. With a brain open it lies on the brain, straight in from its place on the skull and flat on the surface, bridging sulci; without one its top is 0.5 mm under the bone. You get a warning for any array that is not fully inside a craniotomy, has no brain under it, reaches under the bone beside the hole, or is in the space of another array on the brain
- **Chamber cap:** "Show cap" on a chamber shows a translucent lid over it (off by default), with holes for the four set screws that lock it in the groove; those are shown with **Show screws**. Drag it up to lift it off; the screws back out and go with it. It is never exported
- **Array pedestal:** "Show pedestal" on a pedestal base shows the one the arrays connect to (off by default). Height, flange and neck are the published ones for a 128-channel CerePort, the rest is estimated from a photo. The eight machine screws that hold it are shown with **Show screws** and go with it when it is lifted; their size (M1.6, 4 mm) is assumed. It is never exported. On top of it: the cap, or a CerePlex E, E256 or W headstage, at their published sizes (the screw wheels and the cap are estimates). Drag the pedestal, or what is on it, up to lift it off and down to put it back; drag the base to move everything
- **Wires:** drawn by hand. Click along the skull, double-click to finish; drag a dot to move it, or any other place on the wire to add one. Thickness, and a colour out of eight that stay apart for the colour-blind, or any other. The length is shown. You get a warning for a wire that runs under a strap or a headpost. Never exported
- **Safe area:** headposts, chambers, pedestal bases, straps, craniotomies and arrays stay on the top of the skull, all of them and not just their middle, where the bone slopes less than 72° and does not drop away within 3 mm. It is worked out for each skull; dragged, swung or stretched beyond it, they stop at its edge. **Show safe area** (button at the bottom right) shows it in green. Anything that reaches out of it in another way, such as by more holes in a strap, a larger craniotomy or in an older design, gets a warning. Wires can go anywhere. The limits are at the top of `src/area.js`
- **Show screws** (button at the bottom right): a blue model of the VOI screw, 7 mm long, in every strap hole, and the machine screws of array pedestals and the set screws in the caps of chambers. Right-click one in a strap to remove it, or an empty hole to put it back. This only changes the picture and the warnings about that screw: the hole stays in the design and in the exports
- **Dimensions:** strap thickness and width, headpost base diameter and height (the height is also in the options of a headpost, and shared by all taper ones; neither applies to dovetail headposts), fillet where straps meet components
- **Screws:** hole diameter, countersink diameter and angle, screwdriver diameter. Defaults suit VOI 2.7 mm titanium cortical screws with a 2.4 mm cruciform head (TI ST 270.07A, 270.08A)
- **Fit:** clearance to bone, minimum bone thickness, how tight a valley to span

The shapes of the headposts are fixed; they are defined in `backend/post.py` and `backend/dovetail.py`.

## License

[MIT](LICENSE)
