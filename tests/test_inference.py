import base64
from unittest.mock import patch

import numpy as np
import cv2
from server.inference import decode_frame, detect_bodies, extract_metadata, nms_filter


def _make_test_frame(w=640, h=480):
    frame = np.zeros((h, w, 3), dtype=np.uint8)
    cv2.rectangle(frame, (100, 100), (300, 200), (0, 0, 255), -1)
    return frame


def test_decode_frame_from_base64():
    frame = _make_test_frame()
    _, buf = cv2.imencode(".jpg", frame)
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    decoded = decode_frame(b64)
    assert decoded.shape[0] == 480
    assert decoded.shape[1] == 640
    assert decoded.shape[2] == 3


def test_decode_frame_with_data_uri():
    frame = _make_test_frame()
    _, buf = cv2.imencode(".jpg", frame)
    b64 = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")
    decoded = decode_frame(b64)
    assert decoded.shape[0] == 480


def _pred(class_name, confidence, x1, y1, x2, y2):
    return {
        "class": class_name,
        "confidence": confidence,
        "x1": x1, "y1": y1, "x2": x2, "y2": y2,
        "cx": (x1 + x2) / 2, "cy": (y1 + y2) / 2,
        "w": x2 - x1, "h": y2 - y1,
    }


def test_detect_bodies_returns_list():
    fake_preds = [
        {"class": "resistor body", "confidence": 0.95,
         "x1": 90, "y1": 90, "x2": 150, "y2": 150, "cx": 120, "cy": 120,
         "w": 60, "h": 60},
    ]
    with patch("server.inference.infer.infer", return_value=fake_preds) as mocked:
        frame = np.zeros((10, 10, 3), dtype=np.uint8)
        result = detect_bodies(frame)

    mocked.assert_called_once()
    assert result == [
        {"class": "resistor body", "confidence": 0.95,
         "x1": 90, "y1": 90, "x2": 150, "y2": 150, "cx": 120, "cy": 120},
    ]


def test_nms_filter_suppresses_overlapping_boxes():
    high_conf = _pred("red resistor band", 0.9, 100, 100, 140, 140)
    overlapping_low_conf = _pred("red resistor band", 0.5, 105, 105, 145, 145)
    separate = _pred("blue resistor band", 0.7, 300, 300, 340, 340)

    kept = nms_filter([high_conf, overlapping_low_conf, separate])

    assert len(kept) == 2
    assert high_conf in kept
    assert separate in kept
    assert overlapping_low_conf not in kept


def test_nms_filter_caps_results_at_max_bands():
    # Five non-overlapping boxes with distinct confidences; nms_filter should
    # keep only the top MAX_BANDS (4) by confidence.
    preds = [
        _pred("black resistor band", 0.10, 0, 0, 10, 10),
        _pred("brown resistor band", 0.90, 20, 0, 30, 10),
        _pred("red resistor band", 0.80, 40, 0, 50, 10),
        _pred("orange resistor band", 0.70, 60, 0, 70, 10),
        _pred("yellow resistor band", 0.60, 80, 0, 90, 10),
    ]

    kept = nms_filter(preds)

    assert len(kept) == 4
    kept_confidences = sorted((p["confidence"] for p in kept), reverse=True)
    assert kept_confidences == [0.90, 0.80, 0.70, 0.60]


def test_extract_metadata_filters_spatially_dedupes_and_falls_back_to_reversed_order():
    body = {
        "class": "resistor body", "confidence": 0.95,
        "x1": 90, "y1": 90, "x2": 150, "y2": 150, "cx": 120, "cy": 120,
    }

    # In cx order the raw band colors are brown, black, white, gold.
    # decode_bands fails on this order because "white" is not a valid
    # multiplier color (and has no confusion substitute), so extract_metadata
    # must fall back to the reversed order, where correct_bands maps the
    # leading "gold" -> "yellow" (a valid digit) and decoding succeeds.
    band_preds = [
        _pred("brown resistor band", 0.9, 100, 115, 110, 125),   # cx=105
        _pred("black resistor band", 0.9, 110, 115, 120, 125),   # cx=115
        _pred("white resistor band", 0.9, 120, 115, 130, 125),   # cx=125
        _pred("gold resistor band", 0.9, 130, 115, 140, 125),    # cx=135
        # Overlapping, lower-confidence duplicate of the "white" band -
        # should be suppressed by NMS.
        _pred("white resistor band", 0.3, 121, 115, 131, 125),   # cx=126
        # Far outside the body's bounding box (+ pad) - should be excluded
        # by the spatial filter entirely.
        _pred("green resistor band", 0.99, 490, 115, 510, 125),  # cx=500
    ]

    with patch("server.inference.infer.infer", return_value=band_preds) as mocked:
        results = extract_metadata(None, [body])

    mocked.assert_called_once()
    assert len(results) == 1
    result = results[0]
    assert result["x1"] == 90 and result["cy"] == 120  # original body fields preserved
    assert result["bands"] == ["yellow", "white", "black", "brown"]
    assert result["value"] == "49"


def test_correct_bands_yellow_to_gold_tolerance():
    from server.inference import correct_bands
    # brown-black-yellow-yellow: reversed [yellow,yellow,black,brown] has
    # 0 violations vs forward's 1, so reversal wins structurally (44 ohm).
    colors, was_reversed = correct_bands(["brown", "black", "yellow", "yellow"])
    assert colors == ["yellow", "yellow", "black", "brown"]
    assert was_reversed is True


def test_correct_bands_no_change_when_valid():
    from server.inference import correct_bands
    colors, was_reversed = correct_bands(["red", "red", "brown", "gold"])
    assert colors == ["red", "red", "brown", "gold"]
    assert was_reversed is False


def test_correct_bands_grey_to_silver_tolerance():
    from server.inference import correct_bands
    colors, was_reversed = correct_bands(["brown", "black", "red", "grey"])
    assert colors == ["brown", "black", "red", "grey"]
    assert was_reversed is False


def test_correct_bands_gold_to_yellow_multiplier():
    from server.inference import correct_bands
    # brown-black-gold-gold: gold IS a valid multiplier (0.1), no correction
    colors, was_reversed = correct_bands(["brown", "black", "gold", "gold"])
    assert colors == ["brown", "black", "gold", "gold"]
    assert was_reversed is False


def test_correct_bands_short_list_unchanged():
    from server.inference import correct_bands
    colors, was_reversed = correct_bands(["red", "red", "brown"])
    assert colors == ["red", "red", "brown"]
    assert was_reversed is False


def test_detect_and_infer_runs_parallel():
    from server.inference import detect_and_infer

    body_preds = [
        {"class": "resistor body", "confidence": 0.95,
         "x1": 90, "y1": 90, "x2": 150, "y2": 150, "cx": 120, "cy": 120,
         "w": 60, "h": 60},
    ]
    band_preds = [
        _pred("brown resistor band", 0.9, 100, 115, 110, 125),
        _pred("black resistor band", 0.9, 120, 115, 130, 125),
    ]

    call_count = {"n": 0}

    def mock_infer(frame, model, confidence):
        call_count["n"] += 1
        if "body" in model:
            return body_preds
        return band_preds

    with patch("server.inference.infer.infer", side_effect=mock_infer):
        frame = np.zeros((10, 10, 3), dtype=np.uint8)
        bodies, bands = detect_and_infer(frame)

    assert call_count["n"] == 2
    assert len(bodies) == 1
    assert bodies[0]["x1"] == 90
    assert len(bands) == 2


def test_full_infer_single_call():
    from server.inference import full_infer

    body_preds = [
        {"class": "resistor body", "confidence": 0.95,
         "x1": 90, "y1": 90, "x2": 150, "y2": 150, "cx": 120, "cy": 120,
         "w": 60, "h": 60},
    ]
    band_preds = [
        _pred("brown resistor band", 0.9, 100, 115, 110, 125),
        _pred("black resistor band", 0.9, 110, 115, 120, 125),
        _pred("red resistor band", 0.9, 120, 115, 130, 125),
        _pred("gold resistor band", 0.9, 130, 115, 140, 125),
    ]

    def mock_infer(frame, model, confidence):
        if "body" in model:
            return body_preds
        return band_preds

    with patch("server.inference.infer.infer", side_effect=mock_infer):
        frame = np.zeros((10, 10, 3), dtype=np.uint8)
        results = full_infer(frame)

    assert len(results) == 1
    assert results[0]["value"] == "1K"
    assert results[0]["bands"] == ["brown", "black", "red", "gold"]
    assert results[0]["x1"] == 90
