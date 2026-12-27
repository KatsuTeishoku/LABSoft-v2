// Opens and closes the Help window. Its text is in each page (Help_Window).
(function () {
  "use strict";

  const help = document.getElementById("Help_Window");

  document.getElementById("Help_Open").addEventListener("click", () => help.showModal());   // Esc closes it
  document.getElementById("Help_Close").addEventListener("click", () => help.close());
  help.addEventListener("click", (event) => {
    if (event.target === help) {   // the dimmed page around the window
      help.close();
    }
  });
})();
