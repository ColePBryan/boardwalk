import base64
import sys
import os

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import infer

BODY_MODEL = "resistor-body/1"
BAND_MODEL = "resistor-band-color-jdshk/2"
BODY_CONFIDENCE = 0.30
BAND_CONFIDENCE = 0.25
NMS_IOU_THRESHOLD = 0.4
MAX_BANDS = 4
BAND_PAD = 20


def decode_frame(b64_string):
    if b64_string.startswith("data:"):
        b64_string = b64_string.split(",", 1)[1]
    raw = base64.b64decode(b64_string)
    arr = np.frombuffer(raw, dtype=np.uint8)
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


def nms_filter(preds):
    if len(preds) <= 1:
        return preds
    boxes = [[p["x1"], p["y1"], p["x2"] - p["x1"], p["y2"] - p["y1"]] for p in preds]
    confidences = [p["confidence"] for p in preds]
    indices = cv2.dnn.NMSBoxes(boxes, confidences, 0.0, NMS_IOU_THRESHOLD)
    if len(indices) == 0:
        return []
    kept = [preds[i] for i in indices.flatten()]
    if len(kept) > MAX_BANDS:
        kept.sort(key=lambda p: p["confidence"], reverse=True)
        kept = kept[:MAX_BANDS]
    return kept


def strip_band_suffix(class_name):
    return class_name.replace(" resistor stripe", "").replace(" resistor band", "").strip().lower()


COLOR_VALUES = {
    "black": 0, "brown": 1, "red": 2, "orange": 3, "yellow": 4,
    "green": 5, "blue": 6, "violet": 7, "grey": 8, "white": 9,
}
MULTIPLIERS = {
    "black": 1, "brown": 10, "red": 100, "orange": 1000, "yellow": 10000,
    "green": 100000, "blue": 1000000, "gold": 0.1, "silver": 0.01,
}


BAND_CONSTRAINTS = {
    "digit": {"black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white"},
    "multiplier": {"black", "brown", "red", "orange", "yellow", "green", "blue", "gold", "silver"},
    "tolerance": {"gold", "silver", "brown", "red", "green", "blue", "violet", "grey"},
}
CONFUSIONS = {
    "yellow": "gold", "gold": "yellow",
    "grey": "silver", "silver": "grey",
    "brown": "black", "black": "brown",
}


def correct_bands(colors, hints=None):
    """Try to fix misclassified band colors using structural constraints.

    For 4-band resistors: [digit, digit, multiplier, tolerance].
    If a color violates its position constraint and has a known confusion
    substitute that satisfies the constraint, swap it in.
    Returns the corrected color list (or original if no correction needed).
    """
    if len(colors) != 4:
        return colors

    confusions = (hints or {}).get("confusions", CONFUSIONS)
    constraints = [
        BAND_CONSTRAINTS.get((hints or {}).get("digit"), BAND_CONSTRAINTS["digit"]),
        BAND_CONSTRAINTS.get((hints or {}).get("digit"), BAND_CONSTRAINTS["digit"]),
        BAND_CONSTRAINTS.get((hints or {}).get("multiplier"), BAND_CONSTRAINTS["multiplier"]),
        BAND_CONSTRAINTS.get((hints or {}).get("tolerance"), BAND_CONSTRAINTS["tolerance"]),
    ]

    corrected = list(colors)
    for i, (color, valid_set) in enumerate(zip(colors, constraints)):
        if color not in valid_set:
            sub = confusions.get(color)
            if sub and sub in valid_set:
                corrected[i] = sub
    return corrected


def decode_bands(colors):
    if len(colors) == 4:
        d1 = COLOR_VALUES.get(colors[0])
        d2 = COLOR_VALUES.get(colors[1])
        mult = MULTIPLIERS.get(colors[2])
        if d1 is not None and d2 is not None and mult is not None:
            ohms = (d1 * 10 + d2) * mult
            return format_value(ohms)
    return None


def format_value(ohms):
    if ohms >= 1e6:
        return f"{ohms/1e6:g}M"
    if ohms >= 1e3:
        return f"{ohms/1e3:g}K"
    return f"{ohms:g}"


def detect_bodies(frame):
    """Run body detection on a frame. Returns list of detection dicts."""
    preds = infer.infer(frame, BODY_MODEL, confidence=BODY_CONFIDENCE)
    return [
        {"class": p["class"], "confidence": p["confidence"],
         "x1": p["x1"], "y1": p["y1"], "x2": p["x2"], "y2": p["y2"],
         "cx": p["cx"], "cy": p["cy"]}
        for p in preds
    ]


def extract_metadata(frame, bodies, hints=None):
    """Run band model once, assign bands to each body spatially.
    Applies structural correction to fix common model confusions."""
    band_preds = infer.infer(frame, BAND_MODEL, confidence=BAND_CONFIDENCE)
    results = []
    for body in bodies:
        x1, y1, x2, y2 = body["x1"], body["y1"], body["x2"], body["y2"]
        filtered = [
            p for p in band_preds
            if (x1 - BAND_PAD) <= p["cx"] <= (x2 + BAND_PAD)
            and (y1 - BAND_PAD) <= p["cy"] <= (y2 + BAND_PAD)
        ]
        filtered = nms_filter(filtered)
        filtered.sort(key=lambda p: p["cx"])
        colors = [strip_band_suffix(p["class"]) for p in filtered]

        # Apply structural correction before decoding
        colors = correct_bands(colors, hints)
        value = decode_bands(colors)
        if value is None:
            rev = correct_bands(list(reversed(colors)), hints)
            value = decode_bands(rev)
            if value is not None:
                colors = rev

        results.append({
            **body,
            "value": value,
            "bands": colors,
        })
    return results
