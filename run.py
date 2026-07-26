"""Capture a live frame, crop to the board, run detection, save annotated output.

  python run.py                 # default model
  python run.py --compare       # all candidate models against the same frame
  python run.py --image f.png   # skip the camera, use a saved image
"""

import argparse
import os
import sys

import cv2

import capture
import draw
import infer
import roi as roi_mod

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")


def get_frame(args):
    """Return (frame, source_label) from either a file or the live camera."""
    if args.image:
        frame = cv2.imread(args.image)
        if frame is None:
            raise capture.CaptureError(f"Could not read image: {args.image}")
        return frame, args.image

    url = capture.SUB_RTSP if args.sub else args.url
    frame = capture.grab_frame(url)
    return frame, url


def run_model(cropped, name, model_id, confidence, save=True):
    """Infer with one model. Returns (predictions, error_message)."""
    try:
        preds = infer.infer(cropped, model_id, confidence=confidence)
    except infer.InferError as e:
        return None, str(e)

    if save:
        annotated = draw.annotate(cropped, preds, title=f"{name} ({model_id})")
        path = os.path.join(OUT_DIR, f"annotated_{name}.jpg")
        cv2.imwrite(path, annotated)
    return preds, None


def report(name, model_id, preds, err, confidence):
    print(f"\n--- {name}  [{model_id}]")
    if err:
        print(f"    FAILED: {err}")
        return
    if not preds:
        print(f"    no detections at confidence >= {confidence}")
        return
    for p in preds:
        print(
            f"    {p['class']:<12} {p['confidence']:.3f}  "
            f"box=({p['x1']},{p['y1']})-({p['x2']},{p['y2']})"
        )


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--compare", action="store_true",
                    help="run every candidate model on the same frame")
    ap.add_argument("--model", default=None, help="explicit model id, e.g. foo/2")
    ap.add_argument("--image", default=None, help="use a saved image instead of the camera")
    ap.add_argument("--url", default=capture.DEFAULT_RTSP)
    ap.add_argument("--sub", action="store_true", help="use the low-res sub stream")
    ap.add_argument("--confidence", type=float, default=0.30)
    ap.add_argument("--no-roi", action="store_true", help="ignore roi.json, use full frame")
    args = ap.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)

    try:
        frame, source = get_frame(args)
    except capture.CaptureError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1

    fh, fw = frame.shape[:2]
    cv2.imwrite(os.path.join(OUT_DIR, "frame.png"), frame)
    print(f"Frame {fw}x{fh} from {source}")

    region = None if args.no_roi else roi_mod.load_roi()
    cropped = roi_mod.crop(frame, region)
    ch, cw = cropped.shape[:2]
    if region is None:
        print(f"ROI: full frame ({cw}x{ch})")
        if fw > 1600:
            print("  NOTE: no ROI set. A resistor in a frame this wide will be a few")
            print("  pixels after the model's 640x640 downscale. If nothing detects,")
            print("  set a crop:  python roi.py --pick")
    else:
        print(f"ROI: {region} -> {cw}x{ch}")
    cv2.imwrite(os.path.join(OUT_DIR, "cropped.png"), cropped)

    if args.model:
        targets = [("custom", args.model)]
    elif args.compare:
        targets = list(infer.MODELS.items())
    else:
        name = next(iter(infer.MODELS))
        targets = [(name, infer.MODELS[name])]

    any_hit = False
    failures = 0
    for name, model_id in targets:
        preds, err = run_model(cropped, name, model_id, args.confidence)
        report(name, model_id, preds, err, args.confidence)
        if err:
            failures += 1
        elif preds:
            any_hit = True

    print(f"\nAnnotated output in {OUT_DIR}/")
    if failures == len(targets):
        return 1
    if not any_hit:
        print("Nothing detected by any model. Next: lower --confidence, set an ROI,")
        print("or accept that these stock models don't transfer and train our own.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
