// Finds the Raspberry Pi Zero 2W that is running the LABSoft WebServer.
//
// Order: ?pi= in the page URL, then lab2pi4.local (this Zero 2W), then the
// last host that answered, then lab2pi0host.local. The first host whose
// WebSocket opens is kept, and the Home / Oscilloscope / Function Generator
// links are rewritten so they stay on that Pi.
(function () {
  var ZERO2W = "lab2pi4.local";
  var FALLBACK = "lab2pi0host.local";
  var PORT = 8080;
  var STORAGE = "LABSOFT_PI_HOST";
  var PROBE_MS = 1500;

  function savedHost() {
    try {
      return localStorage.getItem(STORAGE) || "";
    } catch (e) {
      return "";
    }
  }

  function hostList() {
    var explicit = new URLSearchParams(window.location.search).get("pi");
    if (explicit) {
      return [explicit];
    }
    var list = [ZERO2W];
    var saved = savedHost();
    if (saved && list.indexOf(saved) < 0) {
      list.push(saved);
    }
    if (list.indexOf(FALLBACK) < 0) {
      list.push(FALLBACK);
    }
    return list;
  }

  function rewriteLinks(host) {
    var anchors = document.querySelectorAll("a[href]");
    for (var i = 0; i < anchors.length; i++) {
      var href = anchors[i].getAttribute("href");
      if (!href || href.charAt(0) === "#" || /^[a-z]+:/i.test(href)) {
        continue;
      }
      if (!/Oscilloscope\.html|Generator\.html|LABSoft\.html/.test(href)) {
        continue;
      }
      var hash = "";
      var hashAt = href.indexOf("#");
      if (hashAt >= 0) {
        hash = href.slice(hashAt);
        href = href.slice(0, hashAt);
      }
      var base = href.split("?")[0];
      anchors[i].setAttribute("href", base + "?pi=" + encodeURIComponent(host) + hash);
    }
  }

  function remember(host) {
    try {
      localStorage.setItem(STORAGE, host);
    } catch (e) { /* private mode */ }
    if (document.body) {
      rewriteLinks(host);
    } else {
      document.addEventListener("DOMContentLoaded", function () {
        rewriteLinks(host);
      });
    }
    return host;
  }

  function probe(host, protocol) {
    return new Promise(function (resolve) {
      var ws;
      var done = false;
      var timer = setTimeout(function () { finish(false); }, PROBE_MS);
      function finish(ok) {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        try {
          if (ws) {
            ws.close();
          }
        } catch (e) { /* already closed */ }
        resolve(ok ? host : "");
      }
      try {
        ws = new WebSocket("ws://" + host + ":" + PORT + "/ws", protocol || "adc-stream");
      } catch (e) {
        finish(false);
        return;
      }
      ws.addEventListener("open", function () { finish(true); });
      ws.addEventListener("error", function () { finish(false); });
    });
  }

  function tryNext(list, index, protocol) {
    if (index >= list.length) {
      return Promise.resolve("");
    }
    return probe(list[index], protocol).then(function (found) {
      return found || tryNext(list, index + 1, protocol);
    });
  }

  // The host that answered, or "" when none did. Links are changed only when a Pi answered.
  window.LABSOFT_findPi = function (protocol) {
    return tryNext(hostList(), 0, protocol).then(function (found) {
      return found ? remember(found) : "";
    });
  };

  // Always gives a host: the first one to try when none answered.
  window.LABSOFT_whenPiReady = function (protocol) {
    return window.LABSOFT_findPi(protocol).then(function (found) {
      return found || remember(hostList()[0]);
    });
  };
})();
