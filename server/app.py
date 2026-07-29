# server/app.py
import json
import os
from pathlib import Path

import cv2
import numpy as np
import yaml
from fastapi import Body, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from server.api import router as api_router
from server.capture import router as capture_router
from starlette.websockets import WebSocket, WebSocketDisconnect

from server.inference import decode_frame, detect_bodies, extract_metadata, full_infer

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
STATIC = ROOT / "static"

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def generic_error(request: Request, exc: Exception):
    return JSONResponse({"error": str(exc)}, status_code=500)


app.include_router(capture_router)
app.include_router(api_router)
app.mount("/static", StaticFiles(directory=str(STATIC)), name="static")


@app.post("/infer/detect")
async def infer_detect(frame: str = Body(..., embed=True)):
    try:
        img = decode_frame(frame)
    except Exception:
        return JSONResponse({"error": "invalid frame data"}, status_code=400)
    if img is None:
        return JSONResponse({"error": "could not decode image"}, status_code=400)
    detections = detect_bodies(img)
    return {"detections": detections}


@app.post("/infer/metadata")
async def infer_metadata(
    frame: str = Body(...),
    bodies: str = Body(...),
):
    try:
        img = decode_frame(frame)
    except Exception:
        return JSONResponse({"error": "invalid frame data"}, status_code=400)
    if img is None:
        return JSONResponse({"error": "could not decode image"}, status_code=400)
    body_list = json.loads(bodies) if isinstance(bodies, str) else bodies
    parts = extract_metadata(img, body_list)
    return {"parts": parts}


@app.post("/infer/full")
async def infer_full(frame: str = Body(..., embed=True)):
    try:
        img = decode_frame(frame)
    except Exception:
        return JSONResponse({"error": "invalid frame data"}, status_code=400)
    if img is None:
        return JSONResponse({"error": "could not decode image"}, status_code=400)
    parts = full_infer(img)
    return {"parts": parts}


@app.websocket("/ws/infer")
async def ws_infer(ws: WebSocket):
    await ws.accept()
    try:
        while True:
            data = await ws.receive_bytes()
            arr = np.frombuffer(data, dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is None:
                await ws.send_json({"error": "could not decode image"})
                continue
            parts = full_infer(img)
            await ws.send_json({"parts": parts})
    except WebSocketDisconnect:
        pass


WEB_DIST = ROOT / "web" / "dist"

if not WEB_DIST.exists():
    raise RuntimeError(
        "web/dist not found - build the frontend first: npm --prefix web run build"
    )

app.mount("/assets", StaticFiles(directory=str(WEB_DIST / "assets")), name="spa-assets")


@app.get("/{full_path:path}", include_in_schema=False)
async def spa(full_path: str):
    return FileResponse(WEB_DIST / "index.html")
