// The Workspace menu and its messages, shared by the Oscilloscope and Function Generator pages.
// Each page has the elements (ids Workspace_...) and adds its own items.

// Downloads a file named <instrument>_<date>_<time>.<extension> and returns the name.
function LABSOFT_saveFile(instrument, extension, content, type) {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const time = `${now.getHours() % 12 || 12}-${two(now.getMinutes())}-${two(now.getSeconds())}${now.getHours() < 12 ? "AM" : "PM"}`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  link.download = `${instrument}_${day}_${time}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  return link.download;
}

// openFileText(text, fileName) is called with the file chosen in "Open workspace". Returns
// { onItem(id, action), showMessage(text, { error: true, undo: function }) }.
function LABSOFT_workspaceMenu(openFileText) {
  "use strict";

  const MESSAGE_MS = 12000;
  const byId = (id) => document.getElementById(id);
  const openButton = byId("Workspace_Open");
  const menu = byId("Workspace_Menu");
  const items = Array.from(menu.querySelectorAll("button"));
  const fileInput = byId("Workspace_File");
  const messageBox = byId("Workspace_Message");
  const undoButton = byId("Workspace_Undo");
  let messageTimer = null;
  let undoAction = null;

  function showMessage(text, options = {}) {
    clearTimeout(messageTimer);
    byId("Workspace_Message_Text").textContent = text;
    messageBox.classList.toggle("workspace_error", !!options.error);
    undoAction = options.undo || null;
    undoButton.hidden = !undoAction;
    messageBox.hidden = false;
    messageTimer = setTimeout(hideMessage, MESSAGE_MS);
  }

  function hideMessage() {
    clearTimeout(messageTimer);
    messageBox.hidden = true;
  }

  function openMenu() {
    menu.hidden = false;
    openButton.setAttribute("aria-expanded", "true");
    items[0].focus();
  }

  function closeMenu(focusButton) {
    menu.hidden = true;
    openButton.setAttribute("aria-expanded", "false");
    if (focusButton) {
      openButton.focus();
    }
  }

  function onItem(id, action) {
    byId(id).addEventListener("click", () => {
      closeMenu(true);
      action();
    });
  }

  openButton.addEventListener("click", () => (menu.hidden ? openMenu() : closeMenu(true)));
  openButton.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openMenu();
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

  onItem("Workspace_Load", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileInput.value = "";   // so the same file can be opened again
    if (file) {
      file.text().then(
        (text) => openFileText(text, file.name),
        () => showMessage(`${file.name} could not be read.`, { error: true })
      );
    }
  });
  undoButton.addEventListener("click", () => {
    if (undoAction) {
      undoAction();
    }
  });
  byId("Workspace_Message_Close").addEventListener("click", hideMessage);

  return { onItem, showMessage };
}
