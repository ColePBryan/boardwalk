"""Grab a single live frame from an RTSP camera (Reolink, or a phone camera app)."""

import argparse
import os
import sys
import time

import cv2

DEFAULT_RTSP = os.environ.get("RTSP_URL", "rtsp://192.168.1.233:8554/reolink_front")
SUB_RTSP = "rtsp://192.168.1.233:8554/reolink_front_sub"

# OpenCV hands back whatever was buffered when the connection opened, which can be
# seconds stale. Read and throw away this many frames before keeping one.
FLUSH_FRAMES = 5


class CaptureError(RuntimeError):
    pass


def grab_frame(url=DEFAULT_RTSP, flush=FLUSH_FRAMES, timeout_s=15):
    """Return one fresh BGR frame from the RTSP stream.

    Raises CaptureError with an actionable message if the stream is unreachable
    or returns nothing but empty frames.
    """
    # Force TCP transport; UDP over wifi/PoE drops packets and yields torn frames.
    os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp")

    cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG)
    if not cap.isOpened():
        raise CaptureError(
            f"Could not open RTSP stream: {url}\n"
            f"  - Confirm the stream is live at http://cameras.lan:1984\n"
            f"  - .lan names only resolve on devices using AdGuard for DNS;\n"
            f"    try rtsp://192.168.1.233:8554/reolink_front directly."
        )

    try:
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

        frame = None
        reads = 0
        deadline = time.time() + timeout_s
        # Flush the buffer, then keep the next good frame.
        while time.time() < deadline and reads < flush + 30:
            ok, f = cap.read()
            reads += 1
            if ok and f is not None and f.size:
                if reads > flush:
                    frame = f
                    break

        if frame is None:
            raise CaptureError(
                f"Connected to {url} but got no usable frame after {reads} reads "
                f"({timeout_s}s). The stream may be registered in go2rtc but not "
                f"actually producing video."
            )
        return frame
    finally:
        cap.release()


def main():
    ap = argparse.ArgumentParser(description="Grab one frame from an RTSP camera.")
    ap.add_argument("--url", default=DEFAULT_RTSP,
                    help="RTSP URL (Reolink by default; pass the phone's URL for that)")
    ap.add_argument("--sub", action="store_true", help="use the low-res sub stream")
    ap.add_argument("--save", default="out/frame.png", help="where to write the frame")
    args = ap.parse_args()

    try:
        frame = grab_frame(SUB_RTSP if args.sub else args.url)
    except CaptureError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 1

    os.makedirs(os.path.dirname(args.save) or ".", exist_ok=True)
    cv2.imwrite(args.save, frame)
    h, w = frame.shape[:2]
    print(f"Captured {w}x{h} -> {args.save}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
