"""Roboflow Workflow inference path: one round-trip to the Jetson runs
body detection -> dynamic crop -> band classification server-side."""
import base64
import json
import os
from pathlib import Path

import cv2
import requests

from server.inference import (
    correct_bands,
    decode_bands,
    nms_filter,
    sort_bands_along_body,
    strip_band_suffix,
)

ROOT = Path(__file__).resolve().parent.parent
SPEC_PATH = ROOT / "config" / "workflows" / "resistor-full.json"
BAND_PAD = 20


def _spec():
    with open(SPEC_PATH) as f:
        return json.load(f)


def _norm_pred(p):
    """Normalize a workflow prediction (center x/y/width/height) to corner form."""
    x, y, w, h = p["x"], p["y"], p["width"], p["height"]
    return {
        "class": p["class"],
        "confidence": p["confidence"],
        "x1": x - w / 2, "y1": y - h / 2,
        "x2": x + w / 2, "y2": y + h / 2,
        "cx": x, "cy": y,
    }


def assemble_workflow_results(bodies, band_groups):
    """bodies: corner-form body dicts. band_groups: per-body lists of
    corner-form band dicts in crop-local coordinates. Returns full_infer shape."""
    results = []
    for i, body in enumerate(bodies):
        bands = band_groups[i] if i < len(band_groups) else []
        # Crop-local coordinates: the crop IS the body box, so sort along
        # the crop's own long axis.
        crop = {"x1": 0, "y1": 0,
                "x2": body["x2"] - body["x1"],
                "y2": body["y2"] - body["y1"]}
        filtered = nms_filter(list(bands))
        filtered = sort_bands_along_body(filtered, crop)
        colors = [strip_band_suffix(p["class"]) for p in filtered]
        colors, _was_reversed = correct_bands(colors)
        value = decode_bands(colors)
        results.append({**body, "value": value, "bands": colors})
    return results


def workflow_full_infer(frame):
    """Run the resistor workflow on a BGR frame. Raises on any failure so the
    caller can fall back to the two-model path."""
    url = os.environ["INFERENCE_URL"].rstrip("/") + "/workflows/run"
    api_key = os.environ.get("ROBOFLOW_API_KEY", "")
    ok, buf = cv2.imencode(".jpg", frame)
    if not ok:
        raise ValueError("could not encode frame")
    payload = {
        "specification": _spec(),
        "api_key": api_key,
        "inputs": {
            "image": {"type": "base64", "value": base64.b64encode(buf).decode("ascii")},
        },
    }
    resp = requests.post(url, json=payload, timeout=10)
    resp.raise_for_status()
    outputs = resp.json()["outputs"][0]

    bodies = [_norm_pred(p) for p in outputs["bodies"]["predictions"]]
    band_groups = [
        [_norm_pred(p) for p in group["predictions"]]
        for group in outputs.get("bands", [])
    ]
    return assemble_workflow_results(bodies, band_groups)
