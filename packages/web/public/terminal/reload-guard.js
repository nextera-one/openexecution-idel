// Asking before a reload would lose running work.

import { $ } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { nativeTabState } from "./native-terminal.js";
import { shared } from "./state.js";
import { tabs } from "./tabs.js";

const pageReloadDialog = $("page-reload-dialog");
const pageReloadStay = $("page-reload-stay");
const pageReloadStayX = $("page-reload-stay-x");
const pageReloadConfirm = $("page-reload-confirm");
let pageReloadConfirmed = false;
const PAGE_EXIT_MESSAGE =
  "Refresh or leave IDEL terminal? Current terminal output, running commands, and unsaved editor changes may be lost.";

export function initPageRefreshGuard() {
  pageReloadStay?.addEventListener("click", closePageReloadDialog);
  pageReloadStayX?.addEventListener("click", closePageReloadDialog);
  pageReloadConfirm?.addEventListener("click", confirmPageReload);
  pageReloadDialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closePageReloadDialog();
  });
  pageReloadDialog?.addEventListener("click", (e) => {
    if (e.target === pageReloadDialog) closePageReloadDialog();
  });

  window.addEventListener("beforeunload", (e) => {
    if (pageReloadConfirmed || !shouldConfirmPageExit()) return;
    e.preventDefault();
    e.returnValue = PAGE_EXIT_MESSAGE;
    return PAGE_EXIT_MESSAGE;
  });

  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    const refreshShortcut =
      key === "f5" ||
      ((e.ctrlKey || e.metaKey) && key === "r");
    if (!refreshShortcut || !shouldConfirmPageExit()) return;
    e.preventDefault();
    e.stopPropagation();
    openPageReloadDialog();
  }, { capture: true });
}

function openPageReloadDialog() {
  if (!pageReloadDialog) {
    if (confirm(PAGE_EXIT_MESSAGE)) confirmPageReload();
    return;
  }
  if (pageReloadDialog.open) return;
  if (typeof pageReloadDialog.showModal === "function") pageReloadDialog.showModal();
  else pageReloadDialog.setAttribute("open", "");
  pageReloadConfirm?.focus();
}

function closePageReloadDialog() {
  if (!pageReloadDialog) return;
  if (typeof pageReloadDialog.close === "function" && pageReloadDialog.open) pageReloadDialog.close();
  else pageReloadDialog.removeAttribute("open");
  focusActiveInput();
}

function confirmPageReload() {
  pageReloadConfirmed = true;
  if (pageReloadDialog?.open) {
    if (typeof pageReloadDialog.close === "function") pageReloadDialog.close();
    else pageReloadDialog.removeAttribute("open");
  }
  location.reload();
  window.setTimeout(() => {
    pageReloadConfirmed = false;
  }, 3000);
}

function shouldConfirmPageExit() {
  return shared.commandBusy ||
    shared.aiPromptBusy ||
    shared.pendingCommandApprovalCount > 0 ||
    shared.pendingAgentApprovalCount > 0 ||
    tabs.some((tab) => tab.type === "editor" && tab.dirty) ||
    tabs.some((tab) => tab.type === "native" && nativeTabState(tab) !== "exited");
}
