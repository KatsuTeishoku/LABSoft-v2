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
const dcOffsetVolts = window.LABSOFT_DC_OFFSET || 2.5;
const horizontalDivisions = 10;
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
const timePerDivControl = document.getElementById("time_per_div");
const yLabelsHeader = document.getElementById("y_labels_header");
const yLabelsLeft = document.getElementById("y_labels_left");
const yLabelsRight = document.getElementById("y_labels_right");
const xLabels = document.getElementById("x_labels");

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
  for (let i = 0; i < gridLines.horizontal.length; i++) {
    const line = gridLines.horizontal[i];
    const y = -1 + (2 * i) / verticalDivisions;
    line.setX(0, -1); line.setY(0, y);
    line.setX(1, 1); line.setY(1, y);
  }

  for (let i = 0; i < gridLines.vertical.length; i++) {
    const line = gridLines.vertical[i];
    const x = -1 + (2 * i) / horizontalDivisions;
    line.setX(0, x); line.setY(0, -1);
    line.setX(1, x); line.setY(1, 1);
  }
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
    for (let i = 0; i <= horizontalDivisions; i++) {
      const timeValue = (i * timeInfo.seconds) / timeInfo.unitScale;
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
  updateGrid();
}

if (ch1Controls.scale) ch1Controls.scale.addEventListener("change", refreshConfig);
if (ch1Controls.range) ch1Controls.range.addEventListener("change", refreshConfig);
if (ch1Controls.offset) ch1Controls.offset.addEventListener("change", refreshConfig);
if (ch2Controls.scale) ch2Controls.scale.addEventListener("change", refreshConfig);
if (ch2Controls.range) ch2Controls.range.addEventListener("change", refreshConfig);
if (ch2Controls.offset) ch2Controls.offset.addEventListener("change", refreshConfig);
if (timePerDivControl) timePerDivControl.addEventListener("change", updateGrid);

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

const gridLines = {
  vertical: [],
  horizontal: []
};

for (let i = 0; i <= horizontalDivisions; i++) {
  gridLines.vertical.push(createGridLine(gridColor, 2));
}

for (let i = 0; i <= verticalDivisions; i++) {
  gridLines.horizontal.push(createGridLine(gridColor, 2));
}

refreshConfig();