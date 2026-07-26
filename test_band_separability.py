"""Tests for the Gate A separability tool. Pure logic, no camera, no network."""

import sys
import os

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "tools"))

import band_separability as bs


def solid(bgr, w=60, h=20):
    img = np.zeros((h, w, 3), dtype=np.uint8)
    img[:, :] = bgr
    return img


class TestColorProfile:
    def test_length_is_columns_times_three_lab_channels(self):
        assert bs.color_profile(solid((10, 20, 30))).shape == (bs.PROFILE_COLUMNS * 3,)

    def test_distinct_colors_give_distinct_profiles(self):
        red = bs.color_profile(solid((0, 0, 255)))
        blue = bs.color_profile(solid((255, 0, 0)))
        assert np.linalg.norm(red - blue) > 10

    def test_orientation_normalized(self):
        # A vertical crop must reduce to the same profile as its horizontal twin,
        # so a resistor seated sideways compares against one seated lengthwise.
        horizontal = solid((40, 80, 160), w=60, h=20)
        vertical = np.rot90(horizontal).copy()
        assert np.allclose(
            bs.color_profile(horizontal), bs.color_profile(vertical), atol=2.0
        )

    def test_empty_image_raises(self):
        with pytest.raises(ValueError):
            bs.color_profile(np.zeros((0, 0, 3), dtype=np.uint8))


class TestNearestCentroidLoo:
    def test_separable_classes_score_perfectly(self):
        feats = [[0.0, 0.0], [0.1, 0.1], [0.0, 0.1], [9.0, 9.0], [9.1, 9.1], [9.0, 9.1]]
        labels = ["a"] * 3 + ["b"] * 3
        acc, preds = bs.nearest_centroid_loo(feats, labels)
        assert acc == 1.0
        assert preds == labels

    def test_identical_classes_score_poorly(self):
        feats = [[1.0, 1.0]] * 6
        labels = ["a"] * 3 + ["b"] * 3
        acc, _ = bs.nearest_centroid_loo(feats, labels)
        # With identical features the held-out point is equidistant, so it cannot
        # do better than chance. The point of the test is that it does NOT report
        # a passing score on unseparable data.
        assert acc < bs.REDUCED_THRESHOLD

    def test_empty_input(self):
        assert bs.nearest_centroid_loo([], []) == (0.0, [])

    def test_singleton_class_does_not_crash(self):
        # Leaving out the only member of a class removes that centroid entirely.
        feats = [[0.0], [0.1], [9.0]]
        labels = ["a", "a", "b"]
        acc, preds = bs.nearest_centroid_loo(feats, labels)
        assert len(preds) == 3
        assert 0.0 <= acc <= 1.0


class TestConfusionMatrix:
    def test_perfect_predictions_are_diagonal(self):
        names = ["a", "b"]
        m = bs.confusion_matrix(["a", "b"], ["a", "b"], names)
        assert m[("a", "a")] == 1 and m[("b", "b")] == 1
        assert m[("a", "b")] == 0 and m[("b", "a")] == 0

    def test_counts_off_diagonal_errors(self):
        m = bs.confusion_matrix(["a", "a"], ["b", "b"], ["a", "b"])
        assert m[("a", "b")] == 2
        assert m[("a", "a")] == 0

    def test_every_cell_present_even_when_unused(self):
        m = bs.confusion_matrix(["a"], ["a"], ["a", "b", "c"])
        assert len(m) == 9

    def test_format_includes_all_class_names(self):
        text = bs.format_confusion(["a"], ["a"], ["a", "b"])
        assert "a" in text and "b" in text


class TestVerdict:
    def test_high_accuracy_is_go(self):
        assert bs.verdict(0.95, 3)[0] == "GO"

    def test_boundary_is_inclusive(self):
        assert bs.verdict(bs.GO_THRESHOLD, 3)[0] == "GO"
        assert bs.verdict(bs.REDUCED_THRESHOLD, 3)[0] == "GO, REDUCED"

    def test_middle_accuracy_reduces_scope(self):
        assert bs.verdict(0.80, 3)[0] == "GO, REDUCED"

    def test_low_accuracy_is_no_go(self):
        label, guidance = bs.verdict(0.5, 3)
        assert label == "NO-GO on values"
        # The guidance must point at optics, not at the model -- that is the
        # whole reason this experiment runs before any training.
        assert "optics" in guidance.lower()


class TestLoadClassDirs:
    def test_finds_class_subdirectories(self, tmp_path):
        for cls in ["resistor_1k", "resistor_10k"]:
            d = tmp_path / cls
            d.mkdir()
            import cv2
            cv2.imwrite(str(d / "a.jpg"), solid((10, 10, 10)))
        found = bs.load_class_dirs(str(tmp_path))
        assert sorted(found) == ["resistor_10k", "resistor_1k"]

    def test_ignores_empty_and_non_image_dirs(self, tmp_path):
        (tmp_path / "empty_dir").mkdir()
        (tmp_path / "notes.txt").write_text("hi")
        assert bs.load_class_dirs(str(tmp_path)) == {}

    def test_missing_root_exits(self):
        with pytest.raises(SystemExit):
            bs.load_class_dirs("/nonexistent/path/xyz")
