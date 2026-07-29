# solder-sop

Milestone 1: prove a stock Roboflow model can see a resistor on the practice
board through the Reolink camera. Everything else (schematic, placement
guidance, per-step verification) comes later.

## Setup

Managed with [uv](https://docs.astral.sh/uv/). There is no activate step and no
pip install step — `uv run` syncs the environment from `uv.lock` first.

```sh
cp .env.example .env      # then add your ROBOFLOW_API_KEY
```

Get the key from <https://app.roboflow.com/settings/api>. `.env` is gitignored;
never commit it.

Note the dependency is `opencv-python`, not `opencv-python-headless`:
`roi.py --pick` calls `cv2.selectROI`, which needs a GUI build.

The UI is a React SPA under `web/`, managed separately with npm:

```sh
npm --prefix web install
```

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

**Development** — run the API and the Vite dev server side by side, with hot
reload on both:

```sh
uv run serve.py --reload      # FastAPI on :8000
npm --prefix web run dev      # Vite dev server on :5173, proxies API calls
```

Open <http://localhost:5173> during development.

**Production** — build the SPA once, then FastAPI serves it directly (no Vite
process needed):

```sh
npm --prefix web run build    # writes web/dist/
uv run serve.py               # serves the SPA and the API on :8000
```

Open <http://localhost:8000>. `uv run serve.py` raises a clear error if
`web/dist` hasn't been built yet.

Standalone capture/detection scripts, still useful for tuning the model
outside the app:

```sh
uv run capture.py            # grab a frame -> out/frame.png
uv run roi.py --pick         # drag a box around the board, saved to roi.json
uv run run.py                # capture -> crop -> detect -> out/annotated_*.jpg
uv run run.py --compare      # all three candidate models on one frame
uv run run.py --confidence 0.15   # loosen if nothing detects
```

`uv run run.py --image out/frame.png` reruns against a saved frame without
touching the camera, which is what you want while tuning the ROI or confidence.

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
uv run pytest             # backend: API, inference, catalog, ROI/pipeline
npm --prefix web test     # frontend: components and pages
```

The backend suite covers ROI crop math, prediction parsing, box-corner
conversion, and the FastAPI routes (including that the SPA is served at `/`
and on client-side routes, and that `/api/*` is never shadowed by it). The
RTSP and inference paths are deliberately not mocked; they are verified by
running them.

## Design

See `docs/superpowers/specs/2026-07-25-rtsp-resistor-detection-design.md`.
