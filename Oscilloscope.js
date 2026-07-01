const canvas = document.getElementById("my_canvas");
const gridCanvas = document.getElementById("grid_canvas");
const devicePixelRatio = window.devicePixelRatio || 1;
const canvasCssWidth = canvas.clientWidth;
const canvasCssHeight = canvas.clientHeight;
canvas.width = Math.round(canvasCssWidth * devicePixelRatio);
canvas.height = Math.round(canvasCssHeight * devicePixelRatio);

const numX = canvas.width;
const acquisitionSampleCount = window.LABSOFT_SAMPLE_COUNT || numX;
const displaySampleCount = Math.min(window.LABSOFT_DISPLAY_SAMPLES || 500, acquisitionSampleCount, numX);
const triggerSearchRunway = Math.max(1, acquisitionSampleCount - displaySampleCount);
window.LABSOFT_PLOT_POINTS = numX;
window.LABSOFT_DISPLAY_POINTS = displaySampleCount;
if (!window.LABSOFT_SAMPLE_COUNT) {
  window.LABSOFT_SAMPLE_COUNT = numX;
}
const vref = window.LABSOFT_VREF || 5.0;
const verticalDivisions = 10;
const dcOffsetVolts = window.LABSOFT_DC_OFFSET || 2.5;
const horizontalDivisions = 10;
const wglp = new WebglPlotBundle.WebglPlot(canvas);
const gridLineColor = "rgba(160, 160, 160, 0.35)";

// --- Setup Channel 1 (Red Sine) ---
const color1 = new WebglPlotBundle.ColorRGBA(255, 255, 0, 1); // Note: Colors are 0-1, not 0-255
const line1 = new WebglPlotBundle.WebglLine(color1, displaySampleCount);
line1.arrangeX();
wglp.addLine(line1);

// --- Setup Channel 2 (Blue Square) ---
const color2 = new WebglPlotBundle.ColorRGBA(0, 206, 200, 1);
const line2 = new WebglPlotBundle.WebglLine(color2, displaySampleCount);
line2.arrangeX();
wglp.addLine(line2);

const ch1Controls = {
  scale: document.getElementById("Scaling_Input_1"),
  range: document.getElementById("Range_Input_1"),
  offset: document.getElementById("V_Offset_Input_1")
};
const ch2Controls = {
  scale: document.getElementById("Scaling_Input_2"),
  range: document.getElementById("Range_Input_2"),
  offset: document.getElementById("V_Offset_Input_2")
};
const timePerDivControl = document.getElementById("time_per_div");
const hOffsetControl = document.getElementById("H_Offset_Value");
const triggerControls = {
  mode: document.getElementById("Trigger_Mode"),
  source: document.getElementById("Trigger_Source"),
  slope: document.getElementById("Trigger_Condition"),
  level: document.getElementById("Trigger_Level"),
  slider: document.getElementById("Trigger_Level_Slider"),
  value: document.getElementById("Trigger_Level_Value"),
  marker: document.getElementById("Trigger_Level_Marker")
};
const yLabelsHeader = document.getElementById("y_labels_header");
const yLabelsLeft = document.getElementById("y_labels_left");
const yLabelsRight = document.getElementById("y_labels_right");
const xLabels = document.getElementById("x_labels");

const channelConfig = {
  ch1: { scale: 1, vPerDiv: 1, offset: 0 },
  ch2: { scale: 1, vPerDiv: 1, offset: 0 }
};

const triggerConfig = {
  hysteresisVolts: 0.02,
  autoFallbackMs: 40
};

const triggerState = {
  armed: false,
  lastTriggerIndex: 0,
  autoSearchStartedAt: 0
};

let sampleOffset = 0;

function getVisibleVoltageSpan(cfg) {
  const voltsPerDiv = cfg && Number.isFinite(cfg.vPerDiv) && cfg.vPerDiv > 0 ? cfg.vPerDiv : 1;
  return voltsPerDiv * (verticalDivisions / 2);
}

function updateTriggerSliderRange() {
  if (!triggerControls.slider) {
    return;
  }
  const source = triggerControls.source ? triggerControls.source.value : "Ch. 1";
  const sourceConfig = source === "Ch. 2" ? channelConfig.ch2 : channelConfig.ch1;
  const visibleSpan = getVisibleVoltageSpan(sourceConfig);

  triggerControls.slider.min = String(-visibleSpan);
  triggerControls.slider.max = String(visibleSpan);

  const currentValue = getTriggerLevelVolts();
  const limited = Math.max(-visibleSpan, Math.min(visibleSpan, currentValue));
  triggerControls.slider.value = String(limited);

  if (triggerControls.level) {
    let closestOption = triggerControls.level.options[0];
    let closestDistance = Number.POSITIVE_INFINITY;
    for (const option of triggerControls.level.options) {
      const optionVolts = parseVolts(option.value || option.textContent);
      const distance = Math.abs(optionVolts - limited);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestOption = option;
      }
    }
    triggerControls.level.value = closestOption.value;
  }
}

function plotSamples(ch1, ch2) {
  const sourceLength = Math.min(ch1.length, ch2.length, acquisitionSampleCount);
  const searchCount = Math.min(sourceLength, triggerSearchRunway);
  const renderCount = Math.min(sourceLength, displaySampleCount);
  if (searchCount <= 0 || renderCount <= 0) {
    return;
  }
  const mode = triggerControls.mode ? triggerControls.mode.value : "None";
  const source = triggerControls.source ? triggerControls.source.value : "Ch. 1";
  const slope = triggerControls.slope ? triggerControls.slope.value : "Rising";
  const triggerLevel = getTriggerLevelVolts();
  const sourceSamples = source === "Ch. 2" ? ch2 : ch1;

  let triggerIndex = 0;
  if (mode === "None") {
    triggerState.lastTriggerIndex = 0;
  } else {
    const sourceConfig = source === "Ch. 2" ? channelConfig.ch2 : channelConfig.ch1;
    const triggerResult = findTriggerIndex(sourceSamples, searchCount, mode, slope, triggerLevel, triggerConfig.hysteresisVolts, sourceConfig);
    if (triggerResult.found) {
      triggerIndex = triggerResult.index;
      triggerState.lastTriggerIndex = triggerIndex;
    } else if (triggerResult.holdPrevious) {
      return;
    } else {
      triggerIndex = triggerResult.fallbackIndex;
      triggerState.lastTriggerIndex = triggerIndex;
    }
  }

  const offset = ((sampleOffset % renderCount) + renderCount) % renderCount;
  const maxStartIndex = Math.max(0, searchCount - renderCount);
  const startIndex = Math.min(Math.max(0, triggerIndex + offset), maxStartIndex);
  for (let i = 0; i < renderCount; i++) {
    const srcIndex = startIndex + i;
    line1.setY(i, voltsToY(ch1[srcIndex], channelConfig.ch1));
    line2.setY(i, voltsToY(ch2[srcIndex], channelConfig.ch2));
  }
}
window.plotSamples = plotSamples;

function getTriggerLevelVolts() {
  if (triggerControls.slider) {
    const sliderValue = parseFloat(triggerControls.slider.value);
    if (Number.isFinite(sliderValue)) {
      return sliderValue;
    }
  }
  return parseVolts(triggerControls.level ? triggerControls.level.value : "0 V");
}

function setTriggerLevelVolts(volts, syncSelect = true) {
  const source = triggerControls.source ? triggerControls.source.value : "Ch. 1";
  const sourceConfig = source === "Ch. 2" ? channelConfig.ch2 : channelConfig.ch1;
  const visibleSpan = getVisibleVoltageSpan(sourceConfig);
  const limited = Math.max(-visibleSpan, Math.min(visibleSpan, volts));
  if (triggerControls.slider) {
    triggerControls.slider.value = String(limited);
  }
  if (syncSelect && triggerControls.level) {
    let closestOption = triggerControls.level.options[0];
    let closestDistance = Number.POSITIVE_INFINITY;
    for (const option of triggerControls.level.options) {
      const optionVolts = parseVolts(option.value || option.textContent);
      const distance = Math.abs(optionVolts - limited);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestOption = option;
      }
    }
    triggerControls.level.value = closestOption.value;
  }
  updateTriggerOverlay();
}

function resetTriggerState() {
  triggerState.armed = false;
  triggerState.autoSearchStartedAt = 0;
}

function findTriggerIndex(samples, count, mode, slope, thresholdVolts, hysteresisVolts, sourceConfig) {
  const rising = slope !== "Falling";
  const lowerBand = thresholdVolts - hysteresisVolts;
  const upperBand = thresholdVolts + hysteresisVolts;
  let armed = triggerState.armed;

  for (let i = 0; i < count; i++) {
    const sample = toDisplayedVolts(samples[i], sourceConfig);

    if (rising) {
      if (!armed) {
        if (sample <= lowerBand) {
          armed = true;
        }
      } else if (sample >= upperBand) {
        triggerState.armed = false;
        triggerState.autoSearchStartedAt = 0;
        return { found: true, index: i };
      }
    } else {
      if (!armed) {
        if (sample >= upperBand) {
          armed = true;
        }
      } else if (sample <= lowerBand) {
        triggerState.armed = false;
        triggerState.autoSearchStartedAt = 0;
        return { found: true, index: i };
      }
    }
  }

  triggerState.armed = armed;

  if (mode === "Normal") {
    return { found: false, holdPrevious: true };
  }

  if (mode === "Auto") {
    const now = (window.performance && typeof window.performance.now === "function") ? window.performance.now() : Date.now();
    if (!triggerState.autoSearchStartedAt) {
      triggerState.autoSearchStartedAt = now;
      return { found: false, holdPrevious: true };
    }
    if (now - triggerState.autoSearchStartedAt >= triggerConfig.autoFallbackMs) {
      triggerState.autoSearchStartedAt = 0;
      return { found: false, fallbackIndex: 0 };
    }
    return { found: false, holdPrevious: true };
  }

  return { found: false, fallbackIndex: 0 };
}

function toDisplayedVolts(sampleVolts, cfg) {
  const scale = cfg && Number.isFinite(cfg.scale) ? cfg.scale : 1;
  const offset = cfg && Number.isFinite(cfg.offset) ? cfg.offset : 0;
  return sampleVolts * scale + offset;
}

function updateTriggerOverlay() {
  const marker = triggerControls.marker;
  const valueLabel = triggerControls.value;
  const source = triggerControls.source ? triggerControls.source.value : "Ch. 1";
  const triggerLevel = getTriggerLevelVolts();
  const sourceConfig = source === "Ch. 2" ? channelConfig.ch2 : channelConfig.ch1;
  const visibleSpan = getVisibleVoltageSpan(sourceConfig);
  const normalized = visibleSpan > 0 ? triggerLevel / visibleSpan : 0;
  const percentTop = ((1 - normalized) / 2) * 100;

  if (marker) {
    marker.style.top = `${Math.max(0, Math.min(100, percentTop))}%`;
  }
  if (valueLabel) {
    valueLabel.textContent = `${formatNumber(triggerLevel)} V`;
  }
}

function voltsToY(v, cfg) {
  const scaled = v * cfg.scale;
  const centered = scaled + cfg.offset;
  const halfRange = cfg.vPerDiv * (verticalDivisions / 2);
  if (halfRange <= 0) {
    return 0;
  }
  const y = centered / halfRange;
  return Math.max(-1, Math.min(1, y));
}

function parseScale(value) {
  if (!value) {
    return 1;
  }
  const numeric = parseFloat(value.replace("x", ""));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 1;
}

function parseVolts(value) {
  if (!value) {
    return 0;
  }
  const text = value.trim();
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) {
    return 0;
  }
  const num = parseFloat(match[0]);
  if (!Number.isFinite(num)) {
    return 0;
  }
  const lower = text.toLowerCase();
  if (lower.includes("uv")) {
    return num * 1e-6;
  }
  if (lower.includes("mv")) {
    return num * 1e-3;
  }
  if (lower.includes("v")) {
    return num;
  }
  return num;
}

function updateChannelConfig(cfg, controls, fallbackVPerDiv) {
  if (!controls.scale || !controls.range || !controls.offset) {
    cfg.scale = 1;
    cfg.vPerDiv = fallbackVPerDiv;
    cfg.offset = 0;
    return;
  }
  cfg.scale = parseScale(controls.scale.value);
  cfg.vPerDiv = parseVolts(controls.range.value) || fallbackVPerDiv;
  cfg.offset = parseVolts(controls.offset.value) - dcOffsetVolts * cfg.scale;
}

function parseTimePerDiv(value) {
  if (!value) {
    return { seconds: 1, unit: "s", unitScale: 1 };
  }
  const text = value.trim().toLowerCase();
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) {
    return { seconds: 1, unit: "s", unitScale: 1 };
  }
  const num = parseFloat(match[0]);
  if (!Number.isFinite(num)) {
    return { seconds: 1, unit: "s", unitScale: 1 };
  }
  if (text.includes("ms")) {
    return { seconds: num * 1e-3, unit: "ms", unitScale: 1e-3 };
  }
  if (text.includes("us")) {
    return { seconds: num * 1e-6, unit: "us", unitScale: 1e-6 };
  }
  return { seconds: num, unit: "s", unitScale: 1 };
}

function parseTimeValue(value) {
  if (!value) {
    return 0;
  }
  const text = value.trim().toLowerCase();
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) {
    return 0;
  }
  const num = parseFloat(match[0]);
  if (!Number.isFinite(num)) {
    return 0;
  }
  if (text.includes("ms")) {
    return num * 1e-3;
  }
  if (text.includes("us")) {
    return num * 1e-6;
  }
  return num;
}

function formatNumber(value) {
  if (!Number.isFinite(value)) {
    return "0";
  }
  const abs = Math.abs(value);
  if (abs >= 100) {
    return value.toFixed(0);
  }
  if (abs >= 10) {
    return value.toFixed(1).replace(/\.0$/, "");
  }
  if (abs >= 1) {
    return value.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
  }
  return value.toFixed(3).replace(/\.?0+$/, "");
}

function updateGrid() {
  updateGridLines();
  updateAxisLabels();
}

function updateGridLines() {
  if (!gridCanvas) {
    return;
  }
  const ctx = gridCanvas.getContext("2d");
  if (!ctx) {
    return;
  }

  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(cssWidth * ratio);
  const pixelHeight = Math.round(cssHeight * ratio);

  if (gridCanvas.width !== pixelWidth) {
    gridCanvas.width = pixelWidth;
  }
  if (gridCanvas.height !== pixelHeight) {
    gridCanvas.height = pixelHeight;
  }
  gridCanvas.style.width = `${cssWidth}px`;
  gridCanvas.style.height = `${cssHeight}px`;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, gridCanvas.width, gridCanvas.height);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.strokeStyle = gridLineColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 4]);

  for (let i = 0; i <= verticalDivisions; i++) {
    const y = (i / verticalDivisions) * cssHeight;
    const alignedY = Math.round(y) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, alignedY);
    ctx.lineTo(cssWidth, alignedY);
    ctx.stroke();
  }

  for (let i = 0; i <= horizontalDivisions; i++) {
    const x = (i / horizontalDivisions) * cssWidth;
    const alignedX = Math.round(x) + 0.5;
    ctx.beginPath();
    ctx.moveTo(alignedX, 0);
    ctx.lineTo(alignedX, cssHeight);
    ctx.stroke();
  }

  ctx.setLineDash([]);
}

function updateAxisLabels() {
  const halfDivisions = verticalDivisions / 2;
  const vPerDivCh1 = channelConfig.ch1.vPerDiv || 1;
  const vPerDivCh2 = channelConfig.ch2.vPerDiv || 1;

  if (yLabelsHeader) {
    yLabelsHeader.innerHTML = "";
    const ch1 = document.createElement("span");
    ch1.textContent = "CH1";
    ch1.style.color = "#ffff00";
    const ch2 = document.createElement("span");
    ch2.textContent = "CH2";
    ch2.style.color = "#00cec8";
    yLabelsHeader.appendChild(ch1);
    yLabelsHeader.appendChild(ch2);
  }

  if (yLabelsLeft) {
    yLabelsLeft.innerHTML = "";
  }
  if (yLabelsRight) {
    yLabelsRight.innerHTML = "";
  }

  for (let i = 0; i <= verticalDivisions; i++) {
    const valueCh1 = (halfDivisions - i) * vPerDivCh1;
    const valueCh2 = (halfDivisions - i) * vPerDivCh2;
    const top = `${(i / verticalDivisions) * 100}%`;

    if (yLabelsLeft) {
      const labelLeft = document.createElement("div");
      labelLeft.textContent = formatNumber(Math.abs(valueCh1));
      labelLeft.style.position = "absolute";
      labelLeft.style.left = "0";
      labelLeft.style.top = top;
      labelLeft.style.transform = "translateY(-50%)";
      yLabelsLeft.appendChild(labelLeft);
    }

    if (yLabelsRight) {
      const labelRight = document.createElement("div");
      labelRight.textContent = formatNumber(Math.abs(valueCh2));
      labelRight.style.position = "absolute";
      labelRight.style.right = "0";
      labelRight.style.top = top;
      labelRight.style.transform = "translateY(-50%)";
      yLabelsRight.appendChild(labelRight);
    }
  }

  if (xLabels) {
    xLabels.innerHTML = "";
    const timeInfo = parseTimePerDiv(timePerDivControl ? timePerDivControl.value : "1 s/div");
    const offsetSeconds = parseTimeValue(hOffsetControl ? hOffsetControl.value : "0 s");
    const centerIndex = horizontalDivisions / 2;
    const totalSpanSeconds = timeInfo.seconds * horizontalDivisions;
    if (totalSpanSeconds > 0) {
      sampleOffset = Math.round((offsetSeconds / totalSpanSeconds) * (numX - 1));
    } else {
      sampleOffset = 0;
    }
    for (let i = 0; i <= horizontalDivisions; i++) {
      const timeValueSeconds = (i - centerIndex) * timeInfo.seconds + offsetSeconds;
      const timeValue = timeValueSeconds / timeInfo.unitScale;
      const label = document.createElement("div");
      label.textContent = `${formatNumber(timeValue)} ${timeInfo.unit}`;
      label.style.position = "absolute";
      label.style.bottom = "0";
      label.style.left = `${(i / horizontalDivisions) * 100}%`;
      label.style.transform = "translateX(-50%)";
      xLabels.appendChild(label);
    }
  }
}

function refreshConfig() {
  updateChannelConfig(channelConfig.ch1, ch1Controls, 1);
  updateChannelConfig(channelConfig.ch2, ch2Controls, 1);
  resetTriggerState();
  updateTriggerSliderRange();
  updateGrid();
  updateTriggerOverlay();
}

if (ch1Controls.scale) ch1Controls.scale.addEventListener("change", refreshConfig);
if (ch1Controls.range) ch1Controls.range.addEventListener("change", refreshConfig);
if (ch1Controls.offset) ch1Controls.offset.addEventListener("change", refreshConfig);
if (ch2Controls.scale) ch2Controls.scale.addEventListener("change", refreshConfig);
if (ch2Controls.range) ch2Controls.range.addEventListener("change", refreshConfig);
if (ch2Controls.offset) ch2Controls.offset.addEventListener("change", refreshConfig);
if (timePerDivControl) timePerDivControl.addEventListener("change", updateGrid);
if (hOffsetControl) hOffsetControl.addEventListener("change", updateGrid);
if (triggerControls.mode) triggerControls.mode.addEventListener("change", resetTriggerState);
if (triggerControls.source) triggerControls.source.addEventListener("change", function () {
  updateTriggerSliderRange();
  updateTriggerOverlay();
});
if (triggerControls.slope) triggerControls.slope.addEventListener("change", resetTriggerState);
if (triggerControls.level) {
  triggerControls.level.addEventListener("change", function () {
    setTriggerLevelVolts(parseVolts(triggerControls.level.value), false);
    resetTriggerState();
  });
}
if (triggerControls.slider) {
  triggerControls.slider.addEventListener("input", function () {
    setTriggerLevelVolts(parseFloat(triggerControls.slider.value), true);
    resetTriggerState();
  });
}

function newFrame() {
  wglp.update();
  requestAnimationFrame(newFrame);
}
requestAnimationFrame(newFrame);
refreshConfig();
setTriggerLevelVolts(0, false);