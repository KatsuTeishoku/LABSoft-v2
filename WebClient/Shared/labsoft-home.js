// Home page: shows whether the Raspberry Pi answers (labsoft-pi.js finds it).
//
// Each check opens the Pi's WebSocket and closes it at once. Home does not stay connected, because
// the Pi would then stream the oscilloscope data to it. It checks when the page opens, when the tab
// is shown again and on the button; while no Pi answers it also tries again by itself.
(function () {
  "use strict";

  const RETRY_MS = 5000;
  const box = document.getElementById("Pi_Status");
  const text = document.getElementById("Pi_Status_Text");
  let checking = false;
  let retryTimer = null;

  function show(state, message) {
    box.dataset.state = state;
    if (text.textContent !== message) {
      text.textContent = message;   // only when it changed, so a screen reader does not repeat it
    }
  }

  // showProgress: false keeps the last result on the page during a check nobody asked for.
  function check(showProgress) {
    if (showProgress) {
      show("checking", "Looking for the Pi…");
    }
    if (checking) {
      return;
    }
    checking = true;
    clearTimeout(retryTimer);
    window.LABSOFT_findPi("adc-stream").then((host) => {
      checking = false;
      if (host) {
        const time = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
        show("found", `Pi found: ${host} (checked ${time})`);
      } else {
        show("missing", "Pi not found. Check that it is on and on the same network.");
        retryTimer = setTimeout(retry, RETRY_MS);
      }
    });
  }

  function retry() {
    if (document.visibilityState === "visible") {
      check(false);
    }
  }

  document.getElementById("Pi_Status_Button").addEventListener("click", () => check(true));
  document.addEventListener("visibilitychange", retry);
  window.addEventListener("online", retry);
  check(true);
})();
