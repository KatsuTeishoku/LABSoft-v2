// Shared Light / Dark Mode toggle for LABSoft UI pages.
(function () {
  const THEME_KEY = "LABSOFT_UI_THEME";

  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function applyTheme(theme) {
    if (theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    const toggle = document.getElementById("Theme_Toggle");
    if (toggle) {
      const next = theme === "dark" ? "light" : "dark";
      toggle.setAttribute("aria-label", "Switch to " + next + " mode");
      toggle.title = "Switch to " + next + " mode";
    }
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch (e) {
      // Ignore storage failures in private browsing.
    }
  }

  function initThemeToggle() {
    let saved = null;
    try {
      saved = window.localStorage.getItem(THEME_KEY);
    } catch (e) {
      saved = null;
    }
    if (saved === "light") {
      applyTheme("light");
    } else {
      applyTheme("dark");
    }

    const toggle = document.getElementById("Theme_Toggle");
    if (toggle && !toggle.dataset.themeBound) {
      toggle.dataset.themeBound = "1";
      toggle.addEventListener("click", function () {
        applyTheme(currentTheme() === "dark" ? "light" : "dark");
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initThemeToggle);
  } else {
    initThemeToggle();
  }
})();
