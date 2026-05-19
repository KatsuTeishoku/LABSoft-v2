const canvas = document.getElementById("my_canvas");
const devicePixelRatio = window.devicePixelRatio || 1;
canvas.width = canvas.clientWidth * devicePixelRatio;
canvas.height = canvas.clientHeight * devicePixelRatio;

const numX = canvas.width;
window.LABSOFT_PLOT_POINTS = numX;
if (!window.LABSOFT_SAMPLE_COUNT) {
  window.LABSOFT_SAMPLE_COUNT = numX;
}
const vref = window.LABSOFT_VREF || 5.0;
const verticalDivisions = 10;
const wglp = new WebglPlotBundle.WebglPlot(canvas);

// --- Setup Channel 1 (Red Sine) ---
const color1 = new WebglPlotBundle.ColorRGBA(255, 255, 0, 1); // Note: Colors are 0-1, not 0-255
const line1 = new WebglPlotBundle.WebglLine(color1, numX);
line1.arrangeX();
wglp.addLine(line1);

// --- Setup Channel 2 (Blue Square) ---
const color2 = new WebglPlotBundle.ColorRGBA(0, 206, 200, 1);
const line2 = new WebglPlotBundle.WebglLine(color2, numX);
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

const channelConfig = {
  ch1: { scale: 1, vPerDiv: 1, offset: 0 },
  ch2: { scale: 1, vPerDiv: 1, offset: 0 }
};

function plotSamples(ch1, ch2) {
  const count = Math.min(ch1.length, ch2.length, numX);
  for (let i = 0; i < count; i++) {
    line1.setY(i, voltsToY(ch1[i], channelConfig.ch1));
    line2.setY(i, voltsToY(ch2[i], channelConfig.ch2));
  }
}
window.plotSamples = plotSamples;

function voltsToY(v, cfg) {
  const scaled = v * cfg.scale;
  const centered = scaled - cfg.offset;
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
  cfg.offset = parseVolts(controls.offset.value);
}

function refreshConfig() {
  updateChannelConfig(channelConfig.ch1, ch1Controls, vref / (verticalDivisions / 2));
  updateChannelConfig(channelConfig.ch2, ch2Controls, vref / (verticalDivisions / 2));
}

if (ch1Controls.scale) ch1Controls.scale.addEventListener("change", refreshConfig);
if (ch1Controls.range) ch1Controls.range.addEventListener("change", refreshConfig);
if (ch1Controls.offset) ch1Controls.offset.addEventListener("change", refreshConfig);
if (ch2Controls.scale) ch2Controls.scale.addEventListener("change", refreshConfig);
if (ch2Controls.range) ch2Controls.range.addEventListener("change", refreshConfig);
if (ch2Controls.offset) ch2Controls.offset.addEventListener("change", refreshConfig);
refreshConfig();

function newFrame() {
  wglp.update();
  requestAnimationFrame(newFrame);
}
requestAnimationFrame(newFrame);

function createGridLine(color, points) {
  const line = new WebglPlotBundle.WebglLine(color, points);
  wglp.addLine(line);
  return line;
}

const gridColor = new WebglPlotBundle.ColorRGBA(0.2, 0.2, 0.2, 1); // Dark grey

// Vertical Lines (Time Divisions)
for (let x = -1; x <= 1; x += 0.2) {
  const vLine = createGridLine(gridColor, 2);
  vLine.setX(0, x); vLine.setY(0, -1);
  vLine.setX(1, x); vLine.setY(1, 1);
}

// Horizontal Lines (Voltage/Offset Divisions)
for (let y = -1; y <= 1; y += 0.2) {
  const hLine = createGridLine(gridColor, 2);
  hLine.setX(0, -1); hLine.setY(0, y);
  hLine.setX(1, 1); hLine.setY(1, y);
}