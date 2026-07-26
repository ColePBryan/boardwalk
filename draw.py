"""Render predictions onto a frame. Pure rendering, no I/O beyond the caller's."""

import cv2

# BGR. Distinct hues so overlapping classes stay readable.
CLASS_COLORS = {
    "RESISTOR": (80, 220, 80),
    "resistor": (80, 220, 80),
    "Resistor": (80, 220, 80),
    "CAPACITOR": (240, 170, 60),
    "LED": (70, 200, 240),
    "TRANSISTOR": (200, 120, 230),
}
DEFAULT_COLOR = (200, 200, 200)


def annotate(frame, predictions, title=None):
    """Return a copy of frame with boxes, labels and confidences drawn."""
    img = frame.copy()
    h, w = img.shape[:2]
    thickness = max(1, round(min(h, w) / 400))
    font_scale = max(0.4, min(h, w) / 900)

    for p in predictions:
        color = CLASS_COLORS.get(p["class"], DEFAULT_COLOR)
        cv2.rectangle(img, (p["x1"], p["y1"]), (p["x2"], p["y2"]), color, thickness)

        label = f"{p['class']} {p['confidence']:.2f}"
        (tw, th), base = cv2.getTextSize(
            label, cv2.FONT_HERSHEY_SIMPLEX, font_scale, thickness
        )
        # Put the label inside the box if it would run off the top of the frame.
        ty = p["y1"] - base if p["y1"] - th - base > 0 else p["y1"] + th + base
        cv2.rectangle(
            img,
            (p["x1"], ty - th - base),
            (p["x1"] + tw, ty + base),
            color,
            -1,
        )
        cv2.putText(
            img,
            label,
            (p["x1"], ty),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            (0, 0, 0),
            thickness,
            cv2.LINE_AA,
        )

    if title:
        cv2.putText(
            img,
            title,
            (10, int(30 * font_scale) + 10),
            cv2.FONT_HERSHEY_SIMPLEX,
            font_scale,
            (255, 255, 255),
            thickness + 1,
            cv2.LINE_AA,
        )
    return img
