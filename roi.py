"""Region-of-interest crop: load/save the board region, or pick it interactively.

The main stream is 2560x1920 and hosted models infer at 640x640. A through-hole
resistor in a full frame is ~10px after downscale, which nothing will detect.
Cropping to the board first is what makes detection possible.
"""

import argparse
import json
import os
import sys

import cv2

ROI_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "roi.json")


def load_roi(path=ROI_PATH):
    """Return [x, y, w, h] or None for the full frame."""
    if not os.path.exists(path):
        return None
    with open(path) as f:
        data = json.load(f)
    roi = data.get("roi")
    if roi is None:
        return None
    if len(roi) != 4:
        raise ValueError(f"roi in {path} must be [x, y, w, h], got {roi!r}")
    return [int(v) for v in roi]


def save_roi(roi, path=ROI_PATH):
    payload = {
        "roi": list(roi) if roi is not None else None,
        "_comment": (
            "roi is [x, y, w, h] in pixels of the full frame, or null for the "
            "whole frame. Set it with: python roi.py --pick"
        ),
    }
    with open(path, "w") as f:
        json.dump(payload, f, indent=2)
        f.write("\n")


def crop(frame, roi):
    """Crop frame to roi, clamped to the frame bounds. None roi returns the frame."""
    if roi is None:
        return frame
    h, w = frame.shape[:2]
    x, y, rw, rh = roi

    # Clamp rather than raise: a slightly out-of-bounds box from a hand-drawn
    # selection or a resolution change should degrade gracefully.
    x0 = max(0, min(int(x), w))
    y0 = max(0, min(int(y), h))
    x1 = max(x0, min(int(x + rw), w))
    y1 = max(y0, min(int(y + rh), h))

    if x1 - x0 <= 0 or y1 - y0 <= 0:
        raise ValueError(f"ROI {roi} does not overlap the {w}x{h} frame")
    return frame[y0:y1, x0:x1]


def pick_roi(frame):
    """Open a window and let the user drag a box. Returns [x, y, w, h] or None."""
    h, w = frame.shape[:2]
    # Shrink to fit a screen; selectROI on a 2560x1920 window is unusable.
    scale = min(1.0, 1280 / w, 900 / h)
    disp = cv2.resize(frame, (int(w * scale), int(h * scale))) if scale < 1.0 else frame

    print("Drag a box around the practice board, then press ENTER or SPACE.")
    print("Press C to cancel.")
    box = cv2.selectROI("Select board region", disp, showCrosshair=True)
    cv2.destroyAllWindows()

    if box is None or box[2] == 0 or box[3] == 0:
        return None
    # Map back to full-frame coordinates.
    return [int(round(v / scale)) for v in box]


def main():
    ap = argparse.ArgumentParser(description="Configure the board ROI.")
    ap.add_argument("--pick", action="store_true", help="draw the ROI interactively")
    ap.add_argument("--frame", default="out/frame.png", help="frame to pick against")
    ap.add_argument("--clear", action="store_true", help="reset to full frame")
    args = ap.parse_args()

    if args.clear:
        save_roi(None)
        print("ROI cleared; using full frame.")
        return 0

    if args.pick:
        if not os.path.exists(args.frame):
            print(
                f"ERROR: no frame at {args.frame}. Run: python capture.py --save {args.frame}",
                file=sys.stderr,
            )
            return 1
        frame = cv2.imread(args.frame)
        roi = pick_roi(frame)
        if roi is None:
            print("Cancelled; ROI unchanged.")
            return 1
        save_roi(roi)
        print(f"Saved ROI {roi} -> {ROI_PATH}")
        return 0

    print(f"Current ROI: {load_roi()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
