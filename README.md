# solder-sop

Milestone 1: prove a stock Roboflow model can see a resistor on the practice
board through the Reolink camera. Everything else (schematic, placement
guidance, per-step verification) comes later.

## Setup

```sh
python3 -m venv .venv
.venv/bin/pip install opencv-python-headless requests numpy pytest

cp .env.example .env      # then add your ROBOFLOW_API_KEY
```

Get the key from <https://app.roboflow.com/settings/api>. `.env` is gitignored;
never commit it.

## Inference backend

Roboflow hosted inference is capped out on this workspace, so inference runs on
the Jetson instead. Start the server there:

```sh
ssh jetson
docker run -d --restart unless-stopped --runtime nvidia \
  -p 9001:9001 --name roboflow-inference \
  roboflow/roboflow-inference-server-jetson-6.2.0:latest
```

Then in `.env`: `INFERENCE_URL=http://192.168.1.125:9001`

To use Roboflow hosted instead, set `INFERENCE_URL=https://serverless.roboflow.com`.
Nothing else changes.

## Use

```sh
.venv/bin/python capture.py            # grab a frame -> out/frame.png
.venv/bin/python roi.py --pick         # drag a box around the board, saved to roi.json
.venv/bin/python run.py                # capture -> crop -> detect -> out/annotated_*.jpg
.venv/bin/python run.py --compare      # all three candidate models on one frame
.venv/bin/python run.py --confidence 0.15   # loosen if nothing detects
```

`run.py --image out/frame.png` reruns against a saved frame without touching the
camera, which is what you want while tuning the ROI or confidence.

## Camera

Frames come from the go2rtc alias `rtsp://192.168.1.233:8554/reolink_front`
rather than the Reolink directly, so no credentials live in this repo. If capture
fails, check the stream is live at <http://cameras.lan:1984>.

`.lan` names only resolve on devices using AdGuard for DNS.

## Candidate models

| Name | Model id | Classes |
|---|---|---|
| electronic-circuits | `electronic-circuits-g6nu4/2` | RESISTOR, CAPACITOR, LED, TRANSISTOR |
| mvanother | `mvanother/4` | resistor |
| fyp-resistor | `resistor-thmhj/1` | Resistor |

All are Universe models trained on other people's boards. If none of them
transfer to this setup, that is a useful result, and the next step is capturing
and labeling frames from this camera to train a purpose-built model.

## Tests

```sh
.venv/bin/python -m pytest test_pipeline.py -q
```

Covers ROI crop math, prediction parsing and box-corner conversion. The RTSP and
inference paths are deliberately not mocked; they are verified by running them.

## Design

See `docs/superpowers/specs/2026-07-25-rtsp-resistor-detection-design.md`.
