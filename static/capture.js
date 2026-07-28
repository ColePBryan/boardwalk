const ALL_COLORS = [
  "black", "brown", "red", "orange", "yellow",
  "green", "blue", "violet", "grey", "white",
  "gold", "silver"
];

const COLOR_HEX = {
  black: "#222", brown: "#8B4513", red: "#dc0000", orange: "#ff8000",
  yellow: "#ffff00", green: "#00b000", blue: "#0050ff", violet: "#8000a0",
  grey: "#888", white: "#fff", gold: "#daa520", silver: "#c0c0c0",
};

const COLOR_VALUES = {
  black: 0, brown: 1, red: 2, orange: 3, yellow: 4,
  green: 5, blue: 6, violet: 7, grey: 8, white: 9,
};

const MULTIPLIERS = {
  black: 1, brown: 10, red: 100, orange: 1000, yellow: 10000,
  green: 100000, blue: 1000000, gold: 0.1, silver: 0.01,
};

const TOLERANCES = ["gold", "silver", "brown", "red", "green", "blue", "violet", "grey"];
const DIGIT_COLORS = Object.keys(COLOR_VALUES);
const MULT_COLORS = Object.keys(MULTIPLIERS);

const COLOR_MODES = {
  normal:      { label: "Normal",         filter: "none" },
  saturate:    { label: "High Saturation", filter: "saturate(3)" },
  contrast:    { label: "High Contrast",  filter: "contrast(2) saturate(1.5)" },
  grayscale:   { label: "Grayscale",      filter: "grayscale(1)" },
  hue90:       { label: "Hue +90°",       filter: "hue-rotate(90deg)" },
  hue180:      { label: "Hue +180°",      filter: "hue-rotate(180deg)" },
  warm:        { label: "Warm Shift",     filter: "sepia(0.6) saturate(2)" },
  invert:      { label: "Inverted",       filter: "invert(1)" },
};

let captureApp = null;

class CaptureApp {
  constructor() {
    this.video = document.getElementById("cap-video");
    this.canvas = document.getElementById("cap-canvas");
    this.ctx = this.canvas.getContext("2d");
    this.stream = null;
    this.frozen = false;
    this.frozenFrame = null;
    this.batch = [];
    this.inferenceData = null;
    this.valueLookup = {};
    this.bandsLookup = {};
    this.colorMode = "normal";
    this.capturing = false;

    this.initColorModes();
    this.initDropdowns();
    this.loadValueTable();
    this.startCamera();
    this.initKeyboardShortcuts();
    this.valueCounts = {};
    this.loadValueCounts();
  }

  initColorModes() {
    const sel = document.getElementById("color-mode");
    if (!sel) return;
    sel.innerHTML = Object.entries(COLOR_MODES)
      .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
      .join("");
    sel.addEventListener("change", () => {
      this.colorMode = sel.value;
      if (this.frozen) this.redrawFrozen();
    });
  }

  initDropdowns() {
    const selects = document.querySelectorAll(".band-select");
    selects.forEach((sel, i) => {
      let colors;
      if (i <= 1) colors = DIGIT_COLORS;
      else if (i === 2) colors = MULT_COLORS;
      else colors = TOLERANCES;

      sel.innerHTML = '<option value="">--</option>' +
        colors.map(c => `<option value="${c}">${c}</option>`).join("");
    });
    this.updateSwatches();
  }

  async loadValueTable() {
    try {
      const res = await fetch("/capture/values");
      const data = await res.json();
      this.valueLookup = data.values;
      this.bandsLookup = {};
      for (const [val, bands] of Object.entries(data.values)) {
        this.bandsLookup[JSON.stringify(bands)] = val;
      }
    } catch (e) {
      console.error("Failed to load value table:", e);
    }
  }

  async startCamera() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1600 }, height: { ideal: 1200 } }
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.canvas.width = this.video.videoWidth;
      this.canvas.height = this.video.videoHeight;
      this.drawLoop();
    } catch (err) {
      document.getElementById("cap-error").textContent = "Camera error: " + err.message;
    }
  }

  drawLoop() {
    if (!this.stream) return;
    if (!this.frozen) {
      const f = COLOR_MODES[this.colorMode];
      this.ctx.filter = f ? f.filter : "none";
      this.ctx.drawImage(this.video, 0, 0);
      this.ctx.filter = "none";
    }
    requestAnimationFrame(() => this.drawLoop());
  }

  redrawFrozen() {
    if (!this.frozenFrame) return;
    const img = new Image();
    img.onload = () => {
      const f = COLOR_MODES[this.colorMode];
      this.ctx.filter = f ? f.filter : "none";
      this.ctx.drawImage(img, 0, 0, this.canvas.width, this.canvas.height);
      this.ctx.filter = "none";
      if (this.inferenceData) this.drawInferenceOverlay(this.inferenceData);
    };
    img.src = this.frozenFrame;
  }

  captureFrame() {
    const tmp = document.createElement("canvas");
    const scale = 640 / this.video.videoWidth;
    tmp.width = 640;
    tmp.height = Math.round(this.video.videoHeight * scale);
    tmp.getContext("2d").drawImage(this.video, 0, 0, tmp.width, tmp.height);
    return tmp.toDataURL("image/jpeg", 0.85);
  }

  captureFullRes() {
    const tmp = document.createElement("canvas");
    tmp.width = this.video.videoWidth;
    tmp.height = this.video.videoHeight;
    tmp.getContext("2d").drawImage(this.video, 0, 0);
    return tmp.toDataURL("image/jpeg", 0.92);
  }

  async capture() {
    if (this.capturing) return;
    this.capturing = true;
    try {
      this.frozen = true;
      this.ctx.drawImage(this.video, 0, 0);
      this.frozenFrame = this.captureFullRes();
      this.inferenceData = null;

      document.getElementById("capture-btn").style.display = "none";
      document.getElementById("recapture-btn").style.display = "inline-block";
      document.getElementById("add-batch-btn").disabled = false;

      const compType = document.getElementById("comp-type").value;
      if (compType === "resistor") {
        await this.runInference();
      }
    } finally {
      this.capturing = false;
    }
  }

  recapture() {
    this.frozen = false;
    this.frozenFrame = null;
    this.inferenceData = null;

    document.getElementById("capture-btn").style.display = "inline-block";
    document.getElementById("recapture-btn").style.display = "none";
    document.getElementById("add-batch-btn").disabled = true;
    document.getElementById("inference-result").style.display = "none";
    document.getElementById("inference-warning").style.display = "none";
    document.getElementById("reverse-btn").style.display = "none";
  }

  async runInference() {
    const inferResult = document.getElementById("inference-result");
    const inferText = document.getElementById("inferred-text");
    inferResult.style.display = "block";
    inferText.textContent = "Running inference...";

    try {
      const frameData = this.captureFrame();
      const res = await fetch("/capture/infer-bands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frame: frameData }),
      });
      const data = await res.json();

      if (data.results && data.results.length > 0) {
        const result = data.results[0];
        this.inferenceData = result;

        const raw = result.inferred_colors || [];
        const corrected = result.corrected_colors || [];
        let lines = `Raw: ${raw.join("-")}`;
        if (JSON.stringify(raw) !== JSON.stringify(corrected)) {
          lines += `\nCorrected: ${corrected.join("-")}`;
        }
        if (result.inferred_value) lines += ` = ${result.inferred_value}`;
        else lines += " (no decode)";
        inferText.style.whiteSpace = "pre-line";
        inferText.textContent = lines;

        document.getElementById("reverse-btn").style.display = "inline-block";

        this.redrawFrozen();
        this.checkMismatch();
      } else {
        inferText.textContent = "No resistor body detected";
        this.inferenceData = null;
      }
    } catch (err) {
      inferText.textContent = "Inference failed: " + err.message;
    }
  }

  drawInferenceOverlay(result) {
    const scaleX = this.canvas.width / 640;
    const scaleY = this.canvas.height / (Math.round(this.video.videoHeight * (640 / this.video.videoWidth)));

    const b = result.body;
    this.ctx.strokeStyle = "#00d4aa";
    this.ctx.lineWidth = 3;
    this.ctx.strokeRect(
      b.x1 * scaleX, b.y1 * scaleY,
      (b.x2 - b.x1) * scaleX, (b.y2 - b.y1) * scaleY
    );

    const raw = result.inferred_colors || [];
    const corrected = result.corrected_colors || [];
    const boxes = result.band_boxes || [];

    for (let i = 0; i < boxes.length; i++) {
      const band = boxes[i];
      const rawColor = COLOR_HEX[band.class] || "#888";
      this.ctx.strokeStyle = rawColor;
      this.ctx.lineWidth = 2;
      this.ctx.strokeRect(
        band.x1 * scaleX, band.y1 * scaleY,
        (band.x2 - band.x1) * scaleX, (band.y2 - band.y1) * scaleY
      );

      const x = band.x1 * scaleX;
      const y = (band.y1 - 4) * scaleY;
      this.ctx.font = "bold 13px system-ui";

      if (i < corrected.length && corrected[i] !== raw[i]) {
        // Show raw crossed out + corrected
        this.ctx.fillStyle = rawColor;
        this.ctx.fillText(band.class, x, y);
        const corrHex = COLOR_HEX[corrected[i]] || "#fff";
        this.ctx.fillStyle = corrHex;
        this.ctx.fillText("→" + corrected[i], x, y + 16);
      } else {
        this.ctx.fillStyle = rawColor;
        this.ctx.fillText(band.class, x, y);
      }
    }
  }

  reverseInference() {
    if (!this.inferenceData) return;
    const result = this.inferenceData;
    result.inferred_colors = (result.inferred_colors || []).slice().reverse();
    result.band_boxes = (result.band_boxes || []).slice().reverse();
    // Re-run correction on reversed order
    // We'll call the server to re-correct, but for quick feedback just swap locally
    const raw = result.inferred_colors;
    // Simple client-side correction: check if last band is a tolerance color
    const corrected = [...raw];
    result.corrected_colors = corrected;
    // Try to decode
    if (corrected.length === 4) {
      const d1 = COLOR_VALUES[corrected[0]];
      const d2 = COLOR_VALUES[corrected[1]];
      const mult = MULTIPLIERS[corrected[2]];
      if (d1 !== undefined && d2 !== undefined && mult !== undefined) {
        const ohms = (d1 * 10 + d2) * mult;
        if (ohms >= 1e6) result.inferred_value = `${ohms/1e6}M`;
        else if (ohms >= 1e3) result.inferred_value = `${ohms/1e3}K`;
        else result.inferred_value = `${ohms}`;
      } else {
        result.inferred_value = null;
      }
    }

    const inferText = document.getElementById("inferred-text");
    let lines = `Raw (reversed): ${raw.join("-")}`;
    if (result.inferred_value) lines += ` = ${result.inferred_value}`;
    else lines += " (no decode)";
    inferText.style.whiteSpace = "pre-line";
    inferText.textContent = lines;

    this.redrawFrozen();
  }

  setBandDropdowns(colors) {
    const selects = document.querySelectorAll(".band-select");
    colors.forEach((c, i) => {
      if (i < selects.length) {
        // Add option if not in dropdown
        const sel = selects[i];
        if (!Array.from(sel.options).some(o => o.value === c)) {
          sel.add(new Option(c, c));
        }
        sel.value = c;
      }
    });
    this.updateSwatches();
    this.updateValueFromBands();
  }

  bandChanged() {
    this.updateSwatches();
    this.updateValueFromBands();
    this.checkMismatch();
    this.updateValueCounter();
  }

  valueChanged(val) {
    const key = val.trim().toUpperCase().replace("OHM", "").replace(/Ω/g, "");
    const normalized = key.replace(/K$/i, "K").replace(/M$/i, "M");
    const bands = this.valueLookup[normalized];
    if (bands) {
      this.setBandDropdowns(bands);
    }
    this.checkMismatch();
    this.updateValueCounter();
  }

  updateValueFromBands() {
    const selects = document.querySelectorAll(".band-select");
    const colors = Array.from(selects).map(s => s.value).filter(v => v);
    if (colors.length === 4) {
      const key = JSON.stringify(colors);
      const val = this.bandsLookup[key];
      if (val) {
        document.getElementById("res-value").value = val;
      } else {
        // Try to decode even if not in lookup
        const d1 = COLOR_VALUES[colors[0]];
        const d2 = COLOR_VALUES[colors[1]];
        const mult = MULTIPLIERS[colors[2]];
        if (d1 !== undefined && d2 !== undefined && mult !== undefined) {
          const ohms = (d1 * 10 + d2) * mult;
          let formatted;
          if (ohms >= 1e6) formatted = `${ohms/1e6}M`;
          else if (ohms >= 1e3) formatted = `${ohms/1e3}K`;
          else formatted = `${ohms}`;
          document.getElementById("res-value").value = formatted;
        }
      }
    }
  }

  updateSwatches() {
    document.querySelectorAll(".band-swatch").forEach((swatch, i) => {
      const sel = document.querySelectorAll(".band-select")[i];
      const color = sel ? sel.value : "";
      swatch.style.backgroundColor = COLOR_HEX[color] || "transparent";
      swatch.style.border = color ? "2px solid #fff" : "2px solid #444";
    });
  }

  checkMismatch() {
    const warning = document.getElementById("inference-warning");
    if (!this.inferenceData || !warning) return;

    const selects = document.querySelectorAll(".band-select");
    const userColors = Array.from(selects).map(s => s.value).filter(v => v);
    const inferredColors = this.inferenceData.inferred_colors || [];

    if (userColors.length !== 4 || inferredColors.length === 0) {
      warning.style.display = "none";
      return;
    }

    let mismatches = 0;
    const details = [];
    for (let i = 0; i < Math.min(userColors.length, inferredColors.length); i++) {
      if (userColors[i] !== inferredColors[i]) {
        mismatches++;
        details.push(`Band ${i+1}: model said "${inferredColors[i]}", you chose "${userColors[i]}"`);
      }
    }

    if (mismatches >= 3) {
      warning.style.display = "block";
      warning.textContent = `Warning: ${mismatches} of 4 bands differ from inference. Double check the part is correct.`;
      warning.title = details.join("\n");
    } else if (mismatches > 0) {
      warning.style.display = "block";
      warning.style.color = "#ffaa00";
      warning.textContent = `${mismatches} band${mismatches > 1 ? "s" : ""} differ from inference (corrections applied).`;
      warning.title = details.join("\n");
    } else {
      warning.style.display = "none";
    }
  }

  initKeyboardShortcuts() {
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
      if (e.code === "Space") {
        e.preventDefault();
        if (this.frozen) {
          if (!document.getElementById("add-batch-btn").disabled) this.addToBatch();
          else this.recapture();
        } else {
          this.capture();
        }
      } else if (e.code === "Enter") {
        e.preventDefault();
        if (this.frozen && !document.getElementById("add-batch-btn").disabled) {
          this.addToBatch();
        }
      } else if (e.code === "KeyR" && this.frozen && this.inferenceData) {
        e.preventDefault();
        this.reverseInference();
      }
    });
  }

  updateValueCounter() {
    let el = document.getElementById("value-counter");
    if (!el) {
      const controls = document.querySelector(".capture-controls");
      if (!controls) return;
      el = document.createElement("span");
      el.id = "value-counter";
      el.style.cssText = "margin-left:1rem; font-size:0.85rem; color:#00d4aa; font-weight:bold;";
      controls.appendChild(el);
    }
    const val = document.getElementById("res-value").value.trim().toUpperCase().replace("OHM", "").replace(/Ω/g, "");
    if (!val) { el.textContent = ""; return; }
    const inBatch = this.batch.filter(it => it.type === "resistor" && it.value && it.value.toUpperCase() === val).length;
    const saved = this.valueCounts[val] || 0;
    el.textContent = `${val}: ${saved} saved + ${inBatch} pending`;
  }

  async loadValueCounts() {
    try {
      const res = await fetch("/capture/stats");
      const data = await res.json();
      this.valueCounts = {};
      const resistors = (data.types || {}).resistor || {};
      for (const [val, count] of Object.entries(resistors)) {
        this.valueCounts[val.toUpperCase()] = count;
      }
    } catch (e) {}
  }

  switchType(type) {
    document.getElementById("resistor-meta").style.display = type === "resistor" ? "block" : "none";
    document.getElementById("led-meta").style.display = type === "led" ? "block" : "none";
    document.getElementById("capacitor-meta").style.display = type === "capacitor" ? "block" : "none";
    document.getElementById("diode-meta").style.display = type === "diode" ? "block" : "none";
    document.getElementById("other-meta").style.display = type === "other" ? "block" : "none";
  }

  getMetadata() {
    const type = document.getElementById("comp-type").value;
    const base = { type };

    if (type === "resistor") {
      const selects = document.querySelectorAll(".band-select");
      const bands = Array.from(selects).map(s => s.value);
      const value = document.getElementById("res-value").value.trim();
      base.bands = bands;
      base.value = value;
      base.metadata = value || "unknown";
      base.inferred_bands = this.inferenceData ? this.inferenceData.inferred_colors : [];
      if (this.inferenceData && this.inferenceData.band_boxes) {
        base.band_boxes = this.inferenceData.band_boxes;
      }
    } else if (type === "led") {
      base.color = document.getElementById("led-color").value;
      base.metadata = base.color;
    } else if (type === "capacitor") {
      base.subtype = document.getElementById("cap-subtype").value;
      base.value = document.getElementById("cap-value").value.trim();
      base.metadata = `${base.subtype}_${base.value || "unknown"}`;
    } else if (type === "diode") {
      base.subtype = document.getElementById("diode-type").value;
      base.value = document.getElementById("diode-value").value.trim();
      base.metadata = base.value || base.subtype;
    } else {
      base.type = document.getElementById("other-type").value.trim() || "other";
      base.notes = document.getElementById("other-notes").value.trim();
      base.metadata = base.notes || "unlabeled";
    }

    return base;
  }

  addToBatch() {
    if (!this.frozenFrame) return;

    const meta = this.getMetadata();
    meta.frame = this.frozenFrame;

    this.batch.push(meta);
    this.renderBatch();
    this.updateValueCounter();
    this.recapture();
  }

  renderBatch() {
    const container = document.getElementById("batch-items");
    const countEl = document.getElementById("batch-count");
    const saveBtn = document.getElementById("save-batch-btn");

    countEl.textContent = `(${this.batch.length} images)`;
    saveBtn.disabled = this.batch.length === 0;

    if (this.batch.length === 0) {
      container.innerHTML = '<p style="color:#666;">No images captured yet</p>';
      return;
    }

    container.innerHTML = this.batch.map((item, i) => {
      const label = item.type === "resistor"
        ? `${item.value || "?"} (${(item.bands || []).join("-")})`
        : `${item.type}: ${item.metadata || "?"}`;
      let swatches = "";
      if (item.type === "resistor" && item.bands && item.bands.length === 4) {
        swatches = '<div style="display:flex; gap:2px; margin-top:2px;">' +
          item.bands.map(c => {
            const hex = COLOR_HEX[c] || "#444";
            const border = c === "black" ? "1px solid #666" : "none";
            return `<span style="width:14px; height:10px; background:${hex}; border-radius:2px; border:${border};" title="${c}"></span>`;
          }).join("") + "</div>";
      }
      return `<div class="batch-item" title="${label}">
        <span style="font-size:0.8rem;">${i+1}. ${item.type}</span>
        <span style="font-size:0.75rem; color:#00d4aa;">${item.metadata || "?"}</span>
        ${swatches}
        <button class="btn btn-secondary btn-sm" onclick="captureApp.removeBatchItem(${i})">x</button>
      </div>`;
    }).join("");
  }

  removeBatchItem(idx) {
    this.batch.splice(idx, 1);
    this.renderBatch();
  }

  clearBatch() {
    this.batch = [];
    this.renderBatch();
  }

  async saveBatch() {
    if (this.batch.length === 0) return;

    const saveBtn = document.getElementById("save-batch-btn");
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";

    try {
      const res = await fetch("/capture/save-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: this.batch }),
      });
      if (!res.ok) {
        const text = await res.text();
        console.error("Save response error:", res.status, text);
        alert(`Save failed (${res.status}): ${text.slice(0, 200)}`);
        return;
      }
      const data = await res.json();
      alert(`Saved ${data.count} images to dataset/`);
      this.clearBatch();
      this.loadValueCounts();
      this.updateValueCounter();
    } catch (err) {
      console.error("Save fetch error:", err);
      alert("Save failed: " + err.message);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save batch";
    }
  }
}
