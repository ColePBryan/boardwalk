import base64
import re
import sys
import os
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import infer

BODY_MODEL = "bryans-workspace-jdkwb/component-body-4-yolo26n-t1"
BAND_MODEL = "resistor-band-color-jdshk/6"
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


def _count_violations(colors):
    """Count how many bands violate their position constraint."""
    if len(colors) != 4:
        return len(colors)
    constraints = [
        BAND_CONSTRAINTS["digit"],
        BAND_CONSTRAINTS["digit"],
        BAND_CONSTRAINTS["multiplier"],
        BAND_CONSTRAINTS["tolerance"],
    ]
    return sum(1 for c, valid in zip(colors, constraints) if c not in valid)


def _apply_substitutions(colors, confusions):
    """Fix individual band colors using known confusion pairs."""
    constraints = [
        BAND_CONSTRAINTS["digit"],
        BAND_CONSTRAINTS["digit"],
        BAND_CONSTRAINTS["multiplier"],
        BAND_CONSTRAINTS["tolerance"],
    ]
    corrected = list(colors)
    for i, (color, valid_set) in enumerate(zip(colors, constraints)):
        if color not in valid_set:
            sub = confusions.get(color)
            if sub and sub in valid_set:
                corrected[i] = sub
    return corrected


def correct_bands(colors, hints=None):
    """Fix misclassified band colors using structural constraints.

    For 4-band resistors: [digit, digit, multiplier, tolerance].
    First checks if reversing the order produces fewer constraint
    violations (e.g. gold-X-X-X → X-X-X-gold). Then applies known
    confusion substitutions on the better orientation.
    When violations are equal, tries both and picks whichever decodes.

    Returns (corrected_colors, was_reversed).
    """
    if len(colors) != 4:
        return colors, False

    confusions = (hints or {}).get("confusions", CONFUSIONS)

    fwd_violations = _count_violations(colors)
    rev = list(reversed(colors))
    rev_violations = _count_violations(rev)

    if rev_violations < fwd_violations:
        return _apply_substitutions(rev, confusions), True
    if fwd_violations < rev_violations:
        return _apply_substitutions(colors, confusions), False

    fwd_sub = _apply_substitutions(colors, confusions)
    if decode_bands(fwd_sub) is not None:
        return fwd_sub, False
    rev_sub = _apply_substitutions(rev, confusions)
    if decode_bands(rev_sub) is not None:
        return rev_sub, True
    return fwd_sub, False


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


def sort_bands_along_body(bands, body):
    """Sort band detections along the resistor body's long axis."""
    bw = body["x2"] - body["x1"]
    bh = body["y2"] - body["y1"]
    if bh > bw:
        bands.sort(key=lambda p: p["cy"])
    else:
        bands.sort(key=lambda p: p["cx"])
    return bands


def detect_bodies(frame):
    """Run body detection on a frame. Returns list of detection dicts."""
    preds = infer.infer(frame, BODY_MODEL, confidence=BODY_CONFIDENCE)
    return [
        {"class": p["class"], "confidence": p["confidence"],
         "x1": p["x1"], "y1": p["y1"], "x2": p["x2"], "y2": p["y2"],
         "cx": p["cx"], "cy": p["cy"]}
        for p in preds
    ]


def detect_and_infer(frame, hints=None):
    """Run body + band models in parallel, return (bodies, band_preds)."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        body_future = pool.submit(infer.infer, frame, BODY_MODEL, BODY_CONFIDENCE)
        band_future = pool.submit(infer.infer, frame, BAND_MODEL, BAND_CONFIDENCE)
        bodies = body_future.result()
        band_preds = band_future.result()
    body_dicts = [
        {"class": p["class"], "confidence": p["confidence"],
         "x1": p["x1"], "y1": p["y1"], "x2": p["x2"], "y2": p["y2"],
         "cx": p["cx"], "cy": p["cy"]}
        for p in bodies
    ]
    return body_dicts, band_preds


LED_CLASS_PATTERN = re.compile(r"^(\w+)\s+led\s+body$", re.IGNORECASE)
BUTTON_CLASS_PATTERN = re.compile(r"^(\w+)\s+button$", re.IGNORECASE)


def parse_body_class(class_name):
    m = LED_CLASS_PATTERN.match(class_name)
    if m:
        return "led", m.group(1).lower()
    m = BUTTON_CLASS_PATTERN.match(class_name)
    if m:
        return "button", m.group(1).lower()
    return "resistor", None


def _full_infer_two_model(frame, hints=None):
    """Single-call: detect bodies + classify bands in parallel, return assembled results."""
    bodies, band_preds = detect_and_infer(frame, hints)
    results = []
    for body in bodies:
        comp_type, led_color = parse_body_class(body["class"])

        if comp_type in ("led", "button"):
            results.append({**body, "comp_type": comp_type, "value": led_color, "bands": []})
            continue

        x1, y1, x2, y2 = body["x1"], body["y1"], body["x2"], body["y2"]
        filtered = [
            p for p in band_preds
            if (x1 - BAND_PAD) <= p["cx"] <= (x2 + BAND_PAD)
            and (y1 - BAND_PAD) <= p["cy"] <= (y2 + BAND_PAD)
        ]
        filtered = nms_filter(filtered)
        filtered = sort_bands_along_body(filtered, body)
        colors = [strip_band_suffix(p["class"]) for p in filtered]
        colors, was_reversed = correct_bands(colors, hints)
        if was_reversed:
            filtered = list(reversed(filtered))
        value = decode_bands(colors)
        results.append({**body, "comp_type": "resistor", "value": value, "bands": colors})
    return results


def full_infer(frame, hints=None):
    """Single-call inference. Uses the server-side Roboflow workflow when
    THROUGHLINE_WORKFLOW=1, falling back to the parallel two-model path."""
    if os.environ.get("THROUGHLINE_WORKFLOW") == "1":
        try:
            from server.workflow import workflow_full_infer
            return workflow_full_infer(frame)
        except Exception as exc:  # noqa: BLE001 - any failure falls back
            print(f"workflow inference failed, falling back: {exc}")
    return _full_infer_two_model(frame, hints)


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
        filtered = sort_bands_along_body(filtered, body)
        colors = [strip_band_suffix(p["class"]) for p in filtered]

        colors, was_reversed = correct_bands(colors, hints)
        if was_reversed:
            filtered = list(reversed(filtered))
        value = decode_bands(colors)

        results.append({
            **body,
            "value": value,
            "bands": colors,
        })
    return results
