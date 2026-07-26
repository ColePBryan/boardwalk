"""Gate A: can this camera and lighting separate resistor values by color band?

Tests the OPTICS, not the model. If a nearest-centroid classifier on CIELAB
color profiles cannot separate the values, no CNN will either -- the information
is not in the pixels. Runs in seconds, needs no labeling and no training.

Expected layout, one directory per class, crops tight on the resistor body:

    data/bands/
      resistor_220/   *.jpg
      resistor_1k/    *.jpg
      resistor_10k/   *.jpg

Usage:
    uv run tools/band_separability.py data/bands
    uv run tools/band_separability.py data/bands --montage out/bands.jpg
"""

import argparse
import os
import sys
from collections import Counter

import cv2
import numpy as np

# Resample every crop to this many columns along the body axis. Each column
# becomes a mean Lab sample, so the feature is a color profile down the resistor.
PROFILE_COLUMNS = 32
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".bmp")

# Decision thresholds from the plan's Gate A.
GO_THRESHOLD = 0.90
REDUCED_THRESHOLD = 0.70


def load_class_dirs(root):
    """Return {class_name: [image_path, ...]} for each subdirectory of root."""
    if not os.path.isdir(root):
        raise SystemExit(f"ERROR: {root} is not a directory")

    classes = {}
    for name in sorted(os.listdir(root)):
        d = os.path.join(root, name)
        if not os.path.isdir(d):
            continue
        paths = sorted(
            os.path.join(d, f)
            for f in os.listdir(d)
            if f.lower().endswith(IMAGE_EXTS)
        )
        if paths:
            classes[name] = paths
    return classes


def color_profile(img, columns=PROFILE_COLUMNS):
    """Reduce a resistor crop to a Lab color profile along its long axis.

    Orientation-normalized: a crop taller than it is wide is rotated so the body
    axis is horizontal, so a resistor seated vertically compares to one seated
    horizontally.
    """
    if img is None or img.size == 0:
        raise ValueError("empty image")

    h, w = img.shape[:2]
    if h > w:
        img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)

    # Lab because euclidean distance in it tracks perceived color difference far
    # better than BGR, which matters for brown/red/orange band confusion.
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(np.float32)
    resized = cv2.resize(lab, (columns, 8), interpolation=cv2.INTER_AREA)
    return resized.mean(axis=0).flatten()


def nearest_centroid_loo(features, labels):
    """Leave-one-out accuracy and predictions for a nearest-centroid classifier.

    Leave-one-out rather than a train/test split because these sets are tiny
    (~10 per class) and every sample is needed to estimate a centroid.
    """
    features = np.asarray(features, dtype=np.float32)
    labels = list(labels)
    n = len(labels)
    if n == 0:
        return 0.0, []

    predictions = []
    for i in range(n):
        centroids = {}
        for cls in set(labels):
            rows = [features[j] for j in range(n) if j != i and labels[j] == cls]
            if rows:
                centroids[cls] = np.mean(rows, axis=0)
        if not centroids:
            predictions.append(None)
            continue
        best = min(centroids, key=lambda c: np.linalg.norm(features[i] - centroids[c]))
        predictions.append(best)

    correct = sum(1 for i in range(n) if predictions[i] == labels[i])
    return correct / n, predictions


def confusion_matrix(labels, predictions, class_names):
    """Return {(true, predicted): count}."""
    counts = Counter(zip(labels, predictions))
    return {(t, p): counts.get((t, p), 0) for t in class_names for p in class_names}


def format_confusion(labels, predictions, class_names):
    matrix = confusion_matrix(labels, predictions, class_names)
    width = max(len(c) for c in class_names) + 2
    header = " " * width + "".join(c.rjust(width) for c in class_names)
    lines = ["", "Confusion matrix (rows = actual, columns = predicted):", header]
    for actual in class_names:
        row = actual.ljust(width)
        row += "".join(str(matrix[(actual, p)]).rjust(width) for p in class_names)
        lines.append(row)
    return "\n".join(lines)


def build_montage(classes, out_path, per_class=4, cell=(240, 120)):
    """Write an upscaled side-by-side montage for the human eyeball test.

    If you cannot read the bands here, no model will. Look at this before
    trusting any number this script prints.
    """
    rows = []
    for name, paths in classes.items():
        cells = []
        for p in paths[:per_class]:
            img = cv2.imread(p)
            if img is None:
                continue
            h, w = img.shape[:2]
            if h > w:
                img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
            cells.append(cv2.resize(img, cell, interpolation=cv2.INTER_NEAREST))
        if not cells:
            continue
        while len(cells) < per_class:
            cells.append(np.zeros((cell[1], cell[0], 3), np.uint8))
        row = np.hstack(cells)
        cv2.putText(row, name, (6, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                    (255, 255, 255), 2, cv2.LINE_AA)
        rows.append(row)

    if not rows:
        return False
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    cv2.imwrite(out_path, np.vstack(rows))
    return True


def verdict(accuracy, n_classes):
    if accuracy >= GO_THRESHOLD:
        return ("GO", f"Full recipe with all {n_classes} values.")
    if accuracy >= REDUCED_THRESHOLD:
        return ("GO, REDUCED", "Keep only the two best-separated values.")
    return (
        "NO-GO on values",
        "Fall back to component-type verification. Fix optics and lighting "
        "before blaming the model -- this measures the pixels, not the network.",
    )


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("root", help="directory containing one subdirectory per class")
    ap.add_argument("--montage", default="out/bands_montage.jpg",
                    help="where to write the eyeball-test montage")
    args = ap.parse_args()

    classes = load_class_dirs(args.root)
    if len(classes) < 2:
        print(f"ERROR: need at least 2 class directories under {args.root}, "
              f"found {len(classes)}", file=sys.stderr)
        return 1

    features, labels = [], []
    for name, paths in classes.items():
        for p in paths:
            img = cv2.imread(p)
            if img is None:
                print(f"  skipping unreadable {p}", file=sys.stderr)
                continue
            features.append(color_profile(img))
            labels.append(name)

    class_names = sorted(classes)
    print(f"Loaded {len(labels)} crops across {len(class_names)} classes:")
    for name in class_names:
        print(f"  {name:<16} {labels.count(name)}")

    thin = [c for c in class_names if labels.count(c) < 5]
    if thin:
        print(f"\nWARNING: fewer than 5 crops for {', '.join(thin)}. "
              f"The accuracy below is not trustworthy yet -- capture more.")

    accuracy, predictions = nearest_centroid_loo(features, labels)
    print(f"\nLeave-one-out nearest-centroid accuracy: {accuracy:.1%}")
    print(format_confusion(labels, predictions, class_names))

    if build_montage(classes, args.montage):
        print(f"\nEyeball test: {args.montage}")
        print("Look at it. If YOU cannot read the bands, the number above is noise.")

    label, guidance = verdict(accuracy, len(class_names))
    print(f"\n=== GATE A: {label} ===")
    print(guidance)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
