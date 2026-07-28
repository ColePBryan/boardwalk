"""Dataset capture routes and logic.

Handles multi-component image capture with inference-assisted labeling
for resistors and manual labeling for other component types.
"""

import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from fastapi import APIRouter, Body
from fastapi.responses import HTMLResponse, JSONResponse

from server.inference import (
    BAND_CONFIDENCE,
    BAND_MODEL,
    BODY_CONFIDENCE,
    BODY_MODEL,

    correct_bands,
    decode_bands,
    decode_frame,
    nms_filter,
    sort_bands_along_body,
    strip_band_suffix,
)

import infer

router = APIRouter(prefix="/capture")

DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset"

VALUE_TO_BANDS = {
    "1": ["brown", "black", "gold", "gold"],
    "2.2": ["red", "red", "gold", "gold"],
    "3.3": ["orange", "orange", "gold", "gold"],
    "4.7": ["yellow", "violet", "gold", "gold"],
    "10": ["brown", "black", "black", "gold"],
    "22": ["red", "red", "black", "gold"],
    "47": ["yellow", "violet", "black", "gold"],
    "68": ["blue", "grey", "black", "gold"],
    "100": ["brown", "black", "brown", "gold"],
    "120": ["brown", "red", "brown", "gold"],
    "220": ["red", "red", "brown", "gold"],
    "330": ["orange", "orange", "brown", "gold"],
    "470": ["yellow", "violet", "brown", "gold"],
    "560": ["green", "blue", "brown", "gold"],
    "680": ["blue", "grey", "brown", "gold"],
    "1K": ["brown", "black", "red", "gold"],
    "2K": ["red", "black", "red", "gold"],
    "2.2K": ["red", "red", "red", "gold"],
    "3.3K": ["orange", "orange", "red", "gold"],
    "4.7K": ["yellow", "violet", "red", "gold"],
    "5.6K": ["green", "blue", "red", "gold"],
    "10K": ["brown", "black", "orange", "gold"],
    "22K": ["red", "red", "orange", "gold"],
    "47K": ["yellow", "violet", "orange", "gold"],
    "100K": ["brown", "black", "yellow", "gold"],
    "220K": ["red", "red", "yellow", "gold"],
    "470K": ["yellow", "violet", "yellow", "gold"],
    "1M": ["brown", "black", "green", "gold"],
    "10M": ["brown", "black", "blue", "gold"],
}

BANDS_TO_VALUE = {tuple(v): k for k, v in VALUE_TO_BANDS.items()}

BAND_PAD = 20


@router.get("/values")
async def get_values():
    return {"values": VALUE_TO_BANDS, "bands_to_value": {
        json.dumps(v): k for k, v in VALUE_TO_BANDS.items()
    }}


@router.post("/infer-bands")
async def infer_bands(frame: str = Body(..., embed=True)):
    try:
        img = decode_frame(frame)
    except Exception:
        return JSONResponse({"error": "invalid frame"}, status_code=400)
    if img is None:
        return JSONResponse({"error": "could not decode"}, status_code=400)

    with ThreadPoolExecutor(max_workers=2) as pool:
        body_future = pool.submit(infer.infer, img, BODY_MODEL, BODY_CONFIDENCE)
        band_future = pool.submit(infer.infer, img, BAND_MODEL, BAND_CONFIDENCE)
        body_preds = body_future.result()
        band_preds = band_future.result()

    if not body_preds:
        return {"bodies": [], "bands": [], "raw_bands": []}

    results = []
    for body in body_preds:
        x1, y1, x2, y2 = body["x1"], body["y1"], body["x2"], body["y2"]
        filtered = [
            p for p in band_preds
            if (x1 - BAND_PAD) <= p["cx"] <= (x2 + BAND_PAD)
            and (y1 - BAND_PAD) <= p["cy"] <= (y2 + BAND_PAD)
        ]
        filtered = nms_filter(filtered)
        filtered = sort_bands_along_body(filtered, body)

        raw_colors = [strip_band_suffix(p["class"]) for p in filtered]
        corrected, was_reversed = correct_bands(raw_colors)
        if was_reversed:
            filtered = list(reversed(filtered))
            raw_colors = list(reversed(raw_colors))
        value = decode_bands(corrected)
        print(f"[infer-bands] body={x2-x1}x{y2-y1} raw={raw_colors} rev={was_reversed} corrected={corrected} value={value}", flush=True)

        results.append({
            "body": {
                "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                "confidence": body["confidence"],
            },
            "band_boxes": [
                {"x1": p["x1"], "y1": p["y1"], "x2": p["x2"], "y2": p["y2"],
                 "class": strip_band_suffix(p["class"]),
                 "confidence": p["confidence"]}
                for p in filtered
            ],
            "inferred_colors": raw_colors,
            "corrected_colors": corrected,
            "inferred_value": value,
        })

    return {"results": results}


@router.post("/save-batch")
async def save_batch(items: list = Body(..., embed=True)):
    saved = []
    for item in items:
        comp_type = item["type"]
        metadata_key = item.get("metadata", "unknown")
        safe_key = metadata_key.replace("/", "_").replace(" ", "_")

        comp_dir = DATASET_DIR / comp_type / safe_key
        comp_dir.mkdir(parents=True, exist_ok=True)

        existing = list(comp_dir.glob("*.jpg"))
        idx = len(existing)

        try:
            img = decode_frame(item["frame"])
        except Exception:
            saved.append({"error": f"bad frame for item {len(saved)}"})
            continue

        fname = f"{idx:04d}.jpg"
        img_path = comp_dir / fname
        cv2.imwrite(str(img_path), img)

        annotation = {
            "type": comp_type,
            "metadata": metadata_key,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }

        if comp_type == "resistor":
            annotation["bands"] = item.get("bands", [])
            annotation["inferred_bands"] = item.get("inferred_bands", [])
            annotation["value"] = item.get("value")
            if "band_boxes" in item:
                annotation["band_boxes"] = item["band_boxes"]

        elif comp_type == "led":
            annotation["color"] = item.get("color")
        elif comp_type == "capacitor":
            annotation["subtype"] = item.get("subtype")
            annotation["value"] = item.get("value")
        else:
            annotation["notes"] = item.get("notes", "")

        anno_path = comp_dir / f"{idx:04d}.json"
        with open(anno_path, "w") as f:
            json.dump(annotation, f, indent=2)

        saved.append({
            "path": str(img_path.relative_to(DATASET_DIR)),
            "annotation": str(anno_path.relative_to(DATASET_DIR)),
        })

    return {"saved": saved, "count": len(saved)}


@router.get("/stats-view", response_class=HTMLResponse)
async def stats_view():
    data = await dataset_stats()
    rows = ""
    for comp_type, meta_counts in data["types"].items():
        for meta, count in meta_counts.items():
            rows += f"<tr><td>{comp_type}</td><td>{meta}</td><td>{count}</td></tr>"
    if not rows:
        rows = '<tr><td colspan="3" style="color:#666;">No images yet</td></tr>'
    return f"""
    <title>Dataset Stats</title>
    <link rel="stylesheet" href="/static/style.css">
    <div id="app">
      <header><h1><a href="/">ThroughLine</a></h1>
        <nav style="display:flex;gap:1rem;margin-bottom:0.5rem;">
          <a href="/" style="color:#888;">Boards</a>
          <a href="/capture" style="color:#888;">Capture</a>
        </nav>
      </header>
      <h2>Dataset Statistics</h2>
      <p>Total images: {data["total"]}</p>
      <table style="width:100%;margin-top:1rem;border-collapse:collapse;">
        <tr style="border-bottom:1px solid #444;"><th style="text-align:left;padding:0.5rem;">Type</th>
            <th style="text-align:left;padding:0.5rem;">Label</th>
            <th style="text-align:left;padding:0.5rem;">Count</th></tr>
        {rows}
      </table>
      <p style="margin-top:1rem;"><a href="/capture" style="color:#00d4aa;">Back to Capture</a></p>
    </div>"""


@router.get("/stats")
async def dataset_stats():
    if not DATASET_DIR.exists():
        return {"types": {}, "total": 0}

    stats = {}
    total = 0
    for type_dir in sorted(DATASET_DIR.iterdir()):
        if not type_dir.is_dir():
            continue
        type_name = type_dir.name
        type_stats = {}
        for meta_dir in sorted(type_dir.iterdir()):
            if not meta_dir.is_dir():
                continue
            count = len(list(meta_dir.glob("*.jpg")))
            type_stats[meta_dir.name] = count
            total += count
        if type_stats:
            stats[type_name] = type_stats

    return {"types": stats, "total": total}
