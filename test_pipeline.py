"""Unit tests for the logic that can be wrong silently. No network, no camera."""

import numpy as np
import pytest

import draw
import infer
import roi as roi_mod


def frame(w=100, h=80):
    return np.zeros((h, w, 3), dtype=np.uint8)


class TestCrop:
    def test_none_roi_returns_full_frame(self):
        f = frame()
        assert roi_mod.crop(f, None).shape == f.shape

    def test_basic_crop(self):
        out = roi_mod.crop(frame(), [10, 20, 30, 40])
        assert out.shape[:2] == (40, 30)

    def test_clamps_when_box_runs_past_the_edge(self):
        # 90 + 50 = 140 > 100 wide, so width clamps to 10.
        out = roi_mod.crop(frame(w=100, h=80), [90, 70, 50, 50])
        assert out.shape[:2] == (10, 10)

    def test_negative_origin_clamps_to_zero(self):
        out = roi_mod.crop(frame(), [-20, -20, 50, 50])
        assert out.shape[:2] == (30, 30)

    def test_box_entirely_outside_frame_raises(self):
        with pytest.raises(ValueError):
            roi_mod.crop(frame(), [500, 500, 10, 10])


class TestParsePredictions:
    def test_empty(self):
        assert infer.parse_predictions({"predictions": []}) == []

    def test_missing_key(self):
        assert infer.parse_predictions({}) == []

    def test_null_predictions(self):
        assert infer.parse_predictions({"predictions": None}) == []

    def test_center_box_converts_to_corners(self):
        preds = infer.parse_predictions(
            {"predictions": [{"x": 100, "y": 50, "width": 40, "height": 20,
                              "class": "RESISTOR", "confidence": 0.9}]}
        )
        p = preds[0]
        assert (p["x1"], p["y1"], p["x2"], p["y2"]) == (80, 40, 120, 60)
        assert p["class"] == "RESISTOR"

    def test_odd_dimensions_round_consistently(self):
        # width 25 -> half is 12.5; corners must still span the full width.
        p = infer.parse_predictions(
            {"predictions": [{"x": 100, "y": 100, "width": 25, "height": 25,
                              "class": "r", "confidence": 0.5}]}
        )[0]
        assert p["x2"] - p["x1"] == 25
        assert p["y2"] - p["y1"] == 25

    def test_sorted_by_confidence_descending(self):
        payload = {"predictions": [
            {"x": 1, "y": 1, "width": 2, "height": 2, "class": "a", "confidence": 0.2},
            {"x": 1, "y": 1, "width": 2, "height": 2, "class": "b", "confidence": 0.8},
        ]}
        assert [p["class"] for p in infer.parse_predictions(payload)] == ["b", "a"]

    def test_missing_confidence_defaults_to_zero(self):
        p = infer.parse_predictions(
            {"predictions": [{"x": 1, "y": 1, "width": 2, "height": 2}]}
        )[0]
        assert p["confidence"] == 0.0
        assert p["class"] == "?"


class TestAnnotate:
    def test_does_not_mutate_input(self):
        f = frame()
        before = f.copy()
        draw.annotate(f, [{"class": "RESISTOR", "confidence": 0.9,
                           "x1": 10, "y1": 10, "x2": 40, "y2": 30}])
        assert np.array_equal(f, before)

    def test_draws_something(self):
        out = draw.annotate(frame(), [{"class": "RESISTOR", "confidence": 0.9,
                                       "x1": 10, "y1": 10, "x2": 40, "y2": 30}])
        assert out.any(), "expected non-black pixels after drawing a box"

    def test_box_at_top_edge_still_renders(self):
        # Label would run off the top; it must flip inside the box, not crash.
        out = draw.annotate(frame(), [{"class": "LED", "confidence": 0.5,
                                       "x1": 5, "y1": 0, "x2": 40, "y2": 25}])
        assert out.any()

    def test_no_predictions_returns_equivalent_frame(self):
        f = frame()
        assert np.array_equal(draw.annotate(f, []), f)


class TestRoiRoundTrip:
    def test_save_and_load(self, tmp_path):
        p = tmp_path / "roi.json"
        roi_mod.save_roi([1, 2, 3, 4], path=str(p))
        assert roi_mod.load_roi(str(p)) == [1, 2, 3, 4]

    def test_null_round_trip(self, tmp_path):
        p = tmp_path / "roi.json"
        roi_mod.save_roi(None, path=str(p))
        assert roi_mod.load_roi(str(p)) is None

    def test_missing_file_is_full_frame(self, tmp_path):
        assert roi_mod.load_roi(str(tmp_path / "nope.json")) is None

    def test_malformed_roi_raises(self, tmp_path):
        p = tmp_path / "roi.json"
        p.write_text('{"roi": [1, 2]}')
        with pytest.raises(ValueError):
            roi_mod.load_roi(str(p))
