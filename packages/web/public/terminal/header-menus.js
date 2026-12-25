// The appearance and actions menus in the header.

import { $ } from "./dom.js";

const appearanceMenuOpen = $("appearance-menu-open");
const appearanceMenuDialog = $("appearance-menu-dialog");
const actionsMenuOpen = $("actions-menu-open");
const actionsMenuDialog = $("actions-menu-dialog");

export function initHeaderMenus() {
  const menus = [
    { trigger: appearanceMenuOpen, dialog: appearanceMenuDialog, closeOnButton: false },
    { trigger: actionsMenuOpen, dialog: actionsMenuDialog, closeOnButton: true },
  ].filter((item) => item.trigger && item.dialog);

  for (const menu of menus) {
    menu.trigger.setAttribute("aria-expanded", "false");
    menu.trigger.addEventListener("click", () => openHeaderMenuDialog(menu, menus));
    menu.dialog.addEventListener("click", (e) => {
      if (e.target === menu.dialog) closeHeaderMenuDialog(menu);
    });
    menu.dialog.addEventListener("close", () => {
      menu.trigger.setAttribute("aria-expanded", "false");
      if (menu.restoreFocus !== false) menu.trigger.focus();
      menu.restoreFocus = true;
    });
    if (menu.closeOnButton) {
      const panel = menu.dialog.querySelector(".header-menu-panel");
      panel?.addEventListener("click", (e) => {
        const target = e.target instanceof Element ? e.target.closest("button") : null;
        if (target && panel.contains(target)) closeHeaderMenuDialog(menu, false);
      }, { capture: true });
    }
  }

  const repositionOpenMenu = () => {
    for (const menu of menus) {
      if (menu.dialog.open) positionHeaderMenuDialog(menu);
    }
  };
  window.addEventListener("resize", repositionOpenMenu);
  window.addEventListener("scroll", repositionOpenMenu, true);
}

function openHeaderMenuDialog(menu, menus) {
  for (const other of menus) {
    if (other !== menu) closeHeaderMenuDialog(other, false);
  }
  if (menu.dialog.open) {
    positionHeaderMenuDialog(menu);
    return;
  }
  menu.restoreFocus = true;
  menu.dialog.style.visibility = "hidden";
  if (typeof menu.dialog.showModal !== "function") {
    menu.dialog.setAttribute("open", "");
  } else {
    try {
      menu.dialog.showModal();
    } catch {
      menu.dialog.style.visibility = "";
      return;
    }
  }
  menu.trigger.setAttribute("aria-expanded", "true");
  positionHeaderMenuDialog(menu);
  menu.dialog.style.visibility = "";
  window.requestAnimationFrame(() => {
    if (menu.dialog.open) positionHeaderMenuDialog(menu);
  });
}

function closeHeaderMenuDialog(menu, restoreFocus = true) {
  if (!menu.dialog.open) return;
  menu.restoreFocus = restoreFocus;
  if (typeof menu.dialog.close === "function") menu.dialog.close();
  else {
    menu.dialog.removeAttribute("open");
    menu.dialog.dispatchEvent(new Event("close"));
  }
}

function positionHeaderMenuDialog(menu) {
  const rect = menu.trigger.getBoundingClientRect();
  const dialog = menu.dialog;
  const margin = 8;
  const panelWidth = dialog.offsetWidth || dialog.querySelector(".header-menu-panel")?.offsetWidth || 240;
  const maxLeft = Math.max(margin, window.innerWidth - panelWidth - margin);
  const left = Math.min(Math.max(margin, rect.right - panelWidth), maxLeft);
  const top = Math.max(margin, rect.bottom + 8);
  const maxHeight = Math.max(160, window.innerHeight - top - margin);
  dialog.style.setProperty("--header-menu-top", `${Math.round(top)}px`);
  dialog.style.setProperty("--header-menu-left", `${Math.round(left)}px`);
  dialog.style.setProperty("--header-menu-max-height", `${Math.round(maxHeight)}px`);
}
