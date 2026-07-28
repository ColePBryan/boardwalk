# server/app.py
import html
import json
import os
from pathlib import Path

import cv2
import numpy as np
import yaml
from fastapi import Body, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from server.api import router as api_router
from server.capture import router as capture_router
from server.recipes import list_boards, load_catalog, load_recipe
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
    return HTMLResponse(
        f"<h2>Error</h2><p>{html.escape(str(exc))}</p><a href='/'>Back to boards</a>",
        status_code=500,
    )


app.include_router(capture_router)
app.include_router(api_router)
app.mount("/static", StaticFiles(directory=str(STATIC)), name="static")
templates = Jinja2Templates(directory=str(Path(__file__).parent / "templates"))


@app.get("/", response_class=HTMLResponse)
async def recipe_list(request: Request):
    return templates.TemplateResponse(request, "recipes.html", {
        "boards": list_boards(),
    })


@app.get("/board/{slug}", response_class=HTMLResponse)
async def board_view(request: Request, slug: str):
    recipe = load_recipe(slug)
    if recipe is None:
        return HTMLResponse("Board not found", status_code=404)
    catalog = load_catalog()
    return templates.TemplateResponse(request, "collect.html", {
        "recipe": recipe,
        "catalog": catalog,
        "slug": slug,
        "step_index": 0,
    })


@app.get("/board/{slug}/place", response_class=HTMLResponse)
async def place_view(request: Request, slug: str, step: int = 0):
    recipe = load_recipe(slug)
    if recipe is None:
        return HTMLResponse("Board not found", status_code=404)
    catalog = load_catalog()
    return templates.TemplateResponse(request, "place.html", {
        "recipe": recipe,
        "catalog": catalog,
        "slug": slug,
        "step_index": step,
        "is_last_step": step >= len(recipe["steps"]) - 1,
    })


@app.get("/board/{slug}/collect", response_class=HTMLResponse)
async def collect_next(request: Request, slug: str, step: int = 0):
    recipe = load_recipe(slug)
    if recipe is None:
        return HTMLResponse("Board not found", status_code=404)
    if step >= len(recipe["steps"]):
        return templates.TemplateResponse(request, "done.html", {
            "recipe": recipe,
        })
    catalog = load_catalog()
    return templates.TemplateResponse(request, "collect.html", {
        "recipe": recipe,
        "catalog": catalog,
        "slug": slug,
        "step_index": step,
    })


@app.get("/capture", response_class=HTMLResponse)
async def capture_view(request: Request):
    return templates.TemplateResponse(request, "capture.html", {})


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
