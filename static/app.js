// static/app.js

const COLLECT = "COLLECT_PARTS";
const PLACE = "PLACE_PARTS";
const TEMPORAL_WINDOW = 5;
const TEMPORAL_QUORUM = 3;

class ThroughLineApp {
  constructor(recipe, catalog) {
    this.recipe = recipe;
    this.catalog = catalog;
    this.stepIndex = 0;
    this.state = COLLECT;
    this.tracker = new SimpleTracker(0.3, 10);
    this.checklist = {};      // partId -> {status, trackId, value, bands}
    this.valueHistory = {};   // trackId -> [{value, bands}, ...]
    this.inferring = false;
    this.video = null;
    this.canvas = null;
    this.ctx = null;
    this.stream = null;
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
      this.loop();
    } catch (err) {
      console.error("Camera error:", err);
      document.getElementById("camera-error").textContent =
        "Could not access camera: " + err.message;
    }
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
  }

  async loop() {
    if (!this.stream || this.state !== COLLECT) return;

    this.ctx.drawImage(this.video, 0, 0);

    if (!this.inferring) {
      this.inferring = true;
      try {
        await this.runInference();
      } catch (err) {
        console.error("Inference error:", err);
      }
      this.inferring = false;
    }

    requestAnimationFrame(() => this.loop());
  }

  captureFrame() {
    const tmpCanvas = document.createElement("canvas");
    const scale = 640 / this.video.videoWidth;
    tmpCanvas.width = 640;
    tmpCanvas.height = Math.round(this.video.videoHeight * scale);
    const tmpCtx = tmpCanvas.getContext("2d");
    tmpCtx.drawImage(this.video, 0, 0, tmpCanvas.width, tmpCanvas.height);
    return tmpCanvas.toDataURL("image/jpeg", 0.85);
  }

  async runInference() {
    const frameData = this.captureFrame();

    // Stage 1: detect bodies
    const detectRes = await fetch("/infer/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frame: frameData }),
    });
    const { detections } = await detectRes.json();

    if (!detections || detections.length === 0) {
      this.ctx.drawImage(this.video, 0, 0);
      return;
    }

    // Stage 2: get metadata (single call)
    const metaRes = await fetch("/infer/metadata", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frame: frameData, bodies: JSON.stringify(detections) }),
    });
    const { parts } = await metaRes.json();

    // Scale detections back to display resolution
    const scaleX = this.canvas.width / 640;
    const scaleY = this.canvas.height / (Math.round(this.video.videoHeight * (640 / this.video.videoWidth)));
    const scaled = parts.map(p => ({
      ...p,
      x1: Math.round(p.x1 * scaleX), y1: Math.round(p.y1 * scaleY),
      x2: Math.round(p.x2 * scaleX), y2: Math.round(p.y2 * scaleY),
    }));

    // Track
    const tracked = this.tracker.update(scaled);

    // Temporal stabilization
    const stabilized = this.stabilize(tracked);

    // Match to checklist
    this.matchToChecklist(stabilized);

    // Draw
    this.drawDetections(stabilized);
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

      // Find a pending checklist item that matches
      for (const part of neededParts) {
        const entry = this.checklist[part.id];
        if (entry.status === "green" && entry.trackId === det.trackId) break; // already matched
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

    // Check for tracks that left the frame (age > maxAge) — revert their checklist slots
    const activeTrackIds = new Set(tracked.map(t => t.trackId));
    for (const part of neededParts) {
      const entry = this.checklist[part.id];
      if (entry.status === "green" && entry.trackId && !activeTrackIds.has(entry.trackId)) {
        // Track lost — but don't revert immediately, tracker has maxAge buffer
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

      // Label
      const label = det.stableValue
        ? `#${det.trackId} ${det.stableValue}`
        : `#${det.trackId} ?`;
      this.ctx.font = "bold 18px system-ui";
      this.ctx.fillStyle = color;
      this.ctx.fillText(label, det.x1, det.y1 - 28);

      // Band color indicators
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
    // Transition to placement view via HTMX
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
