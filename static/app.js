// static/app.js

const COLLECT = "COLLECT_PARTS";
const PLACE = "PLACE_PARTS";
const TEMPORAL_WINDOW = 5;
const TEMPORAL_QUORUM = 3;
const INFER_EVERY_N = 5;

class ThroughLineApp {
  constructor(recipe, catalog) {
    this.recipe = recipe;
    this.catalog = catalog;
    this.stepIndex = 0;
    this.state = COLLECT;
    this.tracker = new SimpleTracker(0.3, 10);
    this.checklist = {};      // partId -> {status, trackId, value, bands}
    this.valueHistory = {};   // trackId -> [{value, bands}, ...]
    this.video = null;
    this.canvas = null;
    this.ctx = null;
    this.stream = null;
    this.ws = null;
    this.inferring = false;
    this.frameCount = 0;
    this.lastParts = [];
    this.lastStabilized = [];
    this.initStep();
  }

  currentStep() {
    return this.recipe.steps[this.stepIndex];
  }

  initStep() {
    const step = this.currentStep();
    this.checklist = {};
    this.valueHistory = {};
    this.tracker.reset();
    this.lastParts = [];
    this.lastStabilized = [];
    this.frameCount = 0;
    for (const part of step.parts) {
      this.checklist[part.id] = { status: "pending", trackId: null, value: null, bands: [] };
    }
    this.renderChecklist();
    this.updateConfirmButton();
  }

  async startCamera(videoEl, canvasEl) {
    this.video = videoEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1600 }, height: { ideal: 1200 } }
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.canvas.width = this.video.videoWidth;
      this.canvas.height = this.video.videoHeight;
      this.connectWebSocket();
      this.renderLoop();
      this.inferenceLoop();
    } catch (err) {
      console.error("Camera error:", err);
      document.getElementById("camera-error").textContent =
        "Could not access camera: " + err.message;
    }
  }

  connectWebSocket() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    this.ws = new WebSocket(`${proto}//${location.host}/ws/infer`);
    this.ws.binaryType = "arraybuffer";
    this.ws.onclose = () => {
      this.ws = null;
    };
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  renderLoop() {
    if (!this.stream || this.state !== COLLECT) return;
    this.drawDetections(this.lastStabilized);
    requestAnimationFrame(() => this.renderLoop());
  }

  async inferenceLoop() {
    if (!this.stream || this.state !== COLLECT) return;

    this.frameCount++;
    if (this.frameCount % INFER_EVERY_N === 0 && !this.inferring) {
      this.inferring = true;
      try {
        await this.runInference();
      } catch (err) {
        console.error("Inference error:", err);
      }
      this.inferring = false;
    }

    setTimeout(() => this.inferenceLoop(), 33);
  }

  captureFrameBlob() {
    return new Promise(resolve => {
      const tmpCanvas = document.createElement("canvas");
      const scale = 640 / this.video.videoWidth;
      tmpCanvas.width = 640;
      tmpCanvas.height = Math.round(this.video.videoHeight * scale);
      const tmpCtx = tmpCanvas.getContext("2d");
      tmpCtx.drawImage(this.video, 0, 0, tmpCanvas.width, tmpCanvas.height);
      tmpCanvas.toBlob(resolve, "image/jpeg", 0.65);
    });
  }

  captureFrame() {
    const tmpCanvas = document.createElement("canvas");
    const scale = 640 / this.video.videoWidth;
    tmpCanvas.width = 640;
    tmpCanvas.height = Math.round(this.video.videoHeight * scale);
    const tmpCtx = tmpCanvas.getContext("2d");
    tmpCtx.drawImage(this.video, 0, 0, tmpCanvas.width, tmpCanvas.height);
    return tmpCanvas.toDataURL("image/jpeg", 0.65);
  }

  async runInference() {
    let parts;

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      parts = await this.inferViaWebSocket();
    } else {
      parts = await this.inferViaHTTP();
    }

    if (!parts || parts.length === 0) {
      this.tracker.update([]);
      this.lastStabilized = [];
      return;
    }

    const scaleX = this.canvas.width / 640;
    const scaleY = this.canvas.height / (Math.round(this.video.videoHeight * (640 / this.video.videoWidth)));
    const scaled = parts.map(p => ({
      ...p,
      x1: Math.round(p.x1 * scaleX), y1: Math.round(p.y1 * scaleY),
      x2: Math.round(p.x2 * scaleX), y2: Math.round(p.y2 * scaleY),
    }));

    const tracked = this.tracker.update(scaled);
    const stabilized = this.stabilize(tracked);
    this.matchToChecklist(stabilized);
    this.lastStabilized = stabilized;
  }

  async inferViaWebSocket() {
    const blob = await this.captureFrameBlob();
    const buffer = await blob.arrayBuffer();
    this.ws.send(buffer);

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.ws.onmessage = null;
        reject(new Error("WebSocket inference timeout"));
      }, 10000);

      this.ws.onmessage = (event) => {
        clearTimeout(timeout);
        this.ws.onmessage = null;
        const data = JSON.parse(event.data);
        resolve(data.parts || []);
      };
    });
  }

  async inferViaHTTP() {
    const frameData = this.captureFrame();
    const res = await fetch("/infer/full", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frame: frameData }),
    });
    const data = await res.json();
    return data.parts || [];
  }

  stabilize(tracked) {
    return tracked.map(det => {
      const tid = det.trackId;
      if (!this.valueHistory[tid]) this.valueHistory[tid] = [];
      this.valueHistory[tid].push({ value: det.value, bands: det.bands || [] });
      if (this.valueHistory[tid].length > TEMPORAL_WINDOW) {
        this.valueHistory[tid].shift();
      }

      const counts = {};
      const latestBands = {};
      for (const entry of this.valueHistory[tid]) {
        const key = entry.value || "__null__";
        counts[key] = (counts[key] || 0) + 1;
        latestBands[key] = entry.bands;
      }

      let bestVal = null;
      let bestCount = 0;
      for (const [val, cnt] of Object.entries(counts)) {
        if (cnt >= TEMPORAL_QUORUM && cnt > bestCount) {
          bestVal = val === "__null__" ? null : val;
          bestCount = cnt;
        }
      }

      return { ...det, stableValue: bestVal, stableBands: latestBands[bestVal || "__null__"] || [] };
    });
  }

  matchToChecklist(tracked) {
    const step = this.currentStep();
    const neededParts = step.parts;

    for (const det of tracked) {
      if (!det.stableValue) continue;

      for (const part of neededParts) {
        const entry = this.checklist[part.id];
        if (entry.status === "green" && entry.trackId === det.trackId) break;
        if (entry.status !== "pending") continue;
        if (part.type === "resistor" && det.stableValue === part.value) {
          entry.status = "green";
          entry.trackId = det.trackId;
          entry.value = det.stableValue;
          entry.bands = det.stableBands;
          break;
        }
      }
    }

    const activeTrackIds = new Set(tracked.map(t => t.trackId));
    for (const part of neededParts) {
      const entry = this.checklist[part.id];
      if (entry.status === "green" && entry.trackId && !activeTrackIds.has(entry.trackId)) {
        // Track lost — tracker's maxAge handles grace period
      }
    }

    this.renderChecklist();
    this.updateConfirmButton();
  }

  getPartStatus(det) {
    const step = this.currentStep();
    if (!det.stableValue) return "yellow";
    for (const part of step.parts) {
      if (part.type === "resistor" && det.stableValue === part.value) return "green";
    }
    return "red";
  }

  drawDetections(tracked) {
    this.ctx.drawImage(this.video, 0, 0);
    if (!tracked || tracked.length === 0) return;

    const COLORS = { green: "#00d4aa", red: "#ff4444", yellow: "#ffaa00" };
    const BAND_COLORS = {
      black: "#222", brown: "#8B4513", red: "#dc0000", orange: "#ff8000",
      yellow: "#ffff00", green: "#00b000", blue: "#0050ff", violet: "#8000a0",
      grey: "#888", white: "#fff", gold: "#daa520", silver: "#c0c0c0",
    };

    for (const det of tracked) {
      const status = this.getPartStatus(det);
      const color = COLORS[status];

      this.ctx.strokeStyle = color;
      this.ctx.lineWidth = 3;
      this.ctx.strokeRect(det.x1, det.y1, det.x2 - det.x1, det.y2 - det.y1);

      const label = det.stableValue
        ? `#${det.trackId} ${det.stableValue}`
        : `#${det.trackId} ?`;
      this.ctx.font = "bold 18px system-ui";
      this.ctx.fillStyle = color;
      this.ctx.fillText(label, det.x1, det.y1 - 28);

      const bands = det.stableBands || [];
      let bx = det.x1;
      const by = det.y1 - 22;
      for (const b of bands) {
        this.ctx.fillStyle = BAND_COLORS[b] || "#888";
        this.ctx.fillRect(bx, by, 14, 16);
        this.ctx.strokeStyle = "#fff";
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(bx, by, 14, 16);
        bx += 17;
      }
    }
  }

  renderChecklist() {
    const list = document.getElementById("parts-checklist");
    if (!list) return;
    const step = this.currentStep();
    list.innerHTML = step.parts.map(part => {
      const entry = this.checklist[part.id];
      return `<li>
        <span class="status ${entry.status}"></span>
        <strong>${part.id}</strong>
        <span>${part.type} ${part.value || ""}</span>
        ${entry.status === "green"
          ? `<button class="btn btn-secondary btn-sm" onclick="app.uncheckPart('${part.id}')">Remove</button>`
          : ""}
      </li>`;
    }).join("");
  }

  uncheckPart(partId) {
    this.checklist[partId] = { status: "pending", trackId: null, value: null, bands: [] };
    this.renderChecklist();
    this.updateConfirmButton();
  }

  updateConfirmButton() {
    const btn = document.getElementById("confirm-btn");
    if (!btn) return;
    const allGreen = Object.values(this.checklist).every(e => e.status === "green");
    btn.disabled = !allGreen;
  }

  confirmParts() {
    this.stopCamera();
    this.state = PLACE;
    window.location.href = `/board/${this.recipe.slug}/place?step=${this.stepIndex}`;
  }
}

let app = null;

function initCollect(recipe, catalog) {
  app = new ThroughLineApp(recipe, catalog);
  const video = document.getElementById("microscope-video");
  const canvas = document.getElementById("microscope-canvas");
  if (video && canvas) {
    app.startCamera(video, canvas);
  }
}
