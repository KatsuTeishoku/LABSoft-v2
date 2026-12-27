// Workspace menu of the Oscilloscope page: export the capture on the plot (CSV, PNG), save and open the
// controls as a file, and go back to the default setup. Uses the globals of Oscilloscope.js, loaded before it.

// Downloads a file named oscilloscope_<date>_<time>.<extension> and returns the name.
function LABSOFT_saveFile(extension, content, type) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const time = `${now.getHours() % 12 || 12}-${two(now.getMinutes())}-${two(now.getSeconds())}${now.getHours() < 12 ? "AM" : "PM"}`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  link.download = `oscilloscope_${day}_${time}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  return link.download;
}

(function () {
  "use strict";

  const FILE_FORMAT = "labsoft-v2-oscilloscope-workspace";
  const CSV_DETAILS_KEY = "labsoft.workspace.csvDetails";
  const MESSAGE_MS = 12000;
  const byId = (id) => document.getElementById(id);
  const openButton = byId("Workspace_Open");
  const menu = byId("Workspace_Menu");
  const csvDetails = byId("Workspace_Csv_Details");
  const fileInput = byId("Workspace_File");
  const messageBox = byId("Workspace_Message");
  const undoButton = byId("Workspace_Undo");
  let messageTimer = null;
  let undoSetup = null;

  function showMessage(text, options = {}) {
    clearTimeout(messageTimer);
    byId("Workspace_Message_Text").textContent = text;
    messageBox.classList.toggle("workspace_error", !!options.error);
    undoSetup = options.undo || null;
    undoButton.hidden = !undoSetup;
    messageBox.hidden = false;
    messageTimer = setTimeout(hideMessage, MESSAGE_MS);
  }

  function hideMessage() {
    clearTimeout(messageTimer);
    messageBox.hidden = true;
  }

  // --- Export -----------------------------------------------------------------------------------

  const CHANNELS = [
    { key: "ch1", name: "Channel 1", color: "#ffff00", controls: ch1Controls },
    { key: "ch2", name: "Channel 2", color: "#00cec8", controls: ch2Controls }
  ];

  // The channels to export, or null after saying why there is nothing to export.
  function exportChannels() {
    const channels = CHANNELS.filter((ch) => channelConfig[ch.key].enabled);
    if (!shownCapture || !(shownCapture.sampleRate > 0)) {
      showMessage("Nothing to export yet: there is no capture on the plot. Press Run first.", { error: true });
      return null;
    }
    if (channels.length === 0) {
      showMessage("Nothing to export: both channels are off.", { error: true });
      return null;
    }
    return channels;
  }

  function timeText(ms) {
    return new Date(ms).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "medium" }).replace(/\u202f/g, " ");
  }

  function voltagePlace() {
    return frontEndCal.bypass ? "at the ADC, uncalibrated" : frontEndCal.inputReferred ? "at the input" : "at the ADC";
  }

  function captureTime(index) {
    return (index - shownCapture.triggerIndex) / shownCapture.sampleRate;
  }

  function exportCsv() {
    const channels = exportChannels();
    if (!channels) {
      return;
    }
    const capture = shownCapture;
    const view = new DataView(capture.bytes);
    const rows = [];
    let empty = 0;
    for (let i = 0; i < capture.sampleCount; i++) {
      const raw = view.getUint32(16 + i * 4, false);
      // An all-zero word is a sample that never arrived, not a voltage.
      empty += raw === 0 ? 1 : 0;
      const volts = channels.map((ch) => (raw === 0 ? "" : shownCaptureVolts(raw, ch.key === "ch2").toFixed(5)));
      rows.push([captureTime(i).toFixed(9), ...volts].join(","));
    }
    const lines = [];
    if (csvDetails.getAttribute("aria-checked") === "true") {
      lines.push(
        "# LABSoft v2 oscilloscope",
        `# Captured: ${timeText(capture.receivedAt).replace(/,/g, "")}`,
        `# Sample rate: ${capture.sampleRate} Hz`,
        `# Samples per channel: ${capture.sampleCount}`,
        `# Empty samples (left blank): ${empty}`,
        "# Time 0 is the trigger marker on the plot",
        `# Voltage shown: ${voltagePlace().replace(",", ";")}`
      );
      channels.forEach((ch) => {
        const cal = frontEndCal[ch.key][capture[ch.key].label];
        const correction = frontEndCal.bypass ? "calibration off" : `gain ${cal.gain}; zero offset ${cal.offsetVolts} V`;
        lines.push(`# ${ch.name}: scaling ${capture[ch.key].label}; ${capture[ch.key].ac ? "AC" : "DC"} coupling; ${correction}`);
      });
    }
    lines.push(["Time (s)", ...channels.map((ch) => `${ch.name} (V)`)].join(","), ...rows);
    const name = LABSOFT_saveFile("csv", lines.join("\r\n") + "\r\n", "text/csv");
    showMessage(`Saved ${name} (${capture.sampleCount} samples per channel${empty ? `, ${empty} empty` : ""}).`);
  }

  // Draws the plot again at a fixed size, so the image does not depend on the window size.
  function drawImage(channels) {
    const capture = shownCapture;
    const width = 1600;
    const height = 1000;
    const plot = { x: 150, y: 70, w: 1410, h: 740 };
    const image = document.createElement("canvas");
    image.width = width;
    image.height = height;
    const ctx = image.getContext("2d");
    const font = (px, weight = 400) => { ctx.font = `${weight} ${px}px Roboto, Arial, sans-serif`; };
    const text = (value, x, y, color, align = "left") => {
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(value, x, y);
    };
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.textBaseline = "middle";

    ctx.save();
    ctx.translate(plot.x, plot.y);
    drawGridLines(ctx, plot.w, plot.h);
    ctx.restore();

    // Traces: every sample of the visible window, from the values on the plot.
    const intervals = Math.max(1, capture.windowCount - 1);
    const shift = capture.windowStart - Math.floor(capture.windowStart);
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    channels.forEach((ch) => {
      const volts = nextFrameBuffer[ch.key];
      ctx.strokeStyle = ch.color;
      ctx.beginPath();
      for (let i = 0; i < capture.copyCount; i++) {
        const x = plot.x + ((i - shift) / intervals) * plot.w;
        const y = plot.y + ((1 - voltsToY(volts[i], channelConfig[ch.key])) / 2) * plot.h;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    });

    const triggerFraction = (capture.triggerIndex - capture.windowStart) / intervals;
    const triggerMode = triggerControls.mode.value;
    const triggerChannel = triggerControls.source.value === "Ch. 2" ? "ch2" : "ch1";
    if (triggerMode !== "None") {
      const x = plot.x + triggerFraction * plot.w;
      const y = plot.y + ((1 - voltsToY(getTriggerLevelVolts(), channelConfig[triggerChannel])) / 2) * plot.h;
      ctx.strokeStyle = "#ff9f1a";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(x, plot.y);
      ctx.lineTo(x, plot.y + plot.h);
      ctx.moveTo(plot.x, y);
      ctx.lineTo(plot.x + plot.w, y);
      ctx.stroke();
    }
    ctx.restore();

    // Axes, with a sign on the volts (the page shows them without).
    font(20);
    channels.forEach((ch, column) => {
      const x = plot.x - 12 - (channels.length - 1 - column) * 52;
      for (let i = 0; i <= verticalDivisions; i++) {
        const volts = gridLineInputVolts(channelConfig[ch.key], i);
        text(formatNumber(Math.abs(volts) < 1e-9 ? 0 : volts), x, plot.y + (i / verticalDivisions) * plot.h, ch.color, "right");
      }
      text(ch.key.toUpperCase(), x, plot.y - 24, ch.color, "right");
    });
    const span = intervals / capture.sampleRate;
    const unit = chooseTimeUnit(span);
    for (let i = 0; i <= horizontalDivisions; i++) {
      const seconds = (i / horizontalDivisions - triggerFraction) * span;
      const value = Math.abs(seconds) < span * 1e-6 ? 0 : seconds / unit.unitScale;
      text(toSignificant(value, 4), plot.x + (i / horizontalDivisions) * plot.w, plot.y + plot.h + 22, "#ddd", "center");
    }
    text(`Time (${unit.unit})`, plot.x + plot.w / 2, plot.y + plot.h + 54, "#ddd", "center");
    ctx.save();
    ctx.translate(22, plot.y + plot.h / 2);
    ctx.rotate(-Math.PI / 2);
    text(`Voltage ${voltagePlace()} (V)`, 0, 0, "#ddd", "center");
    ctx.restore();

    // What the settings were.
    font(22, 500);
    text("LABSoft v2 oscilloscope", plot.x + plot.w / 2, 28, "#fff", "center");
    font(20);
    text(timeText(capture.receivedAt), plot.x + plot.w, 28, "#ddd", "right");
    let y = plot.y + plot.h + 96;
    channels.forEach((ch) => {
      text(`${ch.name}: ${ch.controls.range.value}, vertical offset ${ch.controls.offset.value}, `
        + `scaling ${capture[ch.key].label}, ${capture[ch.key].ac ? "AC" : "DC"} coupling`, plot.x, y, ch.color);
      y += 32;
    });
    const trigger = triggerMode === "None" ? "Trigger: none"
      : `Trigger: ${triggerMode}, Channel ${triggerChannel.slice(2)}, ${triggerControls.slope.value.toLowerCase()} edge at ${triggerControls.level.value}`;
    text(`${formatTimePerDiv(span / horizontalDivisions)}, ${formatSamplingRate(capture.sampleRate)}, `
      + `${capture.sampleCount} samples per channel (${capture.windowCount} shown). ${trigger}`, plot.x, y, "#ddd");
    return image;
  }

  function exportPng() {
    const channels = exportChannels();
    if (!channels) {
      return;
    }
    // Everything is drawn now, so a new frame during the encoding does not matter.
    drawImage(channels).toBlob((blob) => {
      if (blob) {
        showMessage(`Saved ${LABSOFT_saveFile("png", blob)}.`);
      } else {
        showMessage("The browser could not make the image.", { error: true });
      }
    }, "image/png");
  }

  // --- Save and open the setup ------------------------------------------------------------------
  // Left out on purpose: calibration (it belongs to the board and has its own file) and AC coupling,
  // which opening a workspace always turns off: releasing the relay puts almost 5 V on its Pi pin.

  const NUMBER = {
    volts: /^-?(\d+\.?\d*|\.\d+)\s*([u\u00b5\u03bc]V|mV|V)?$/i,
    voltsPerDiv: /^(\d+\.?\d*|\.\d+)\s*([u\u00b5\u03bc]V|mV|V)?(\/div)?$/i,
    time: /^-?(\d+\.?\d*|\.\d+)\s*(ns|[u\u00b5\u03bc]s|ms|s)?$/i,
    rate: /^(\d+\.?\d*|\.\d+)\s*(MHz|kHz|Hz)?$/i,
    samples: /^\d{1,5}$/
  };
  // [section, name in the file, name in messages, control, format (none for a menu)], in the order they are applied.
  const FIELDS = [
    ["channel1", "scaling", "Channel 1 Scaling", ch1Controls.scale],
    ["channel1", "range", "Channel 1 Range", ch1Controls.range, "voltsPerDiv"],
    ["channel1", "offset", "Channel 1 Vertical Offset", ch1Controls.offset, "volts"],
    ["channel2", "scaling", "Channel 2 Scaling", ch2Controls.scale],
    ["channel2", "range", "Channel 2 Range", ch2Controls.range, "voltsPerDiv"],
    ["channel2", "offset", "Channel 2 Vertical Offset", ch2Controls.offset, "volts"],
    ["run", "mode", "Mode", runControls.modeInput],
    ["trigger", "mode", "Trigger Mode", triggerControls.mode],
    ["trigger", "source", "Trigger Source", triggerControls.source],
    ["trigger", "type", "Trigger Type", triggerControls.type],
    ["trigger", "condition", "Trigger Condition", triggerControls.slope],
    ["trigger", "position", "Trigger Position", triggerControls.position],
    ["trigger", "level", "Trigger Level", triggerControls.level, "volts"],
    ["trigger", "hysteresis", "Trigger Hysteresis", triggerControls.hysteresis],
    ["trigger", "holdoff", "Trigger Holdoff", triggerControls.holdoff],
    ["trigger", "autoTimeout", "Trigger Auto Timeout", triggerControls.autoTimeout],
    ["horizontal", "samples", "Samples", acquisitionControls.samples, "samples"],
    ["horizontal", "spiClock", "SPI clock", acquisitionControls.spiClock],
    ["horizontal", "sampleRate", "Sampling Rate", acquisitionControls.rate, "rate"],
    ["horizontal", "offset", "Horizontal Offset", hOffsetControl, "time"]
  ];
  // These depend on the Pi, so applySetup handles them one after the other.
  const STAGED = ["spiClock", "sampleRate"];
  const isStaged = (section, name) => section === "horizontal" && (STAGED.includes(name) || name === "offset");

  function makeSetup(valueOf, enabledOf) {
    const setup = {};
    FIELDS.forEach(([section, name, , control]) => {
      setup[section] = setup[section] || {};
      setup[section][name] = valueOf(control);
    });
    setup.channel1.enabled = enabledOf("ch1");
    setup.channel2.enabled = enabledOf("ch2");
    return setup;
  }

  function currentSetup() {
    const setup = makeSetup((control) => control.value.trim(), (ch) => channelConfig[ch].enabled);
    if (getSampleRate() <= 0) {
      // Stopped shows 0 Hz: keep the rate that Run goes back to.
      setup.horizontal.sampleRate = runState.lastRunningRateLabel;
    }
    return setup;
  }

  // The values written in Oscilloscope.html.
  function defaultSetup() {
    return makeSetup((control) => {
      if (control.options) {
        const options = Array.from(control.options);
        return (options.find((option) => option.defaultSelected) || options[0]).value;
      }
      return control.defaultValue;
    }, () => true);
  }

  // Why a setup cannot be used, or "".
  function setupError(setup) {
    for (const [section, name, title, control, format] of FIELDS) {
      const value = setup[section] && setup[section][name];
      let good = typeof value === "string";
      if (good && format) {
        good = NUMBER[format].test(value.trim());
      } else if (good && name !== "spiClock") {
        good = Array.from(control.options).some((option) => option.value === value);
      } else if (good) {
        good = /^\d{7,8}$/.test(value);
      }
      if (good && format === "samples") {
        good = Number(value) <= MAX_SAMPLE_COUNT;
      }
      if (good && (format === "rate" || format === "voltsPerDiv")) {
        good = parseFloat(value) > 0;
      }
      if (!good) {
        return `${title} is missing or not valid`;
      }
    }
    if (typeof setup.channel1.enabled !== "boolean" || typeof setup.channel2.enabled !== "boolean") {
      return "Channel Enable is missing or not valid";
    }
    return "";
  }

  // Without the limits that parseSamplingRate applies.
  function rateInHz(value) {
    return Math.round(parseFloat(value) * (/mhz/i.test(value) ? 1e6 : /khz/i.test(value) ? 1e3 : 1));
  }

  function setControl(control, value) {
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function waitFor(condition, timeoutMs) {
    const start = Date.now();
    return new Promise((resolve) => {
      (function check() {
        if (condition() || Date.now() - start >= timeoutMs) {
          resolve();
        } else {
          setTimeout(check, 50);
        }
      })();
    });
  }

  let setupNumber = 0;

  // Applies a checked setup through the controls, as if the user had set them. Resolves to a note, "" when
  // everything was used, or null when a newer setup replaced this one.
  async function applySetup(setup) {
    const mine = ++setupNumber;
    let note = "";
    const horizontal = setup.horizontal;
    CHANNELS.forEach((ch) => {
      setChannelEnabled(ch.key, setup[ch.key === "ch1" ? "channel1" : "channel2"].enabled);
      if (ch.controls.coupling.classList.contains("active")) {
        ch.controls.coupling.click();
      }
    });
    FIELDS.forEach(([section, name, , control]) => {
      if (!isStaged(section, name) && control.value !== setup[section][name]) {
        setControl(control, setup[section][name]);
      }
    });

    // The highest rate depends on the SPI clock, so the Pi must take the clock before the rate is set.
    const spi = acquisitionControls.spiClock;
    if (spi.value !== horizontal.spiClock) {
      if (spi.disabled || !Array.from(spi.options).some((option) => option.value === horizontal.spiClock)) {
        note = " The SPI clock was kept: the Pi does not accept this one.";
      } else {
        setControl(spi, horizontal.spiClock);
        await waitFor(() => !(spiClockPending.hz > 0), SPI_CLOCK_PENDING_MS + 1000);
      }
    }
    if (mine !== setupNumber) {
      return null;
    }

    const wantedHz = parseSamplingRate(horizontal.sampleRate);
    const rateLabel = formatSamplingRate(wantedHz);
    if (getSampleRate() <= 0) {
      // Stopped: stay stopped, and Run starts at the new rate.
      runState.lastRunningRateLabel = rateLabel;
      runState.lastRunningSampleRate = wantedHz;
    } else {
      setControl(acquisitionControls.rate, rateLabel);
      // The offset is counted in samples, so it needs the frames of the new rate and length.
      if (connectionState.connected) {
        await waitFor(() => lastIngestedFrameBytes && ratesAgree(lastPacketSampleRate, wantedHz, 0.05)
          && new DataView(lastIngestedFrameBytes).getUint32(8, false) === getAcquisitionSampleCount(), 3000);
        if (mine !== setupNumber) {
          return null;
        }
      }
    }
    setControl(hOffsetControl, horizontal.offset);
    window.updateLabels();
    if (wantedHz < rateInHz(horizontal.sampleRate)) {
      note += ` The sampling rate was limited to ${rateLabel}.`;
    }
    if (!connectionState.connected) {
      note += " The Pi is not connected; when it connects, its own samples, sampling rate and SPI clock are used.";
    }
    return note;
  }

  function useSetup(setup, doneText) {
    const undo = currentSetup();
    applySetup(setup).then((note) => {
      if (note !== null) {
        showMessage(doneText + note, { undo: setupError(undo) ? null : undo });
      }
    });
  }

  function saveWorkspace() {
    const setup = currentSetup();
    const error = setupError(setup);
    if (error) {
      showMessage(`Not saved: ${error}.`, { error: true });
      return;
    }
    const data = Object.assign({ format: FILE_FORMAT, version: 1, saved: new Date().toISOString() }, setup);
    showMessage(`Saved ${LABSOFT_saveFile("labworkspace", JSON.stringify(data, null, 2) + "\n", "application/json")}.`);
  }

  // The whole file is checked first, so a bad file changes nothing.
  function openWorkspaceText(text, fileName) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // reported below
    }
    if (!data || data.format !== FILE_FORMAT || data.version !== 1) {
      showMessage(`${fileName} is not an oscilloscope workspace file.`, { error: true });
      return;
    }
    const error = setupError(data);
    if (error) {
      showMessage(`${fileName} was not opened: ${error}.`, { error: true });
      return;
    }
    useSetup(data, `Opened ${fileName}.`);
  }

  // --- Menu -------------------------------------------------------------------------------------

  const items = Array.from(menu.querySelectorAll("button"));

  function openMenu(index) {
    menu.hidden = false;
    openButton.setAttribute("aria-expanded", "true");
    items[index].focus();
  }

  function closeMenu(focusButton) {
    menu.hidden = true;
    openButton.setAttribute("aria-expanded", "false");
    if (focusButton) {
      openButton.focus();
    }
  }

  openButton.addEventListener("click", () => (menu.hidden ? openMenu(0) : closeMenu(true)));
  openButton.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openMenu(0);
    }
  });
  menu.addEventListener("keydown", (event) => {
    const at = items.indexOf(document.activeElement);
    const next = { ArrowDown: (at + 1) % items.length, ArrowUp: (at - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      items[next].focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !event.target.closest(".menu_dropdown")) {
      closeMenu(false);
    }
  });

  function onItem(id, action) {
    byId(id).addEventListener("click", () => {
      closeMenu(true);
      action();
    });
  }
  onItem("Workspace_Export_Csv", exportCsv);
  onItem("Workspace_Export_Png", exportPng);
  onItem("Workspace_Save", saveWorkspace);
  onItem("Workspace_Load", () => fileInput.click());
  onItem("Workspace_Default", () => useSetup(defaultSetup(), "Default setup restored."));

  try {
    csvDetails.setAttribute("aria-checked", String(window.localStorage.getItem(CSV_DETAILS_KEY) !== "false"));
  } catch {
    // Storage unavailable: details stay on.
  }
  csvDetails.addEventListener("click", () => {
    const on = csvDetails.getAttribute("aria-checked") !== "true";
    csvDetails.setAttribute("aria-checked", String(on));
    try {
      window.localStorage.setItem(CSV_DETAILS_KEY, String(on));
    } catch {
      // The choice lasts until the page is reloaded.
    }
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileInput.value = "";   // so the same file can be opened again
    if (file) {
      file.text().then(
        (text) => openWorkspaceText(text, file.name),
        () => showMessage(`${file.name} could not be read.`, { error: true })
      );
    }
  });
  undoButton.addEventListener("click", () => {
    if (undoSetup) {
      useSetup(undoSetup, "Previous setup restored.");
    }
  });
  byId("Workspace_Message_Close").addEventListener("click", hideMessage);
})();
