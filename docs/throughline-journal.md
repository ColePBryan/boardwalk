# Solder SOP — Technical Journal

A guided through-hole component assembly system: a browser UI walks a builder
through a schematic, verifies each part under a USB digital microscope using
computer vision, then guides manual placement onto a board. Inference for the
CV models runs on a Jetson Orin Nano Super on the LAN. This document is a
build log for interview prep — architecture, trade-offs, dead ends, and every
number that came out of a benchmark or a training run.

---

## 1. System Architecture

**Frontend**: a React 19 + TypeScript single-page app (`web/`, Vite build),
served by FastAPI as static files — see section 10 for the M1.5 migration off
the original Jinja2/vanilla-JS stack.

**End-to-end flow (part verification / "collection" phase):**

1. Browser opens `getUserMedia` on the USB digital microscope (`/dev/video2`,
   1600x1200 native, ~5fps hardware-limited).
2. Client-side canvas resizes the frame to 640px wide, JPEG-encodes it
   (quality 0.85 client-side, historically 95 server-side in `infer.py`),
   base64-encodes it into a JSON body.
3. Browser POSTs to the FastAPI server (`server/app.py`):
   - `POST /infer/detect` → runs the resistor-body model, returns bounding
     boxes.
   - `POST /infer/metadata` → given the frame + detected body boxes, runs the
     band-color model and returns decoded values per body.
   - (Today these are two sequential HTTP round trips; see planned
     optimization #1 in section 8 to merge them.)
4. FastAPI forwards each request as a fresh HTTP call to the Roboflow
   inference server running on the Jetson (`http://192.168.1.125:9001`),
   using the same request/response shape whether pointed at the Jetson or at
   Roboflow's hosted serverless endpoint (`INFERENCE_URL` env var is the only
   thing that changes — `infer.py` doesn't know or care which backend it's
   talking to).
5. Results come back as normalized prediction dicts (class, confidence,
   `x1/y1/x2/y2`, `cx/cy`) — `infer.parse_predictions()` derives corner
   coordinates from Roboflow's center/width/height format, rounding the far
   corner from the near one rather than rounding both independently (avoids
   a banker's-rounding-off-by-one on half-pixel boxes).
6. Server-side spatial filtering assigns each band detection to the nearest
   body box (±20px padding, `BAND_PAD`), applies NMS (IoU 0.4, cap 4 bands),
   sorts bands along the body's long axis, and runs structural correction
   before decoding to an ohm value.
7. Browser scales detections back from the 640px inference frame to display
   resolution, feeds them through a client-side IoU tracker for stable
   per-object IDs across frames, applies a 5-frame/3-vote temporal quorum to
   stabilize the displayed value, matches tracked objects against the current
   step's parts checklist, and draws green/red/yellow overlays + colored band
   swatches on a canvas. As of M1.5 (section 10) all of this — camera loop,
   tracker, stabilizer, checklist matching, canvas drawing — lives in one
   plain-TypeScript `InferenceEngine` class (`web/src/engine/engine.ts`),
   doing the job the old `app.js`/`tracker.js` pair used to do, but
   deliberately outside React's component tree.
8. Once every checklist item is green, the user confirms and the client
   state machine navigates to the placement view for that step (board
   diagram, "place these parts" guidance, manual confirm-per-part).

**RTSP camera option:** the original spike (`run.py`, predates the Solder SOP
app) pulled frames from a stationary Reolink camera over RTSP via a `go2rtc`
alias (`rtsp://192.168.1.233:8554/reolink_front`) rather than talking to the
Reolink directly, so no camera credentials live in the repo. This was the
path used for early "can a stock Roboflow model even see a resistor on the
board" spikes and remains the intended path for a future overhead/placement
camera (planned M3 milestone — auto-detect what's being placed without the
user needing to show it under the microscope first).

**Two-model approach — why not one model:**
- **Body model** (`resistor-body/1`) finds resistor bodies as a class,
  independent of value.
- **Band-color model** (`resistor-band-color-jdshk/2`, later `.../3`, `.../5`)
  finds individual color bands and classifies each one's color.
- Values are *decoded*, not predicted directly: 2 digit bands + 1 multiplier
  band + 1 tolerance band → ohms, via a lookup table
  (`COLOR_VALUES`/`MULTIPLIERS` in `server/inference.py`). This generalizes
  to resistance values never seen in training, unlike a classifier trained to
  output "220Ω" as a label.
- Decision, revisited explicitly: train one detector per "metadata"
  dimension (body → then band-color; later LED-color, capacitor-value, etc.)
  rather than one large multi-class model for everything. Rationale
  discussed in-session: a single model covering every possible component
  type and metadata dimension would need to be large enough to represent all
  of it, which trades one accuracy problem for a latency problem — and each
  metadata extractor only needs to run on demand for parts that actually need
  it (an LED doesn't need the resistor band model).
- Body and band models run **in parallel** via
  `ThreadPoolExecutor(max_workers=2)` (`detect_and_infer()` in
  `server/inference.py`) since they're independent — this is separate from
  merging the two *HTTP* round trips, which is still open (section 8, #1).

**Key modules:**
- `infer.py` — thin HTTP client to the Roboflow inference API (hosted or
  local). Sends full, unresized frames; deliberately does **not** resize or
  letterbox client-side, because the hosted endpoint applies the model
  version's own preprocessing, and pre-transforming would apply two
  transforms and distort the aspect ratio the model was trained on.
- `server/inference.py` — the whole detection → NMS → sort → correct →
  decode pipeline; the part with the actual domain logic and the most churn
  over the project.
- `server/capture.py` — dataset capture/labeling tool routes, separate from
  the live assembly-guidance pipeline; used to build and audit the training
  set (see section 4).
- `server/workflow.py` — optional single-round-trip Roboflow Workflow
  inference path, added in M1.5 (section 10, item 6).
- `web/src/engine/engine.ts` — the `InferenceEngine` class: camera loop,
  WebSocket/HTTP inference calls, IoU tracker, temporal stabilizer, checklist
  matching, canvas overlay drawing. Plain TypeScript, deliberately outside
  React (section 10, item 2). Replaces the deleted `static/app.js` and
  `static/tracker.js` from the pre-M1.5 vanilla-JS frontend.
- `web/src/pages/*` — React route components (`BoardsPage`, `CollectPage`,
  `PlacePage`, `DonePage`, `capture/*`) that own layout and checklist/status
  display; they hold a ref to an `InferenceEngine` instance and re-render
  only on the coarse-grained events it emits (checklist changes, connection
  status), never per frame.

---

## 2. Hardware Setup

- **Jetson Orin Nano Super**: 8GB shared CPU/GPU RAM (LPDDR5, unified
  memory — no separate VRAM), 1024 CUDA cores, running in the 25W power mode
  (confirmed as the max power budget for this SKU; benchmarked peak draw
  never exceeded ~16W, see section 5 — the workload is bursty, not
  sustained).
- **Inference server**: `roboflow/roboflow-inference-server-jetson-6.0.0`,
  confirmed via `docker ps` on the Jetson — this is the GPU-accelerated
  image, not the CPU-only variant. Launched with `--runtime nvidia` so the
  container gets GPU passthrough, listening on port 9001
  (`http://192.168.1.125:9001` on the LAN).
- **GPU acceleration confirmed empirically**, not just by container name:
  `tegrastats` monitoring during a benchmark run showed GPU utilization at
  98–99% during inference calls — the workload really is hitting the GPU,
  not silently falling back to CPU.
- **Thermals**: peaked at ~53–57°C across every benchmark run in this
  project, well below any Orin Nano throttling threshold. Fan stayed at its
  quiet baseline PWM (~27%) the entire time because temps never got high
  enough to trigger a ramp-up.
- **Cameras**: USB digital microscope on the laptop (`/dev/video2`,
  1600x1200 @ 5fps hardware limit — this framerate ceiling, not inference
  speed, was the original bottleneck before optimization work started); a
  stationary Reolink camera reachable over RTSP via `go2rtc`
  (`cameras.lan:1984`, `.lan` names resolve only through AdGuard DNS) as the
  planned overhead/placement camera.

---

## 3. Model Evolution

All models are RF-DETR variants trained via Roboflow, versioned under the
same project (`bryans-workspace-jdkwb/resistor-band-color-jdshk`).

| Version | Architecture | mAP@50 | Precision | Recall | Preprocessing | Outcome |
|---|---|---|---|---|---|---|
| v2 | RF-DETR Medium | **99.64%** (also reported as 98.63 in early benches — see note) | 99% | 98.3% | auto-orient, resize 576x576 (stretch), 2x2 tile, **no** contrast preprocessing | Baseline that actually worked well on the Jetson |
| v3 | RF-DETR Medium | **94.01%** | — | — | auto-orient, resize 576x576, 2x2 tile, **+ CLAHE auto-contrast** | Accuracy regression — root-caused to auto-contrast |
| v4 | NAS run (multiple child models, `--32dfad`, `--1f6b37`, `--8df960`, `--036987`) | 88.8%–93.1% (child-model range) | — | — | auto-orient, 2x2 tile, Adaptive Equalization, **no resize** | Never deployable — see below |
| v5 | RF-DETR Nano | **94.8%** | 95.9% | 89.2% | auto-orient, resize **384x384**, 2x2 tile, auto-orient, **no** auto-contrast | Deployed; traded ~5 points of mAP@50 for meaningfully better latency/thermals/power (section 5) |

**v2 → v3 regression, and the correction that mattered:** the first
hypothesis was that v3's accuracy drop (98.63/99.64 → 94.01 mAP@50) was
caused by a *missing resize* step relative to v2 — the NAS run (v4) really
was missing its resize, which made this a plausible first guess. The user
corrected this explicitly ("THE RESIZE WAS NOT MISSING FOR V3") — v3 *did*
have the 576x576 resize; the only variable that changed between v2 and v3
was adding CLAHE (Adaptive Equalization) auto-contrast preprocessing. That
reframing is what led to auto-contrast being identified as the actual cause
and removed from both training config and the inference pipeline (section
6/7). This is a good example of the value of a domain expert correcting an
LLM's plausible-but-wrong root cause before it gets baked into the next
training run.

**v4 (NAS) — undeployable on the Jetson:** Roboflow NAS was used to search
for a faster architecture. Every NAS child model returned **HTTP 404** when
called against the Jetson inference server — child models produced by NAS
apparently need to be deployed/published to a project version before the
Jetson-hosted inference server can serve them, unlike a normal trained
model. This was never resolved; NAS was abandoned as a deployment path for
this project (in favor of hand-picking an architecture size — Nano — and
training it directly). Separately, NAS's preprocessing pipeline doesn't
support a resize step at all (Roboflow's stated reason: NAS has to test
across many candidate architectures, each with a different native input
size, so a single fixed resize doesn't apply) — this is what actually
explains v4's missing resize and its accuracy sitting well below v2.

**v5 (Nano) → v6 (Nano, deployed):** After the audit fixes (section 4)
and removing auto-contrast, RF-DETR Nano was trained at 384x384 (the
*smallest* viable Nano resize — RF-DETR Nano's own default input is
actually 640x640, the *largest* of the three sizes evaluated; Nano is a
lighter architecture, not a smaller input). v5 landed at 94.8% mAP@50 /
95.9% precision / 89.2% recall — lower than v2's headline numbers, but
v2's numbers were partly propped up by training-data mislabels being
present in both train and eval splits (see section 4). v6 is the current
deployed version (`resistor-band-color-jdshk/6`), used for band color
classification. Benchmarked against Medium in section 5 and adopted for its
latency/power/thermal advantage.

**RF-DETR input sizes** (rounding rule: must be a multiple of the model's
stride):

| Model | Default input | Stride |
|---|---|---|
| RF-DETR Nano | 640x640 | multiple of 32 |
| RF-DETR Base | 616x616 | multiple of 56 |
| RF-DETR Medium | 576x576 | multiple of 56 |

**YOLO26 Nano — deployed as the body/component detection model:** The user
trained a YOLO26 Nano model (`bryans-workspace-jdkwb/component-body-2-yolo26n-t1`)
that detects resistors and color-specific LEDs (classes: `red led body`,
`blue led body`, `yellow led body`, `white led body` — green LED class
still needs training data). Buttons not yet supported. This replaced the
original `resistor-body/1` RF-DETR model for body detection.
Motivated by published benchmarks showing YOLO26n at ~251 FPS on Orin Nano
with TensorRT vs. RF-DETR Nano's ~45 FPS class-for-class. The band color
classification model remains RF-DETR (`resistor-band-color-jdshk/6`, v6) —
it works well enough for resistor band reading and doesn't need the raw
speed a body detector does (it runs on small crops, not full frames).

**Two-model split — why different architectures for body vs. band:** The
body model scans the full camera frame every inference tick to find
components; speed here directly determines perceived responsiveness. The
band model runs on small crops extracted from detected bodies; latency per
crop matters less because there are typically 1–3 bodies per frame. YOLO26's
CNN architecture wins on throughput (body detection), while RF-DETR's
transformer architecture holds up fine on the simpler per-crop task (band
classification).

**Preprocessing is applied server-side, not client-side:** resize and 2x2
tiling are both handled by the Roboflow inference server based on the
deployed model version's own preprocessing config — `infer.py` sends the
Jetson raw, full-resolution frames and never resizes locally. Confirmed by
inspecting the training-version config directly rather than assuming; this
also means updating the resize/tile config only requires retraining a new
version, no client or server-pipeline code changes.

---

## 4. Data Quality Audit & Fixes

Triggered by the v2 → v3/v4 accuracy regressions — rather than accept "newer
model, worse numbers" as a training config problem alone, the training
dataset itself was audited via the Roboflow API.

**Issue 1 — 100K-ohm resistors systematically mislabeled (critical):** A
100K resistor should decode as `brown-black-yellow-gold`. All ~20 100K
images in the dataset had the yellow multiplier band mislabeled as `brown`,
i.e. annotations showed `brown: 2, black: 1, gold: 1` instead of
`brown: 1, black: 1, yellow: 1, gold: 1`. This directly taught the model
that yellow and brown are the same class — poisoning exactly the
brown/black/yellow/gold confusion cluster the user had already flagged as
hard to distinguish under the microscope's lighting.
- **Root cause of the mislabel**: traced to the labeling-assist workflow
  itself — resistor value 100K happened to collide with a labeling pattern
  that mapped the multiplier band incorrectly for that one value.
- **Fix**: for each of the 19 affected 100K images, ran inference through the
  Jetson to get the actual band bounding-box positions (Roboflow's search
  API returns class-count tags but not the original box coordinates, so
  existing boxes couldn't be read back directly), confirmed the model
  consistently detected "brown" where "yellow" belonged, generated corrected
  Pascal VOC XML per image, and pushed each via the Roboflow REST API
  (`POST /{workspace}/{project}/annotate/{image_id}?overwrite=true`, since
  the MCP annotation tool available at the time didn't support overwrite).
  Verified after: every 100K image shows `brown: 1, black: 1, yellow: 1,
  gold: 1`.
- **Count**: 19 images fixed.

**Issue 2 — extra (5th) annotation on 2 images:** `0130_100Kohm.jpg` and
`0131_100Kohm.jpg` had 5 bounding boxes annotated instead of 4 (`gold: 1,
black: 2, brown: 2`), confusing the model's expected band count for a
4-band resistor. Fixed as part of the same corrected-XML upload — both now
have exactly 4 boxes.

**Issue 3 — severe class imbalance:**

| Annotation count | Classes |
|---|---|
| 0 | silver, white |
| 17 | grey |
| 30–36 | orange, blue, green |
| 62 | yellow, violet |
| 172–186 | black, brown |
| 293–336 | red, gold |

Gold and red have roughly 10–20x the representation of the rarest classes.
Not fixed within this session (would require capturing more images of
under-represented colors); flagged as a standing recommendation, along with
"don't over-augment" — hue-shift augmentation was explicitly rejected during
Nano training planning specifically *because* color is the classification
signal, and teaching the model hue-invariance would blur exactly the
distinctions (brown/red, yellow/gold) that already needed the most help.

**Other audit findings:**
- Earlier in the project, tag-based dataset labeling surfaced two separate
  systematic mislabels that were also cleaned up before the 100K issue was
  found: 15 `220ohm` images mislabeled black instead of brown, and 16
  `47ohm` images mislabeled blue instead of violet (the `violet resistor
  stripe` class had 0 annotations in the project at the time — every violet
  example had been mislabeled blue).
- 356 previously-untagged dataset images were bulk-tagged with their
  expected band-color tuple by parsing the value out of filenames
  (`[norm_]NNNN_VALUEohm.jpg`, e.g. `5-6Kohm` → `5.6K`) and mapping through
  the same `VALUE_TO_BANDS` lookup table used by the capture UI — done in 4
  batches of ≤90 via `images_batch_update_metadata`, all reporting 0 failed.
- One user-caught case (`220ohm` images that looked black, not brown) was
  deleted from Roboflow and recaptured directly rather than "corrected" —
  when ground truth is ambiguous even to the human, recapture beats relabel.

**General lesson stated explicitly in-session and worth repeating in an
interview:** training-data quality beat every architecture decision made in
this project. The annotation cleanup (100K fix) was expected to help more
than the Medium→Nano architecture swap hurt.

---

## 5. Performance Benchmarks

All benchmarks run against the live Jetson (`192.168.1.125:9001`) with
`tegrastats` monitoring GPU utilization, temperature, and power draw
concurrently.

**Effect of `jetson_clocks` (dynamic clocks vs. locked-max):**

| Mode | Before (dynamic `schedutil`) | After (`jetson_clocks` locked) | Improvement |
|---|---|---|---|
| Sequential (body → band) | ~356ms, 2.8 fps | 281ms, 3.6 fps | **21% faster** |
| Parallel (body ‖ band) | ~370ms, 2.7 fps | 231ms, 4.3 fps | **37% faster** |

(Parallel here refers to running the two model calls concurrently via
`ThreadPoolExecutor`, not a hardware change — the clock-locking benefit
compounds with it independently.)

**Nano vs. Medium, both with `jetson_clocks` locked:**

| Metric | Nano | Medium | Delta |
|---|---|---|---|
| Band-only avg | **120ms** (8.4 fps) | 140ms (7.1 fps) | Nano 1.17x faster |
| Band-only p50 | **101ms** | 135ms | — |
| Parallel (body+band) avg | **173ms** (5.8 fps) | 213ms (4.7 fps) | Nano 1.23x faster |
| Sustained throughput | **6.0 fps** | 4.8 fps | Nano 1.25x faster |
| Cold-start (first call, model load) | 9.7s | 151ms (already cached) | Nano's first-ever call pays a one-time load cost |
| GPU temp peak | **55°C** | 57°C | Nano 2°C cooler |
| Power draw peak | **13.6W** | 16.0W | Nano ~15% less power |

Overall: Nano is ~23% faster, runs cooler, and pulls less power — at the
cost of ~5 points of mAP@50 (94.8% vs. v2 Medium's 99.64%, though that
comparison is confounded by the training-data fixes landing between the two
model versions, per section 3/4).

**Earlier, pre-optimization single-pipeline breakdown** (Medium, before
parallelization or clock-locking), useful for showing where time actually
goes:

| Step | Avg time | Share |
|---|---|---|
| Resize (client) | 1.5ms | — |
| JPEG encode | 1.0ms | — |
| Auto-contrast (CLAHE, later removed) | 2.6ms | — |
| Body model call (Jetson) | 175ms | bottleneck #1 |
| Band model call (Jetson) | 226ms | bottleneck #2 |
| Post-process | <0.1ms | — |
| **Full sequential pipeline** | **435ms** | **~2.3 fps** |

The two network+GPU model calls accounted for 401ms of the 435ms total
(92%) — everything client/server-side around them (resize, encode, decode,
NMS, decode-to-ohms) was noise by comparison. This is the number that
justified parallelizing the two calls before touching anything else.

**Power/thermal headroom**: peak power draw across every benchmark in this
project topped out at 16.0W against a 25W budget — the GPU clock is already
pinned at max via `jetson_clocks`, but the inference workload is bursty
(compute burst → idle while waiting for the next HTTP request), so it never
sustains a power draw anywhere near the ceiling. This is a strong signal
that the bottleneck is round-trip/scheduling overhead, not raw silicon
throughput — which is exactly what the planned optimizations in section 8
target (merging HTTP calls, async rendering, frame-skipping) rather than
further hardware tuning.

---

## 6. Jetson Optimization

- **`jetson_clocks` activated and persisted**: locks CPU at 1.728GHz and GPU
  at 1.02GHz (both their max), instead of the default `schedutil` dynamic
  governor. Made persistent across reboots via a systemd service (was not
  active by default — this alone was a 21–37% latency win, section 5).
- **Power mode confirmed at 25W** — the maximum power profile available on
  the Orin Nano Super; benchmarked peak draw (16.0W) never approached it.
- **Container cleanup**: stopped 6 unnecessary containers — `ollama` (LLM
  server, unrelated to this project), and 5 pieces of Roboflow's "edge
  stack" / Device Manager feature (`event-store`, `inference` [edge proxy],
  `manager`, `hmi`, `redis`) — which are separate from the actual inference
  server container this project depends on (`roboflow-inference`, kept
  running). Freed ~290MB of RAM and disabled their `restart: always`
  policies so they wouldn't respawn on their own.
- **The `rfdm` daemon problem**: even after being stopped, the edge-stack
  containers came back — traced to `/opt/rfdm/bin/rfdm` (Roboflow Device
  Manager daemon), a systemd service that actively recreates them. Disabling
  it permanently (`systemctl stop/disable rfdm`) was identified as the fix,
  but the user explicitly chose to **leave `rfdm` running** — noted
  explicitly in this session ("Don't disable rfdm") — so the edge stack's
  ~730MB overhead is accepted as a known, intentional cost rather than an
  oversight.
- **GNOME desktop disabled** for headless operation
  (`systemctl set-default multi-user.target`) — the user confirmed the
  Jetson is used headless, so the ~170MB GUI overhead (`gnome-shell` alone
  was 167MB) was cut. Takes effect on next reboot.
- **Memory pressure, measured**: at worst, 7.1GB used out of ~7.4–7.5GB
  total with only 86MB free and 2.6GB in swap. The `roboflow-inference`
  container alone legitimately needs ~5.4GB for loaded model weights — that
  part isn't reclaimable without swapping to a smaller model. Freeing the
  edge-stack containers reclaimed RAM into buffer/cache rather than reducing
  swap usage, since the already-swapped model-weight pages stayed swapped
  until a full reboot; a clean reboot was identified as the only way to
  fully clear the 2.1–2.6GB of swap.
- **GPU utilization confirmed empirically at 98–99%** during inference calls
  via `tegrastats`, ruling out a silent CPU fallback.
- **Temperatures stable at 48–57°C** across every benchmark run, with no
  thermal throttling observed at any point in the project — the fan's PWM
  never left its quiet baseline (~27%) because temps never crossed the
  ramp-up threshold.

---

## 7. Key Technical Decisions

- **Removed `auto_contrast` (CLAHE) from the inference pipeline.** It had
  been added to match a v3 training run that used Adaptive Equalization —
  but v3 turned out to be *worse* than v2 (94.01% vs 99.64%/98.63% mAP@50)
  despite having the same resize step v2 had. Once resize was ruled out as
  the differentiator (user correction — see section 3), auto-contrast was
  identified as the actual regression cause and stripped from both future
  training-version configs and the live inference code (`server/inference.py`
  and `server/capture.py`), keeping train/inference preprocessing matched.
- **Parallel inference via `ThreadPoolExecutor(max_workers=2)`.** Body and
  band models are independent, so `detect_and_infer()` fires both HTTP calls
  concurrently rather than sequentially — a ~37% latency win once clocks
  were also locked (section 5). Investigated whether parallelizing on the
  *client* HTTP layer alone (without touching the Jetson) would help even
  without a real concurrent-GPU win: yes, because the Jetson's single GPU
  serializes the actual compute regardless, but concurrent requests still
  save per-call HTTP overhead (~5–15ms) — a much smaller win than the
  headline number, and superseded entirely by the single-endpoint merge
  planned in section 8, #1.
- **Tiling (2x2) and resize are handled server-side** by the Roboflow
  inference server, driven by the deployed model version's preprocessing
  config — not reimplemented client-side. `infer.py` intentionally sends
  full, untouched frames; resizing client-side would double-transform the
  image and distort the aspect ratio the model was actually trained on.
- **Confidence thresholds**: body detection at `BODY_CONFIDENCE = 0.30`,
  band detection at `BAND_CONFIDENCE = 0.25` (`server/inference.py`). The
  band threshold is deliberately low — favoring recall over precision —
  because NMS + the 4-band cap + structural correction downstream are
  trusted to clean up noise; missing a real band is a worse failure mode
  than a spurious low-confidence extra one.
- **NMS IoU threshold 0.4, capped at `MAX_BANDS = 4` per body**
  (`nms_filter()` in `server/inference.py`, via `cv2.dnn.NMSBoxes`) — directly
  motivated by an early production bug where duplicate/overlapping
  detections on the same physical band (especially black and brown, the
  hardest-to-separate colors) produced more than 4 "bands" per resistor.
- **Structural correction (`correct_bands()`) using domain knowledge, not
  just raw model output.** For a 4-band resistor, positions are constrained:
  `[digit, digit, multiplier, tolerance]`, where digit colors exclude
  gold/silver, and tolerance is (almost) always gold/silver/brown/etc. — a
  raw model output like `brown-black-yellow-yellow` is invalid in *either*
  reading direction unless corrected, since no valid tolerance-band color
  reads as the trailing "yellow." The algorithm:
  1. Count constraint violations for the colors as detected, and for the
     reversed order (bands can legitimately be read in either direction
     depending on which end faces the camera).
  2. Whichever orientation has fewer violations wins; ties are broken by
     attempting a full decode on each substituted candidate and keeping
     whichever one actually decodes.
  3. Only *then* apply known confusion-pair substitutions (yellow↔gold,
     grey↔silver, brown↔black) to the winning orientation, to fix bands that
     are still in an invalid position after choosing direction.
  - This ordering — decide direction first, substitute second — replaced an
    earlier, buggier version that substituted colors *before* checking
    direction, which caused a real, reported failure mode: a resistor read
    as `gold-X-X-X` (gold illegally in the leading digit position) was being
    "fixed" by substituting gold→yellow in place, when the actual problem
    was that the whole band order was reversed and it should have read
    `X-X-X-gold`. The user diagnosed this precisely in one session ("it is
    replacing gold with yellow instead" / "replacing the starting yellow
    with gold and the ending gold with yellow") and the fix — check-reversal-
    before-substituting — was implemented and verified against that exact
    case.
  - Bands are sorted along the resistor body's long axis before correction
    (`sort_bands_along_body()`) — by `cy` if the body is taller than wide,
    by `cx` otherwise — fixing an earlier bug where vertical resistors were
    sorted along the wrong axis and produced a scrambled reading order.

---

## 8. Planned Optimizations (queued, prioritized by the CV-optimization
research pass at end of session)

Ranked by the research agent's effort-vs-impact analysis; user picked
**#1, #2, #3, #4, #5, #7, and #10** to implement next (numbering below
matches the user's own numbering of the recommended list):

1. **Merge two HTTP round trips into a single `/infer/full` endpoint.**
   `server/inference.py` already has `detect_and_infer()` running both
   models in parallel server-side — it's just never exposed as one client
   endpoint. `app.js` currently makes two sequential fetches
   (`/infer/detect` then `/infer/metadata`). Expected: **~40% latency cut**,
   effort: half a day.
   **(Done in M1.5.)** `/infer/full` exists and is what `InferenceEngine`
   calls as its HTTP fallback path (`inferHttp()` in `engine.ts`); the
   primary path is now the WebSocket endpoint (`/ws/infer`, item #10 below),
   which wraps the same `full_infer()` server-side call.
2. **Async rendering — decouple the camera feed from the inference loop.**
   Today `app.js`'s render loop gates on `this.inferring`, so the visible
   video effectively pauses between inference calls. Splitting the render
   loop (always draws live video + last known overlay, unthrottled) from the
   inference loop (runs independently, updates overlay data when it
   finishes) gets a smooth 30fps *visual* experience regardless of inference
   latency. Effort: 1–2 days.
   **(Done in M1.5.)** `InferenceEngine.renderLoop()` runs on its own
   `requestAnimationFrame` chain, unconditionally drawing the live video
   frame plus whatever `lastStabilized` overlay data it currently has.
   `inferTick()` runs on an independent `setTimeout` cadence
   (`INFER_INTERVAL_MS = 150`) guarded by an `inferring` flag so a slow
   inference call never queues up a backlog. The two loops never block each
   other — this is also why the InferenceEngine lives outside React
   (section 10, item 2): a `requestAnimationFrame` loop ticking through a
   React component's render cycle would fight the reconciler for no reason.
3. **Lower JPEG quality**: client-side capture from 0.85 → 0.65, server-side
   `encode_jpeg()` default from 95 → 70. The inference server resizes to the
   model's input size (384x384 for Nano) regardless, so high-quality JPEG
   encoding upstream of that is wasted bytes. Expected: **10–20% transfer
   savings**, effort: minutes.
4. **Detect every N frames with tracker interpolation.** `SimpleTracker`
   already exists client-side; extend it to redraw the last known boxes on
   non-inference frames instead of re-running inference every frame.
   Resistors in a tray barely move, so N=5 (or N=10 for the band model
   specifically, since band colors don't change once read) should look
   visually identical to full-rate inference. Expected: **3–5x effective
   FPS**, effort: ~1 day.
   **(Done in M1.5)**, implemented as a fixed wall-clock interval rather than
   a literal frame count: `INFER_INTERVAL_MS = 150` in `engine.ts`, commented
   in the source as "matches old `INFER_EVERY_N=5` at ~30fps ticks" — i.e.
   the same effective cadence this item specified, just expressed in
   milliseconds so it doesn't drift if the camera's actual frame rate
   changes. The render loop (item #2) still draws every animation frame in
   between using the tracker/stabilizer's last known boxes.
5. **Verify TensorRT is actually active on the Jetson.** Published
   benchmarks show RF-DETR Nano hitting ~22ms/inference (45 FPS) on Orin
   Nano under TensorRT; current measured latency (~120ms/call) suggests the
   inference server may be falling back to a non-TensorRT ONNX Runtime
   execution provider. Verification means checking the container logs for
   TensorRT engine-compilation messages. Expected: **2–5x inference
   speedup** if it's not already active, effort: hours to check, up to a day
   to fix.
7. **Roboflow Workflows — chain both models in one server-side pipeline.**
   Instead of two independent model calls, define a Workflow that runs body
   detection → crops each body region → runs band detection per crop →
   returns everything in one response. Eliminates the second HTTP hop
   entirely and lets the inference server's own batching/scheduling handle
   GPU concurrency instead of a client-side `ThreadPoolExecutor`. Expected:
   **30–50% inference improvement**, effort: 1–2 days.
   **(Done in M1.5)**, gated behind an env flag rather than replacing the
   existing path outright — see section 10, item 6 for the full writeup
   (`server/workflow.py`, `THROUGHLINE_WORKFLOW=1`, automatic fallback to the
   two-model path on any error). Unverified against the live Jetson at time
   of writing.
10. **WebSocket + binary frames.** Base64 inflates payload size by ~33%;
    JSON POST pays a fresh TCP handshake and header overhead per frame. A
    persistent WebSocket connection sending raw binary JPEG frames removes
    both. Expected: **15–25% overhead cut** (eliminates base64 overhead and
    per-frame TCP handshake), effort: 1–2 days.
    **(Done in M1.5)**: `/ws/infer` (`server/app.py`) accepts raw binary JPEG
    frames over a persistent connection, decodes with `cv2.imdecode`, and
    runs the same `full_infer()` used by `/infer/full`. `InferenceEngine`
    opens the WebSocket on start (`binaryType = 'arraybuffer'`) and only
    falls back to the base64 HTTP path (`inferHttp()`, item #1) if the
    socket is closed — with a 2s reconnect retry and a 10s per-call timeout
    on the WS side so a stalled server response doesn't wedge the engine.

**A note on why items #1 and #10 above coexist rather than one replacing the
other:** the WebSocket path is primary and the merged-HTTP-endpoint path
(`/infer/full`) is its fallback, not dead code — if the WebSocket connection
drops or fails to establish (proxy weirdness, browser quirk, workbench LAN
hiccup), `InferenceEngine` needs a working inference path that doesn't
depend on a persistent connection. Keeping both meant items #1 and #10 ended
up complementary rather than one making the other redundant.

**Not selected for this pass** (deferred, still documented for reference):
separate detect cadences for body vs. band model (once a band reading
stabilizes, stop re-running that track's band inference — up to 2x on band
calls); frame differencing to skip inference on a static scene; INT8
quantization (modest expected win for models already this small); YOLO26
Nano for body detection is now deployed (see section 3) — the remaining
deferred item here is switching the *band* model to YOLO as well, which is
lower priority since the RF-DETR band model works well on small crops;
native (non-HTTP) inference via the Roboflow Python SDK or
DeepStream/GStreamer pipeline (biggest possible win, biggest architecture
change).

**Realistic combined target for items 1–6** (per the research agent's
estimate): from ~4.3 fps perceived today to **15–25 fps perceived**, with
smooth 30fps camera rendering regardless of inference cadence.

---

## 9. Metrics Glossary (for interview reference)

- **mAP@50** (mean Average Precision at IoU 0.50): a prediction only needs
  to overlap the ground-truth box by 50% to count as a correct detection.
  This is the metric Roboflow's training dashboard reports by default, and
  the one used throughout this project's model comparisons (v2: 99.64%, v3:
  94.01%, v5 Nano: 94.8%).
- **mAP@50:95**: averaged across 10 IoU thresholds from 0.50 to 0.95 in
  steps of 0.05. Much stricter — getting credit at the 0.90+ thresholds
  requires near-pixel-perfect box edges. Always lower than mAP@50 for the
  same model (a model at 99% mAP@50 might sit at only 70–80% mAP@50:95).
  Roboflow's training API only surfaces mAP@50 by default; mAP@50:95 needs a
  separately-triggered eval.
- **IoU (Intersection over Union)**: overlap-area divided by union-area
  between a predicted box and the ground-truth box. 1.0 = perfect overlap,
  0.0 = no overlap. This is the same quantity `NMS_IOU_THRESHOLD = 0.4` uses
  to decide when two detections are "the same object" and should be
  suppressed to one.
- **Precision**: of everything the model flagged as a detection, what
  fraction were real. **Recall**: of everything real in the image, what
  fraction did the model find. **F1**: harmonic mean of the two — penalizes
  a model hard if either is weak (v2's 99% precision / 98.3% recall works
  out to ~98.6% F1).
- **Why mAP@50 is the metric that actually matters here, not mAP@50:95**:
  this pipeline reads a band's class label and uses its center point
  (`cx`/`cy`) for spatial sorting along the resistor body — it never depends
  on exact box edges. A band box that's 60% overlapping with ground truth is
  exactly as useful to the decode step as one that's 95% overlapping.
  mAP@50:95 matters when downstream logic depends on precise pixel
  boundaries (segmentation masks, autonomous-driving boxes); that's not this
  problem.
- **Confidence threshold** (runtime, not a training metric): the per-call
  knob (`BODY_CONFIDENCE`, `BAND_CONFIDENCE`) trading recall for precision at
  inference time — set low here (0.25 for bands) because NMS + max-4-bands +
  structural correction downstream are trusted to clean up the extra noise
  that a low threshold lets through.

---

## 10. M1.5 — UI Modernization (React SPA Migration)

M1 shipped a working end-to-end pipeline (Jinja2-rendered pages + vanilla
`static/app.js`/`static/tracker.js`). M1.5 replaced the frontend entirely
with a React 19 + TypeScript + Vite + Tailwind v4 single-page app before any
more UI features were built on top of the old stack. This section covers the
migration itself, the one architectural decision that mattered most, and the
process used to execute it.

**The migration — stack and why:**

- **React 19.2.7 + Vite 8 + TypeScript ~6.0.2 + Tailwind v4.3.3**
  (`web/package.json`), replacing Jinja2 templates + hand-rolled DOM
  manipulation in `static/app.js`.
- **Why React and not something lighter (Preact, htmx, Alpine.js, Lit):**
  the decision was made looking past M1.5 to **M4 (AR-assisted
  placement)**, which is expected to need Three.js (or `react-three-fiber`)
  for overlaying 3D placement guidance on the camera feed. Preact/htmx/
  Alpine are all reasonable fits for the UI complexity M1.5 alone needed
  (a stepper, a checklist, a couple of forms) — but each would mean either
  a second migration before M4, or bolting Three.js onto a framework that
  doesn't have a mature integration story for it. React's ecosystem
  (`react-three-fiber`, `@react-three/drei`) is the one that makes M4
  additive instead of another rewrite. This traded a heavier runtime and a
  build step for a stack that only needs to be chosen once across the
  project's remaining milestones.
- **Why not Lit** specifically (web components): rejected for the same
  reason as Alpine/htmx — no first-class Three.js binding layer, and
  Lit's fine-grained reactivity model doesn't buy anything here since the
  UI's actual hot path (camera frames) is deliberately kept **outside**
  any component framework's reactivity anyway (see next section) — so
  React's re-render cost, the usual argument against it vs. Lit/Preact,
  was never actually a consideration.

**The `InferenceEngine` architecture decision — the one that mattered most:**

The single highest-leverage design choice in M1.5 was keeping the camera
loop, WebSocket/HTTP inference calls, IoU tracker, temporal stabilizer,
checklist matching, and canvas drawing in one plain-TypeScript class
(`InferenceEngine`, `web/src/engine/engine.ts`) that lives **outside React's
render cycle entirely** — not a hook, not a component, just a class that a
page component instantiates once, hands a `<video>` and `<canvas>` element
to, and listens to via two callbacks (`onChecklist`, `onStatus`).

- `renderLoop()` runs on its own `requestAnimationFrame` chain: every frame,
  unconditionally draw the live video image plus whatever overlay boxes it
  currently has (`lastStabilized`). This loop never touches React state.
- `inferTick()` runs on an independent `setTimeout` cadence
  (`INFER_INTERVAL_MS = 150`, guarded by an `inferring` flag so a slow
  network round trip never queues a backlog of pending calls) — capture a
  downscaled frame, send it over the WebSocket (or HTTP fallback), get
  detections back, run them through the tracker/stabilizer/checklist
  matcher, and update `lastStabilized` in place.
- The **only** thing that crosses into React is a `Checklist` object and a
  connection-status string, pushed through `onChecklist`/`onStatus`
  callbacks whenever they actually change (checklist item flips from
  pending to matched, WebSocket drops to HTTP fallback, etc.) — not once
  per frame.

**Why this matters for performance:** the per-frame path (draw video,
capture+encode a JPEG, run the tracker/stabilizer, draw overlays) runs at
native browser speed with zero React overhead — no virtual DOM diffing, no
reconciliation, no component re-render, because React never even knows a
frame happened unless it changes the checklist. If the camera loop had
instead lived inside a `useEffect` driving `useState` on every tracked
box, every single frame — up to the camera's native ~5fps, or higher once a
better camera is swapped in — would trigger a full component re-render of
the page just to update canvas pixels a `<canvas>` element could have drawn
directly. Pulling the entire per-frame path out of React's render cycle is
what let the migration to a heavier framework (React, chosen for M4's sake
above) cost nothing on the one code path where frame-rate actually matters.
This is also the concrete answer to "isn't React overkill for a real-time
camera app" — the real-time part isn't React's problem at all.

**Subagent-Driven Development (SDD) — how the migration itself was
executed:**

The migration was run as a formal SDD process
(`.superpowers/sdd/2026-07-28-solder-sop-ui-modernization/`) rather than as
one long freeform session: a written implementation plan was broken into 14
discrete tasks, each executed by a **fresh subagent with no memory of prior
tasks**, followed by an independent task-review pass after every single
task before moving on. This is a meta-engineering-process story as much as
a UI story, and worth walking through on its own:

- **14 tasks, 13 completed, 1 deferred.** Tasks 1–13 covered: reconciling
  scope-creep from prior session work into the plan (Task 1), scaffolding
  Vite/React/TS/Tailwind (Task 2), porting the tracker/stabilizer/resistor
  utilities to typed, tested modules (Task 3), a pure checklist-matching +
  localStorage session store (Task 4), the `InferenceEngine` + canvas
  overlay renderer itself (Task 5), app shell/router/boards page (Task 6),
  the collect view + stepper (Task 7), the place view (Task 8), the done
  view (Task 9), the capture tool's camera/form UI (Task 10), the capture
  tool's batch queue + keyboard shortcuts (Task 11), wiring the SPA into
  FastAPI (Task 12, section below), and the optional Roboflow Workflow path
  (Task 13, section below). **Task 14 — verifying TensorRT is actually
  active on the Jetson inference server — was deferred**: it requires SSH
  access to `192.168.1.125` to inspect ONNX Runtime execution providers and
  test `trtexec` directly, which isn't something a sandboxed coding agent
  can do; it's flagged for the human partner to run directly on the Jetson
  (this is the same investigation queued as section 8, item #5).
- **Fresh subagent per task + review after each.** Every task ran in a
  clean context with only the plan and prior commits as history — no
  accumulated conversational drift across 14 tasks. A review pass ran after
  each task before starting the next, catching issues immediately rather
  than compounding them (e.g. Task 5's reviewer flagged missing touch-target
  sizing on a Reverse button, fixed same-task in `85097ac`; Task 11's
  reviewer caught the same class of issue on a batch-remove button, fixed in
  `b46e4f8`). Two reviewer **false positives** were also caught and
  adjudicated rather than blindly "fixed": Task 1's reviewer flagged
  endpoint scope creep that turned out to be required by existing frontend
  code, and Task 9's reviewer flagged a missing focus-visible style that
  was actually already covered by a global CSS rule.
- **Model selection by task complexity — the actual cost-optimization
  lever.** Not every task got the same model: mechanical, low-judgment
  tasks (porting existing JS logic to typed TS 1:1, scaffolding config)
  were assigned to a cheaper/faster model (Haiku-class), tasks requiring
  real integration judgment (wiring the camera loop, the SPA/FastAPI
  serving boundary, the Workflow fallback logic) went to a mid-tier model
  (Sonnet-class), and the final whole-branch review — the single
  highest-stakes pass, checking all 14 tasks' combined diff for
  cross-cutting issues — used the most capable model (Opus-class). This
  is the same "biggest model only where the task actually needs it"
  principle as the two-model resistor pipeline in section 1: match
  capability to the actual difficulty of the sub-problem rather than
  paying frontier-model cost for mechanical work.
- **Final whole-branch review** (after all 14 tasks): 0 Critical, 3
  Important, 5 Minor findings across the full diff. Two of the three
  Important findings were fixed immediately in a follow-up commit
  (`6cea4b9`, see below); the third (resistor-only checklist matching) was
  triaged as a known, non-blocking limitation matching the current board
  and inference pipeline, not a regression introduced by the migration.
  Verdict: ready to merge.

**The SPA-from-FastAPI serving pattern (Task 12):**

Task 12 retired the Jinja2 templates and legacy JS entirely and wired the
built React app into the existing FastAPI process rather than standing up a
separate frontend server/CDN — the workbench runs on a LAN that may not
always reach the internet, so "one process, no external dependency to
serve the UI" mattered more than a conventional split frontend deployment.
The pattern, in `server/app.py`:

1. `vite build` outputs to `web/dist/` (hashed filenames under
   `web/dist/assets/`, e.g. `index-cpf-C9TY.js`).
2. FastAPI mounts `/assets` as a `StaticFiles` directory pointed at
   `web/dist/assets` — this serves the hashed JS/CSS bundles the built
   `index.html` references.
3. `/static` is left exactly as it was pre-migration, still serving board
   diagram images (`static/boards/`) — this mount is unrelated to the SPA
   build and intentionally wasn't folded into `/assets`.
4. A catch-all route, `GET /{full_path:path}`, returns `web/dist/index.html`
   for anything not matched by a more specific route — this is what lets
   client-side routing (`react-router-dom`) work on a hard page refresh or
   a direct link to e.g. `/collect/2`: the browser hits FastAPI, FastAPI has
   no route for `/collect/2`, the catch-all serves `index.html`, and
   `react-router-dom` takes over client-side from there.
5. **Registration order matters and is easy to get backwards**: the
   catch-all *must* be the last route FastAPI sees. Since FastAPI/Starlette
   matches routes in registration order, defining the catch-all before
   `/api/boards`, `/infer/full`, `/ws/infer`, etc. would swallow every one
   of those requests into "serve `index.html`" instead. `app.py` registers
   every API/WebSocket route first and the SPA catch-all as the literal
   last line in the file — a one-line reordering mistake here would have
   silently broken every API call while still "looking like" a working
   app (the page loads, it's just that nothing in it works).
6. FastAPI also fails fast at import time if `web/dist` doesn't exist
   (`RuntimeError("web/dist not found - build the frontend first...")`)
   rather than serving a confusing 404 later — a deliberate fail-loud choice
   for a solo/small-team project where "did you forget to build the
   frontend" is a much more likely failure than a genuinely missing route.

**Final review findings that mattered (`6cea4b9`):**

- **Step index bounds check.** `CollectPage`/`PlacePage` read a step index
  out of the URL (e.g. `/collect/7`); without a bounds check, a stale
  bookmarked or manually-edited URL pointing past the end of a board's step
  list would crash the page instead of degrading gracefully. Fixed by
  guarding both pages against an out-of-range index.
- **`comp_type` path traversal in `save-batch`.** The capture tool's batch
  save endpoint builds a filesystem path partly from a client-supplied
  `comp_type` field; without sanitization, a crafted value could traverse
  outside the intended capture directory. Notably **this bug predates
  M1.5** — it existed in the M1 capture tool — but wasn't caught until the
  M1.5 final whole-branch review looked at the capture routes with fresh
  eyes as part of reviewing everything touched (directly or adjacently) by
  the migration. A good example of a full-branch review catching a
  pre-existing issue that a narrower "review only what this PR touched"
  pass would have missed, simply because the capture code was in the diff's
  blast radius.

**The Roboflow Workflow path (Task 13):**

An optional, single-round-trip inference path added behind an environment
flag rather than replacing the existing two-model client-parallel pipeline:

- **Gated by `THROUGHLINE_WORKFLOW=1`.** `server/inference.py`'s
  `full_infer()` checks this flag first; if unset, behavior is completely
  unchanged from the pre-M1.5 parallel two-model path
  (`_full_infer_two_model()`).
- **What it does differently** (`server/workflow.py`): instead of the
  server firing two independent HTTP calls to the Jetson (body model, band
  model) and doing NMS/sort/correct/decode against the *whole frame's*
  coordinate space, it POSTs one request to the inference server's
  `/workflows/run` endpoint with a Workflow specification
  (`config/workflows/resistor-full.json`) that runs body detection, then
  **dynamically crops each detected body region**, then runs band
  classification **per crop**, all server-side, in one round trip. The
  response comes back as one JSON payload with a body list plus a
  per-body list of band predictions in crop-local coordinates — which is
  why `assemble_workflow_results()` reconstructs a synthetic "crop" bounding
  box (`{x1:0, y1:0, x2: body_width, y2: body_height}`) before reusing the
  exact same `nms_filter()` / `sort_bands_along_body()` / `correct_bands()`
  / `decode_bands()` pipeline that the two-model path already had — the
  band-processing domain logic from section 7 didn't need to change at all,
  only where the raw predictions came from.
- **Automatic fallback, not a hard switch.** `full_infer()` wraps the
  workflow call in a broad `except Exception` — any failure at all (bad
  response shape, network error, workflow not yet published on the Jetson)
  logs a message and falls straight through to the existing two-model path
  for that request. This makes the flag safe to flip on experimentally
  without risking a hard outage if the Workflow spec doesn't match what's
  actually deployed on the Jetson.
- **Still unverified against a live Jetson at time of writing.** The
  response-envelope parsing (`_norm_pred()`, the `outputs["bodies"]`/
  `outputs["bands"]` shape assumptions) was built and unit-tested against
  the *expected* Workflow response shape, but the SDD process couldn't
  reach the physical Jetson from its sandbox — this needs a manual
  end-to-end check with `THROUGHLINE_WORKFLOW=1` against the real
  `192.168.1.125:9001` endpoint before being trusted in production. Flagged
  explicitly in the task's own review notes as a follow-up, alongside one
  minor, non-blocking finding (an unused `BAND_PAD` constant carried over
  verbatim from the implementation brief).

**Build stats:**

- **18 commits** end to end (from the pre-migration baseline commit through
  the final review fixes).
- **96 tests**: 66 backend (pytest — inference pipeline, API routes, catalog
  data, workflow-response assembly) + 30 frontend (Vitest — tracker,
  stabilizer, checklist matching, session store).
- **Bundle size**: ~270KB JS + ~20KB CSS uncompressed, gzipping to ~85KB +
  ~5KB — small enough to load quickly even on a LAN with no CDN edge caching
  nearby.
- **Zero external CDN dependencies.** Fonts (`@fontsource-variable/inter`)
  are bundled as local `.woff2` assets rather than pulled from Google
  Fonts or similar at runtime, and there's no reliance on a JS CDN for
  React/Tailwind/etc. — everything ships in the single built bundle FastAPI
  serves locally. This was a deliberate constraint, not an accident: the
  workbench this app runs on is on a LAN that isn't guaranteed to have
  internet access, so any runtime dependency on an external host would be a
  latent failure mode that only shows up the day the shop's internet is
  down and someone still needs to assemble a board.

---

## 11. M2 — Microscope-Assisted Placement & Multi-Part Support

M2's goal: instead of just verifying parts during collection, use the
microscope camera *during placement* to identify which part the builder is
holding and show them exactly where it goes on the board. This session also
expanded the system from resistor-only to multi-component support (LEDs,
buttons, resistors) and added a second real board recipe.

### PlacePage camera scanning — the core M2 feature

The placement page (`web/src/pages/PlacePage.tsx`) now integrates the same
`InferenceEngine` used on the collection page. When a builder holds a part
under the USB microscope during the placement phase:

1. **Camera panel** at the top of the right column shows the live microscope
   feed with a status indicator (green dot = WebSocket live, yellow = HTTP
   fallback, red = camera error, grey = starting).
2. **InferenceEngine runs detection** on each frame. When it matches a
   detected component to a part in the current step's parts list (via the
   same checklist-matching logic from collection), it fires an
   `onChecklist` callback.
3. **Auto-focus**: the matching part's marker on the board diagram
   highlights with a `focus-marker` animation — three concentric expanding
   rings (`focus-ripple`) plus a breathing scale/glow (`focus-breathe`).
   A placement-hint tooltip appears below the marker with beginner-friendly
   instructions (e.g. "Long leg (+) into E19, short leg (flat side) into
   F19" for an LED).
4. **Manual fallback**: builders can also tap any part in the parts list to
   manually focus its board location, without needing camera detection.
5. **Stale-closure guard**: the `onChecklist` callback captures `placed`
   state via a `placedRef` ref that stays in sync through a dedicated
   `useEffect`, avoiding a common React closure bug where the callback
   would see a stale snapshot of which parts are already placed.

### Step-based part visibility

Parts from future steps are hidden entirely from the board diagram. Parts
from prior (completed) steps render as ghost markers — smaller (h-9 w-9 vs.
h-11 w-11), 50% opacity, muted colors, non-interactive. Current step parts
are fully interactive with three visual states:

- **Not placed + not focused**: pulsing ring animation (`animate-pulse-ring`),
  warning-colored border
- **Not placed + focused** (detected or tapped): focus-marker animation
  with placement hint tooltip
- **Placed**: solid accent checkmark with pop-in animation
  (`animate-pop-in`)

### Manual check-off — handling non-detectable parts

Not every part type has a working CV model yet (buttons have no detection
model). The "I placed it" button on each part in the parts list lets
builders manually mark parts as placed. This coexists with camera-based
detection: detectable parts (resistors, LEDs) can be auto-identified under
the microscope, while non-detectable parts (buttons) fall back to manual
confirmation. The system stores placement state in `sessionStore` per step,
surviving page refreshes.

### YOLO26 body model — multi-component detection

The body detection model was upgraded from `resistor-body/1` (RF-DETR,
resistor-only) to `bryans-workspace-jdkwb/component-body-2-yolo26n-t1`
(YOLO26 Nano, detects resistors and LEDs). Updated in:

- `server/inference.py` line 12: `BODY_MODEL` constant
- `config/parts-catalog.yaml`: both `resistor.detect_model` and
  `led.detect_model` now point to the same YOLO26 model

**LED color comes from the body model's class labels** — the model outputs
per-color classes like `red led body`, `blue led body`, `yellow led body`,
`white led body` (green LED class still needs to be added to the training
data). This means LED verification doesn't need a second metadata model at
all — unlike resistors, which need the band-classification pass, LEDs are
simple enough that a single detection model can identify both presence and
color in one shot. The catalog reflects this: `led.metadata_model` is
`null` and `led.verify_by` is `color`, matched directly from the body
model's class label.

The band color classification model remains unchanged at
`resistor-band-color-jdshk/6` (RF-DETR Nano v6) — it only runs on
detected resistor crops, not LEDs.

### Traffic Light board recipe

A new board (`config/boards/traffic-light.yaml`) with a hand-drawn SVG
diagram (`static/boards/traffic-light.svg`): 3 colored LEDs, 3 tactile
buttons, 3 resistors (2K/1K/4.7K) on a 30-row breadboard. Three steps
(Red Circuit, Yellow Circuit, Green Circuit), each placing one button,
one resistor, and one LED. Placement hints written for beginners — "long
leg" / "short leg" / "flat side" instead of anode/cathode, with specific
hole positions for each leg.

### Beginner-friendly placement hints

All placement text was rewritten to avoid jargon:
- LEDs: "Long leg (+) into E19, short leg (flat side) into F19" instead of
  "anode into E19, cathode into F19"
- Resistors: band colors listed in the hint text ("bands: red, black, red,
  gold") so the builder can visually verify they have the right resistor
- Buttons: pin positions spelled out ("pins into D1, D3, H1, H3")

### Milestone status

| Milestone | Status | Summary |
|---|---|---|
| M1: Guided Collection + Manual Placement | Done | Recipe selection, live microscope detection, tracking, checklist, placement view, manual confirm |
| M1.5: UI Modernization | Done | React 19 SPA, InferenceEngine, WebSocket inference, async rendering |
| M2: Microscope-Assisted Placement | Done | PlacePage camera scanning, auto-focus on detected parts, placement hints, manual check-off |
| M3: Overhead Camera Auto-Detection | Not started | Needs Reolink overhead camera + ArUco markers to auto-detect placement |
| M4: Polish / AR / Three.js | Partially started | LED body detection done (YOLO26); 3D guides, AR overlay, CAD import pending |
