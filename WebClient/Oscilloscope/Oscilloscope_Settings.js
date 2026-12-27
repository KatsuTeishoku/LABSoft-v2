// Settings window of the Oscilloscope page: the counterpart of LABSoft v1's Settings > Calibration.
// It edits frontEndCal (Oscilloscope.js, loaded before this file). The fields are a draft: nothing changes
// on the plot until Apply, which also saves the values in this browser.
(function () {
  "use strict";

  const FILE_FORMAT = "labsoft-v2-oscilloscope-calibration";
  const LABELS = Object.keys(FRONTEND_STEPS);
  const CHANNELS = ["ch1", "ch2"];
  const LIMITS = {
    offset: { min: -2.5, max: 2.5, name: "zero offset", unit: " V" },
    gain: { min: 0.5, max: 2, name: "gain", unit: "" }
  };
  // Measure zero refuses readings that cannot be an input at 0 V.
  const MAX_REST_OFFSET_VOLTS = 0.5;
  const MAX_REST_NOISE_VOLTS = 0.05;

  const panel = document.getElementById("Settings_Window");
  const form = document.getElementById("Settings_Form");
  const header = document.getElementById("Settings_Header");
  const openButton = document.getElementById("Settings_Open");
  const body = document.getElementById("Settings_Table_Body");
  const enableBox = document.getElementById("Settings_Enable");
  const viewSelect = document.getElementById("Settings_View");
  const vrefText = document.getElementById("Settings_Vref");
  const statusText = document.getElementById("Settings_Status");
  const fileInput = document.getElementById("Settings_File");
  const fields = { ch1: {}, ch2: {} };

  LABELS.forEach((label) => {
    const row = body.insertRow();
    const head = document.createElement("th");
    head.scope = "row";
    head.textContent = label;
    row.appendChild(head);
    CHANNELS.forEach((ch) => {
      fields[ch][label] = {};
      Object.keys(LIMITS).forEach((kind) => {
        const input = document.createElement("input");
        input.type = "text";
        input.inputMode = "decimal";
        input.autocomplete = "off";
        input.setAttribute("aria-label", `Channel ${ch.slice(2)}, ${label}, ${LIMITS[kind].name}`);
        row.insertCell().appendChild(input);
        fields[ch][label][kind] = input;
      });
    });
  });

  function eachField(callback) {
    CHANNELS.forEach((ch) => LABELS.forEach((label) => Object.keys(LIMITS).forEach((kind) => {
      callback(fields[ch][label][kind], ch, label, kind);
    })));
  }

  function numberText(value) {
    return String(Number(value.toFixed(6)));
  }

  function setStatus(text, isError) {
    statusText.textContent = text;
    statusText.classList.toggle("settings_error", !!isError);
  }

  function appliedText(ch, label, kind) {
    const entry = frontEndCal[ch][label];
    return numberText(kind === "offset" ? entry.offsetVolts : entry.gain);
  }

  function isDirty() {
    let dirty = enableBox.checked === frontEndCal.bypass || (viewSelect.value === "input") !== frontEndCal.inputReferred;
    eachField((input, ch, label, kind) => {
      dirty = dirty || input.value.trim() !== appliedText(ch, label, kind);
    });
    return dirty;
  }

  function clearInvalid() {
    eachField((input) => input.removeAttribute("aria-invalid"));
  }

  function fillFromApplied() {
    enableBox.checked = !frontEndCal.bypass;
    viewSelect.value = frontEndCal.inputReferred ? "input" : "adc";
    eachField((input, ch, label, kind) => { input.value = appliedText(ch, label, kind); });
    clearInvalid();
  }

  function limitError(value, kind) {
    const limit = LIMITS[kind];
    return Number.isFinite(value) && value >= limit.min && value <= limit.max
      ? "" : `${limit.name} must be a number from ${limit.min} to ${limit.max}${limit.unit}`;
  }

  // The values in the fields, or null after marking the wrong ones.
  function readForm() {
    const values = { ch1: {}, ch2: {} };
    let firstBad = null;
    let message = "";
    clearInvalid();
    eachField((input, ch, label, kind) => {
      const value = input.value.trim() === "" ? NaN : Number(input.value);
      const error = limitError(value, kind);
      if (error) {
        input.setAttribute("aria-invalid", "true");
        firstBad = firstBad || input;
        message = message || `Channel ${ch.slice(2)} ${label}: ${error}.`;
      }
      values[ch][label] = values[ch][label] || {};
      values[ch][label][kind] = value;
    });
    if (firstBad) {
      setStatus(message, true);
      firstBad.focus();
      return null;
    }
    return values;
  }

  function apply() {
    const values = readForm();
    if (!values) {
      return;
    }
    frontEndCal.bypass = !enableBox.checked;
    frontEndCal.inputReferred = viewSelect.value === "input";
    eachField((input, ch, label, kind) => {
      const entry = frontEndCal[ch][label];
      if (kind === "offset") {
        entry.offsetVolts = values[ch][label].offset;
      } else {
        entry.gain = values[ch][label].gain;
        entry.userGain = entry.gain !== FRONTEND_BOARD_GAIN[ch][label];
      }
    });
    const saved = afterFrontEndCalChange();
    fillFromApplied();
    setStatus(saved
      ? "Applied and saved in this browser."
      : "Applied, but this browser did not save it: it is lost when the page reloads. Use Save to file.", !saved);
  }

  function loadFactory() {
    enableBox.checked = true;
    eachField((input, ch, label, kind) => {
      input.value = numberText(kind === "offset" ? 0 : FRONTEND_BOARD_GAIN[ch][label]);
    });
    clearInvalid();
    setStatus("Factory values loaded. Press Apply to use them.");
  }

  function measureZero(ch) {
    const name = `Channel ${ch.slice(2)}`;
    const state = frontEndState[ch];
    const live = connectionState.connected && !isStreamStopped() && !state.pending;
    const rest = live ? restVoltsFromLastFrame(ch === "ch2") : null;
    if (!rest) {
      setStatus(`${name}: no live signal to measure. Press Run and try again.`, true);
      return;
    }
    const offset = rest.volts - dcOffsetVolts;
    if (Math.abs(offset) > MAX_REST_OFFSET_VOLTS || rest.noise > MAX_REST_NOISE_VOLTS) {
      setStatus(`${name} is not at 0 V. Connect its input to GND and try again.`, true);
      return;
    }
    const input = fields[ch][state.appliedLabel].offset;
    input.value = String(Number(offset.toFixed(4)));
    input.removeAttribute("aria-invalid");
    setStatus(`${name} ${state.appliedLabel}: zero offset ${input.value} V measured. Press Apply to use it.`);
  }

  function saveToFile() {
    const values = readForm();
    if (!values) {
      return;
    }
    const data = { format: FILE_FORMAT, version: 1, saved: new Date().toISOString(), enabled: enableBox.checked };
    CHANNELS.forEach((ch) => {
      data[ch] = {};
      LABELS.forEach((label) => {
        data[ch][label] = { zeroOffsetVolts: values[ch][label].offset, gain: values[ch][label].gain };
      });
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
    link.download = `oscilloscope_${data.saved.slice(0, 10)}.labcalibration`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setStatus(`Saved to ${link.download}.${isDirty() ? " These values are not applied yet." : ""}`);
  }

  // Fills the fields from a file's text. The whole file is checked first, so a bad file changes nothing.
  function loadFileText(text, fileName) {
    if (/^osc_adc_vref_chan_\d=/m.test(text)) {
      setStatus(`${fileName} is a LABSoft v1 calibration file. Its values are defined differently and cannot be used here.`, true);
      return;
    }
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // reported below
    }
    if (!data || data.format !== FILE_FORMAT || data.version !== 1 || typeof data.enabled !== "boolean") {
      setStatus(`${fileName} is not an oscilloscope calibration file.`, true);
      return;
    }
    const texts = [];
    let error = "";
    eachField((input, ch, label, kind) => {
      const entry = (data[ch] && data[ch][label]) || {};
      const value = kind === "offset" ? entry.zeroOffsetVolts : entry.gain;
      const problem = limitError(value, kind);
      if (problem) {
        error = error || `${fileName} was not opened. Channel ${ch.slice(2)} ${label}: ${problem}.`;
      } else {
        texts.push([input, numberText(value)]);
      }
    });
    if (error) {
      setStatus(error, true);
      return;
    }
    texts.forEach(([input, value]) => { input.value = value; });
    enableBox.checked = data.enabled;
    clearInvalid();
    setStatus(`${fileName} opened. Press Apply to use it.`);
  }

  window.LABSOFT_updateSettingsVref = function () {
    vrefText.textContent = `${formatNumber(liveVrefVolts)} V`;
  };

  function keepOnScreen(left, top) {
    panel.style.left = `${Math.max(0, Math.min(left, window.innerWidth - panel.offsetWidth))}px`;
    panel.style.top = `${Math.max(0, Math.min(top, window.innerHeight - panel.offsetHeight))}px`;
  }

  function openPanel() {
    if (!panel.open) {
      // Unapplied edits from the last time stay; otherwise show what is in use now.
      if (!panel.dataset.draft) {
        fillFromApplied();
        setStatus("");
      }
      window.LABSOFT_updateSettingsVref();
      panel.show();   // not modal: the plot and the Scaling controls stay usable
      if (!panel.style.left) {
        keepOnScreen((window.innerWidth - panel.offsetWidth) / 2, (window.innerHeight - panel.offsetHeight) / 2);
      } else {
        keepOnScreen(panel.offsetLeft, panel.offsetTop);
      }
      openButton.setAttribute("aria-expanded", "true");
    }
    enableBox.focus();
  }

  function closePanel() {
    if (isDirty()) {
      panel.dataset.draft = "1";
      setStatus("These changes are not applied yet.");
    } else {
      delete panel.dataset.draft;
    }
    panel.close();
    openButton.setAttribute("aria-expanded", "false");
    openButton.focus();
  }

  openButton.addEventListener("click", () => (panel.open ? closePanel() : openPanel()));
  document.getElementById("Settings_Close").addEventListener("click", closePanel);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    apply();
  });
  form.addEventListener("input", (event) => {
    event.target.removeAttribute("aria-invalid");
    setStatus(isDirty() ? "Changes are used after you press Apply." : "");
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel();
    }
  });
  document.getElementById("Settings_Discard").addEventListener("click", () => {
    fillFromApplied();
    setStatus("Changes discarded.");
  });
  document.getElementById("Settings_Factory").addEventListener("click", loadFactory);
  document.getElementById("Settings_Zero_1").addEventListener("click", () => measureZero("ch1"));
  document.getElementById("Settings_Zero_2").addEventListener("click", () => measureZero("ch2"));
  document.getElementById("Settings_Save_File").addEventListener("click", saveToFile);
  document.getElementById("Settings_Open_File").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileInput.value = "";   // so the same file can be opened again
    if (file) {
      file.text().then(
        (text) => loadFileText(text, file.name),
        () => setStatus(`${file.name} could not be read.`, true)
      );
    }
  });

  // Move the window by its title bar.
  header.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest("button")) {
      return;
    }
    const dx = event.clientX - panel.offsetLeft;
    const dy = event.clientY - panel.offsetTop;
    const move = (e) => keepOnScreen(e.clientX - dx, e.clientY - dy);
    const stop = () => {
      header.removeEventListener("pointermove", move);
      header.removeEventListener("pointerup", stop);
      header.removeEventListener("pointercancel", stop);
    };
    header.setPointerCapture(event.pointerId);
    header.addEventListener("pointermove", move);
    header.addEventListener("pointerup", stop);
    header.addEventListener("pointercancel", stop);
  });
  window.addEventListener("resize", () => {
    if (panel.open) {
      keepOnScreen(panel.offsetLeft, panel.offsetTop);
    }
  });
})();
