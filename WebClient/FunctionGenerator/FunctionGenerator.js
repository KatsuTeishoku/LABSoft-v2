(function () {
  "use strict";

  const FG_MIN_HZ = 0.1;
  const FG_MAX_HZ = 12500000;
  const CHANNEL = typeof window.LABSOFT_FG_CHANNEL === "number" ? window.LABSOFT_FG_CHANNEL : 0;
  const WS_URL = window.LABSOFT_FG_WS_URL || "ws://lab2pi0host.local:8080/ws";

  const runButton = document.getElementById("FG_Run_Button");
  const statusEl = document.getElementById("FG_Status");
  const freqInput = document.getElementById("FG_Frequency");
  const periodInput = document.getElementById("FG_Period");
  const actualEl = document.getElementById("FG_Actual");
  const waveButtons = Array.from(document.querySelectorAll(".fg_wave_btn"));

  let ws = null;
  let reconnectTimer = null;
  let reconnectDelayMs = 1000;
  let reconnectEnabled = true;
  let hasConnectedBefore = false;
  let syncingFromServer = false;
  let lastError = "";
  let sentAtMs = 0;
  let lastRoundTripMs = 0;
  let lastSpiUs = 0;

  const state = {
    enabled: false,
    waveType: "sine",
    frequency: 100,
    period: 0.01,
  };
  const DEFAULT_SETUP = { waveType: state.waveType, frequency: state.frequency };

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

  function parseFrequency(value) {
    if (value === undefined || value === null || value === "") {
      return NaN;
    }
    const text = String(value).trim().toLowerCase().replace(/\s+/g, "");
    const match = text.match(/-?(\d+\.?\d*|\.\d+)/);
    if (!match) {
      return NaN;
    }
    const numeric = parseFloat(match[0]);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      return NaN;
    }
    if (text.includes("mhz")) {
      return numeric * 1e6;
    }
    if (text.includes("khz")) {
      return numeric * 1e3;
    }
    if (text.includes("hz")) {
      return numeric;
    }
    return numeric;
  }

  function formatFrequency(hz) {
    if (!Number.isFinite(hz) || hz <= 0) {
      return "0 Hz";
    }
    if (hz >= 1e6) {
      return `${formatNumber(hz / 1e6)} MHz`;
    }
    if (hz >= 1e3) {
      return `${formatNumber(hz / 1e3)} kHz`;
    }
    return `${formatNumber(hz)} Hz`;
  }

  // The frequency the Pi reports, to 0.001 Hz. Without a number (not known yet, or not connected): "--".
  function showActualFrequency(hz) {
    if (!actualEl) {
      return;
    }
    if (!(hz > 0)) {
      actualEl.textContent = "--";
    } else if (hz >= 1e6) {
      actualEl.textContent = `${Number((hz / 1e6).toFixed(9))} MHz`;
    } else if (hz >= 1e3) {
      actualEl.textContent = `${Number((hz / 1e3).toFixed(6))} kHz`;
    } else {
      actualEl.textContent = `${Number(hz.toFixed(3))} Hz`;
    }
  }

  function parsePeriod(value) {
    if (!value) {
      return NaN;
    }
    /* "µs" / "μs" (micro sign or Greek mu) mean us; before, "5 µs" fell through to "s" and became 5 s. */
    const text = String(value).trim().toLowerCase().replace(/\s+/g, "").replace(/[µμ]s/g, "us");
    const match = text.match(/-?(\d+\.?\d*|\.\d+)/);
    if (!match) {
      return NaN;
    }
    const num = parseFloat(match[0]);
    if (!Number.isFinite(num) || num <= 0) {
      return NaN;
    }
    if (text.includes("ms")) {
      return num * 1e-3;
    }
    if (text.includes("us")) {
      return num * 1e-6;
    }
    if (text.includes("ns")) {
      return num * 1e-9;
    }
    if (text.includes("s")) {
      return num;
    }
    return num;
  }

  function formatPeriod(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return "0 s";
    }
    if (seconds >= 1) {
      return `${formatNumber(seconds)} s`;
    }
    if (seconds >= 1e-3) {
      return `${formatNumber(seconds * 1e3)} ms`;
    }
    if (seconds >= 1e-6) {
      return `${formatNumber(seconds * 1e6)} us`;
    }
    return `${formatNumber(seconds * 1e9)} ns`;
  }

  function isFrequencyInRange(hz) {
    return Number.isFinite(hz) && hz >= FG_MIN_HZ && hz <= FG_MAX_HZ;
  }

  function scopeFieldToNumber(kind, value) {
    if (value === undefined || value === null || value === "") {
      return NaN;
    }
    if (kind === "frequency") {
      return parseFrequency(value);
    }
    if (kind === "period") {
      return parsePeriod(value);
    }
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : NaN;
  }

  function findCanonicalStepIndex(current, steps) {
    if (!Number.isFinite(current) || steps.length === 0) {
      return -1;
    }
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < steps.length; i++) {
      const distance = Math.abs(steps[i].num - current);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  function setupScopeField(input, onCommit) {
    if (!input) {
      return;
    }
    const kind = input.dataset.fieldKind || "";
    const steps = (input.dataset.stepValues || "")
      .split(",")
      .map((label) => label.trim())
      .filter(Boolean)
      .map((label) => ({ label, num: scopeFieldToNumber(kind, label) }))
      .filter((entry) => Number.isFinite(entry.num))
      .sort((a, b) => a.num - b.num);

    const clampMin = Number.isFinite(parseFloat(input.dataset.min)) ? parseFloat(input.dataset.min) : -Infinity;
    const clampMax = Number.isFinite(parseFloat(input.dataset.max)) ? parseFloat(input.dataset.max) : Infinity;

    function markValidity() {
      const num = scopeFieldToNumber(kind, input.value);
      let valid = Number.isFinite(num);
      if (kind === "frequency") {
        valid = isFrequencyInRange(num);
      } else if (kind === "period") {
        valid = Number.isFinite(num) && num > 0 && isFrequencyInRange(1 / num);
      }
      input.classList.toggle("invalid", !valid);
      return num;
    }

    function clampTyped() {
      const num = scopeFieldToNumber(kind, input.value);
      if (!Number.isFinite(num)) {
        return num;
      }
      let clamped = Math.min(clampMax, Math.max(clampMin, num));
      if (kind === "frequency") {
        clamped = Math.min(FG_MAX_HZ, Math.max(FG_MIN_HZ, clamped));
        input.value = formatFrequency(clamped);
      } else if (kind === "period") {
        const freq = 1 / clamped;
        if (isFrequencyInRange(freq)) {
          input.value = formatPeriod(clamped);
        }
      }
      return scopeFieldToNumber(kind, input.value);
    }

    function commit() {
      clampTyped();
      const num = markValidity();
      if (!Number.isFinite(num)) {
        return;
      }
      if (kind === "frequency" && !isFrequencyInRange(num)) {
        return;
      }
      if (kind === "period") {
        const freq = 1 / num;
        if (!isFrequencyInRange(freq)) {
          return;
        }
      }
      if (typeof onCommit === "function") {
        onCommit(num);
      }
    }

    function step(direction) {
      const current = scopeFieldToNumber(kind, input.value);
      if (steps.length === 0) {
        return;
      }
      let targetIndex;
      if (!Number.isFinite(current)) {
        targetIndex = direction > 0 ? 0 : steps.length - 1;
      } else {
        let currentIndex = steps.findIndex((entry) => Math.abs(entry.num - current) < 1e-9);
        if (currentIndex === -1) {
          currentIndex = findCanonicalStepIndex(current, steps);
        }
        if (direction > 0) {
          targetIndex = steps[currentIndex].num <= current + 1e-9
            ? Math.min(steps.length - 1, currentIndex + 1)
            : currentIndex;
        } else {
          targetIndex = steps[currentIndex].num >= current - 1e-9
            ? Math.max(0, currentIndex - 1)
            : currentIndex;
        }
      }
      input.value = steps[targetIndex].label;
      markValidity();
      commit();
    }

    input.addEventListener("wheel", function (event) {
      if (document.activeElement !== input) {
        return;
      }
      event.preventDefault();
      step(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });

    input.addEventListener("change", commit);
    input.addEventListener("input", markValidity);
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
        input.blur();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        step(1);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        step(-1);
      }
    });

    markValidity();
  }

  function setStatus(text) {
    if (!statusEl) {
      return;
    }
    const parts = [text];
    if (lastError) {
      parts.push("Error: " + lastError);
    }
    if (lastRoundTripMs > 0) {
      parts.push(lastRoundTripMs.toFixed(1) + " ms round trip");
    }
    if (lastSpiUs > 0) {
      parts.push((lastSpiUs / 1000).toFixed(2) + " ms on the Pi");
    }
    parts.push("Channel " + CHANNEL);
    statusEl.textContent = parts.join(" · ");
  }

  function sendCommand(payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      lastError = "Not connected";
      setStatus("Disconnected");
      scheduleReconnect();
      return false;
    }
    try {
      ws.send(JSON.stringify(payload));
      lastError = "";
      sentAtMs = performance.now();
      return true;
    } catch (err) {
      lastError = err.message || String(err);
      setStatus("Send failed");
      return false;
    }
  }

  function currentWsUrl() {
    return window.LABSOFT_FG_WS_URL || WS_URL;
  }

  function isWsLive(sock) {
    return sock && (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING);
  }

  function discardSocket(sock) {
    if (!sock) {
      return;
    }
    try {
      sock.close();
    } catch (err) { /* already closing */ }
  }

  function pushUiStateToServer() {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }
    /* Restore the wave type and frequency only. Run/Stop is never re-sent: after a server restart the output stays
       off until Run is clicked (user's choice, 16 Dec 2026), and after a short network drop the server's own
       Run/Stop state is kept. The fg.state replies set the Run button to what the Pi really does. */
    sendCommand({ cmd: "fg.setWaveType", channel: CHANNEL, waveType: state.waveType });
    sendCommand({ cmd: "fg.setFrequency", channel: CHANNEL, frequency: state.frequency });
  }

  function connectWebSocket() {
    if (!reconnectEnabled) {
      return;
    }
    if (isWsLive(ws)) {
      return;
    }
    discardSocket(ws);
    ws = null;
    setStatus("Connecting…");
    let socket;
    try {
      socket = new WebSocket(currentWsUrl(), "fg");
    } catch (err) {
      lastError = err.message || String(err);
      scheduleReconnect();
      return;
    }
    ws = socket;

    ws.addEventListener("open", function () {
      if (ws !== socket) {
        return;
      }
      reconnectDelayMs = 1000;
      lastError = "";
      setStatus("Connected");
      sendCommand({ cmd: "fg.getState", channel: CHANNEL });
      if (hasConnectedBefore) {
        pushUiStateToServer();
      }
      hasConnectedBefore = true;
    });

    ws.addEventListener("message", function (event) {
      if (typeof event.data !== "string") {
        return;
      }
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (err) {
        return;
      }
      if (msg && msg.type === "fg.error") {
        /* Show why the Pi refused (e.g. "function generator is not available" when GPIO did not open);
           before, the page kept saying "Connected" and the Run button looked as if it worked. */
        lastError = typeof msg.message === "string" && msg.message ? msg.message : "command rejected";
      } else if (msg && msg.type === "fg.state") {
        lastError = "";
      }
      if (msg && (msg.type === "fg.state" || msg.type === "fg.error")) {
        if (!sentAtMs) {
          setStatus(ws.readyState === WebSocket.OPEN ? "Connected" : "Disconnected");
        }
        if (sentAtMs) {
          lastRoundTripMs = performance.now() - sentAtMs;
          sentAtMs = 0;
          lastSpiUs = Number.isFinite(msg.spiUs) ? msg.spiUs : 0;
          setStatus(ws.readyState === WebSocket.OPEN ? "Connected" : "Disconnected");
        }
      }
      if (msg && msg.type === "fg.state") {
        if (typeof msg.channel === "number" && msg.channel !== CHANNEL) {
          return;
        }
        applyServerState(msg);
      }
    });

    ws.addEventListener("close", function () {
      if (ws !== socket) {
        return;     /* an old socket closing after a new one opened: the page is still connected */
      }
      ws = null;
      showActualFrequency(0);
      setStatus("Disconnected · reconnecting…");
      scheduleReconnect();
    });

    ws.addEventListener("error", function () {
      if (ws !== socket) {
        return;
      }
      lastError = "WebSocket error";
      setStatus("Connection error · reconnecting…");
      scheduleReconnect();
    });
  }

  function scheduleReconnect() {
    if (!reconnectEnabled) {
      return;
    }
    if (isWsLive(ws)) {
      return;
    }
    if (reconnectTimer) {
      return;
    }
    const delay = reconnectDelayMs;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connectWebSocket();
    }, delay);
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15000);
  }

  function kickReconnect() {
    if (!reconnectEnabled) {
      return;
    }
    if (isWsLive(ws)) {
      return;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnectDelayMs = 1000;
    connectWebSocket();
  }

  window.addEventListener("online", kickReconnect);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") {
      kickReconnect();
    }
  });
  window.addEventListener("beforeunload", function () {
    reconnectEnabled = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    discardSocket(ws);
    ws = null;
  });
  function applyServerState(msg) {
    syncingFromServer = true;
    try {
      if (typeof msg.enabled === "boolean") {
        state.enabled = msg.enabled;
        updateRunButton();
      }
      if (typeof msg.waveType === "string" && msg.waveType) {
        state.waveType = msg.waveType;
        updateWaveButtons();
      }
      if (Number.isFinite(msg.frequency) && msg.frequency > 0) {
        state.frequency = msg.frequency;
        state.period = 1 / msg.frequency;
        if (freqInput) {
          freqInput.value = formatFrequency(state.frequency);
          freqInput.classList.remove("invalid");
        }
        if (periodInput) {
          periodInput.value = formatPeriod(state.period);
          periodInput.classList.remove("invalid");
        }
      } else if (Number.isFinite(msg.period) && msg.period > 0) {
        state.period = msg.period;
        state.frequency = 1 / msg.period;
        if (freqInput) {
          freqInput.value = formatFrequency(state.frequency);
          freqInput.classList.remove("invalid");
        }
        if (periodInput) {
          periodInput.value = formatPeriod(state.period);
          periodInput.classList.remove("invalid");
        }
      }
      showActualFrequency(msg.actualFrequency);
      updateOutputLabel();
    } finally {
      syncingFromServer = false;
    }
  }

  function updateRunButton() {
    if (!runButton) {
      return;
    }
    const running = state.enabled;
    runButton.textContent = running ? "Stop" : "Run";
    runButton.classList.toggle("scope_run_btn_run", running);
    runButton.classList.toggle("scope_run_btn_stop", !running);
    runButton.setAttribute("aria-pressed", running ? "true" : "false");
    waveButtons.forEach(function (btn) {
      btn.classList.toggle("running", running);
    });
  }

  function updateWaveButtons() {
    waveButtons.forEach(function (btn) {
      const wave = btn.dataset.wave;
      const selected = wave === state.waveType;
      btn.classList.toggle("selected", selected);
      btn.setAttribute("aria-pressed", selected ? "true" : "false");
    });
  }

  function updateOutputLabel() {
    /* preview/output label removed */
  }

  function onFrequencyCommit(hz) {
    if (syncingFromServer || !isFrequencyInRange(hz)) {
      return;
    }
    state.frequency = hz;
    state.period = 1 / hz;
    syncingFromServer = true;
    if (periodInput) {
      periodInput.value = formatPeriod(state.period);
      periodInput.classList.remove("invalid");
    }
    syncingFromServer = false;
    updateOutputLabel();
    sendCommand({ cmd: "fg.setFrequency", channel: CHANNEL, frequency: hz });
  }

  function onPeriodCommit(seconds) {
    if (syncingFromServer) {
      return;
    }
    const hz = 1 / seconds;
    if (!isFrequencyInRange(hz)) {
      return;
    }
    state.period = seconds;
    state.frequency = hz;
    syncingFromServer = true;
    if (freqInput) {
      freqInput.value = formatFrequency(state.frequency);
      freqInput.classList.remove("invalid");
    }
    syncingFromServer = false;
    updateOutputLabel();
    sendCommand({ cmd: "fg.setPeriod", channel: CHANNEL, period: seconds });
  }

  if (runButton) {
    runButton.addEventListener("click", function () {
      /* Change the button only when the command was sent: a click while disconnected is not replayed later
         (the output must stay off until Run reaches the Pi), so the button must not show "Stop" for it. */
      const run = !state.enabled;
      if (sendCommand({ cmd: run ? "fg.run" : "fg.stop", channel: CHANNEL })) {
        state.enabled = run;
        updateRunButton();
      }
    });
  }

  waveButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      const wave = btn.dataset.wave;
      if (!wave || wave === state.waveType) {
        return;
      }
      state.waveType = wave;
      updateWaveButtons();
      sendCommand({ cmd: "fg.setWaveType", channel: CHANNEL, waveType: wave });
    });
  });

  setupScopeField(freqInput, onFrequencyCommit);
  setupScopeField(periodInput, onPeriodCommit);

  // --- Workspace menu: save and open the wave type and frequency. Run/Stop is never saved or changed. ---
  const WORKSPACE_FORMAT = "labsoft-v2-function-generator-workspace";
  const workspaceMenu = window.LABSOFT_workspaceMenu(openWorkspaceText);

  function useSetup(setup, doneText) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      workspaceMenu.showMessage("The Pi is not connected, so the setup was not changed.", { error: true });
      return;
    }
    const undo = { waveType: state.waveType, frequency: state.frequency };
    state.waveType = setup.waveType;
    updateWaveButtons();
    sendCommand({ cmd: "fg.setWaveType", channel: CHANNEL, waveType: setup.waveType });
    freqInput.value = formatFrequency(setup.frequency);
    freqInput.classList.remove("invalid");
    onFrequencyCommit(setup.frequency);
    workspaceMenu.showMessage(`${doneText} The output stays ${state.enabled ? "on" : "off"}.`, {
      undo: () => useSetup(undo, "Previous setup restored.")
    });
  }

  function openWorkspaceText(text, fileName) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (err) {
      // reported below
    }
    if (!data || data.format !== WORKSPACE_FORMAT || data.version !== 1) {
      workspaceMenu.showMessage(`${fileName} is not a function generator workspace file.`, { error: true });
      return;
    }
    if (!waveButtons.some((btn) => btn.dataset.wave === data.waveType) || !isFrequencyInRange(data.frequency)) {
      workspaceMenu.showMessage(`${fileName} was not opened: its signal type or frequency is not valid.`, { error: true });
      return;
    }
    useSetup(data, `Opened ${fileName}.`);
  }

  workspaceMenu.onItem("Workspace_Save", function () {
    const data = { format: WORKSPACE_FORMAT, version: 1, saved: new Date().toISOString(), waveType: state.waveType, frequency: state.frequency };
    const name = window.LABSOFT_saveFile("function_generator", "labworkspace", JSON.stringify(data, null, 2) + "\n", "application/json");
    workspaceMenu.showMessage(`Saved ${name}.`);
  });
  workspaceMenu.onItem("Workspace_Default", function () {
    useSetup(DEFAULT_SETUP, "Default setup restored.");
  });

  updateRunButton();
  updateWaveButtons();
  window.LABSOFT_fgConnect = connectWebSocket;
  if (!window.LABSOFT_DEFER_FG_CONNECT) {
    connectWebSocket();
  }
})();
