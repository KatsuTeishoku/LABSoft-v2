const canvas = document.getElementById("my_canvas");
const devicePixelRatio = window.devicePixelRatio || 1;
canvas.width = canvas.clientWidth * devicePixelRatio;
canvas.height = canvas.clientHeight * devicePixelRatio;

const numX = canvas.width;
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

function newFrame() {
  update();
  wglp.update();
  requestAnimationFrame(newFrame);
}
requestAnimationFrame(newFrame);

function update() {
  const freq = 0.005;
  const noise = 0.01;

  // Define values in Volts (for easy adjustment)
  const v_amp_1 = 1.5;      // 1.5V Amplitude (3V peak-to-peak)
  const v_offset_1 = 2.0;   // Shift up by 2V
  
  const v_amp_2 = 1.0;      // 1.0V Amplitude (2V peak-to-peak)
  const v_offset_2 = -2.0;  // Shift down by 2V

  // Conversion factor (V to WebGL)
  const scale = 1 / 5; 

  for (let i = 0; i < numX; i++) {
    const yNoise = (Math.random() - 0.5) * noise;

    // Channel 1: (Signal in Volts + Offset in Volts) * scale
    // const ySin_1 = Math.sin(i * freq * Math.PI * 2) * v_amp_1;
    // line1.setY(i, (ySin_1 + v_offset_1) * scale + yNoise);

    // Channel 1: (Signal in Volts + Offset in Volts) * scale
    const rawSq_1 = Math.sin(i * freq * Math.PI * 2) >= 0 ? 1 : -1;
    const ySq_1 = rawSq_1 * v_amp_1;
    line1.setY(i, (ySq_1 + v_offset_1) * scale + yNoise);

    // Channel 1: Triangle Wave (Signal in Volts + Offset in Volts) * scale
    // const rawTri_1 = (2 / Math.PI) * Math.asin(Math.sin(i * freq * Math.PI * 2));
    // const yTri_1 = rawTri_1 * v_amp_1;
    // line1.setY(i, (yTri_1 + v_offset_1) * scale + yNoise);

    // Channel 2: (Signal in Volts + Offset in Volts) * scale
    const ySin_2 = Math.sin(i * freq * Math.PI * 2) * v_amp_2;
    line2.setY(i, (ySin_2 + v_offset_2) * scale + yNoise);

    // Channel 2: (Signal in Volts + Offset in Volts) * scale
    const rawSq_2 = Math.sin(i * freq * Math.PI * 2) >= 0 ? 1 : -1;
    const ySq_2 = rawSq_2 * v_amp_2;
    line2.setY(i, (ySq_2 + v_offset_2) * scale + yNoise);

    // Channel 2: Triangle Wave (Signal in Volts + Offset in Volts) * scale
    const rawTri_2 = (2 / Math.PI) * Math.asin(Math.sin(i * freq * Math.PI * 2));
    const yTri_2 = rawTri_2 * v_amp_2;
    line2.setY(i, (yTri_2 + v_offset_2) * scale + yNoise);
  }
}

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