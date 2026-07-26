"""Run a cropped frame against a hosted Roboflow model.

No client-side resize or letterbox: the hosted endpoint applies the model
version's own preprocessing (stretch to 640x640). Transforming first would apply
two transforms and distort the aspect ratio the model was trained on.
"""

import base64
import os
import sys

import cv2
import requests

# Hosted (serverless) by default. Point INFERENCE_URL at http://localhost:9001
# to use a local `roboflow/roboflow-inference-server-cpu` container instead --
# same request shape, no credit spend.
SERVERLESS_URL = "https://serverless.roboflow.com"


def base_url():
    _load_env()
    return os.environ.get("INFERENCE_URL", SERVERLESS_URL).rstrip("/")

# Roboflow Universe candidates. Order matters: first is the default.
MODELS = {
    "electronic-circuits": "electronic-circuits-g6nu4/2",
    "mvanother": "mvanother/4",
    "fyp-resistor": "resistor-thmhj/1",
}


class InferError(RuntimeError):
    pass


def _load_env():
    """Read .env next to this file, without adding a dependency."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


def api_key():
    _load_env()
    key = os.environ.get("ROBOFLOW_API_KEY", "").strip()
    if not key:
        raise InferError(
            "ROBOFLOW_API_KEY is not set.\n"
            "  Copy .env.example to .env and add your key from\n"
            "  https://app.roboflow.com/settings/api"
        )
    return key


def encode_jpeg(frame, quality=95):
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise InferError("Failed to JPEG-encode the frame")
    return base64.b64encode(buf.tobytes()).decode("ascii")


def parse_predictions(payload):
    """Normalize a Roboflow detect response into a list of dicts.

    Roboflow returns center-x/center-y/width/height; we also compute corners,
    since drawing needs them and getting the half-width wrong is an easy silent bug.
    """
    out = []
    for p in payload.get("predictions", []) or []:
        cx, cy = float(p["x"]), float(p["y"])
        w, h = float(p["width"]), float(p["height"])
        # Derive the far corner from the near one rather than rounding both
        # independently: Python's banker's rounding turns a 25px box centered on
        # a whole pixel into a 24px box (round(87.5)=88, round(112.5)=112).
        x1 = int(round(cx - w / 2))
        y1 = int(round(cy - h / 2))
        out.append(
            {
                "class": p.get("class", "?"),
                "confidence": float(p.get("confidence", 0.0)),
                "cx": cx,
                "cy": cy,
                "w": w,
                "h": h,
                "x1": x1,
                "y1": y1,
                "x2": x1 + int(round(w)),
                "y2": y1 + int(round(h)),
            }
        )
    out.sort(key=lambda d: d["confidence"], reverse=True)
    return out


def infer(frame, model_id, confidence=0.30, overlap=0.50, timeout=60):
    """Send frame to a hosted model. Returns a list of normalized predictions."""
    b64 = encode_jpeg(frame)
    try:
        resp = requests.post(
            f"{base_url()}/{model_id}",
            params={
                "api_key": api_key(),
                "confidence": confidence,
                "overlap": overlap,
            },
            data=b64,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            timeout=timeout,
        )
    except requests.RequestException as e:
        raise InferError(f"{model_id}: request failed: {e}") from e

    if resp.status_code == 404:
        raise InferError(f"{model_id}: not found (404). Check the model id/version.")
    if resp.status_code == 401:
        raise InferError(f"{model_id}: unauthorized (401). Check ROBOFLOW_API_KEY.")
    if resp.status_code == 402:
        raise InferError(
            f"{model_id}: out of serverless credits (402).\n"
            f"  Raise the cap at https://app.roboflow.com/settings/plan, or run\n"
            f"  inference locally and set INFERENCE_URL=http://localhost:9001"
        )
    if resp.status_code != 200:
        raise InferError(f"{model_id}: HTTP {resp.status_code}: {resp.text[:300]}")

    return parse_predictions(resp.json())


def main():
    import argparse

    ap = argparse.ArgumentParser(description="Infer on a saved image.")
    ap.add_argument("image", help="path to an image")
    ap.add_argument("--model", default=MODELS["electronic-circuits"])
    ap.add_argument("--confidence", type=float, default=0.30)
    args = ap.parse_args()

    frame = cv2.imread(args.image)
    if frame is None:
        print(f"ERROR: could not read {args.image}", file=sys.stderr)
        return 1
    try:
        preds = infer(frame, args.model, confidence=args.confidence)
    except InferError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1

    if not preds:
        print(f"No detections at confidence >= {args.confidence}. Try lowering it.")
    for p in preds:
        print(f"  {p['class']:<12} {p['confidence']:.3f}  box=({p['x1']},{p['y1']})-({p['x2']},{p['y2']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
