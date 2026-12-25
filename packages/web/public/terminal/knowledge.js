// The knowledge base dialog.

import { platformExamples } from "../text/platform.js";
import { $ } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { shared } from "./state.js";

const knowledgeDialog = $("knowledge-dialog");
const knowledgeOpen = $("knowledge-open");
const knowledgeClose = $("knowledge-close");

export function initKnowledgeBase() {
  renderKnowledgeBase();
  knowledgeOpen?.addEventListener("click", openKnowledgeBase);
  knowledgeClose?.addEventListener("click", closeKnowledgeBase);
  knowledgeDialog?.addEventListener("click", (e) => {
    if (e.target === knowledgeDialog) closeKnowledgeBase();
  });
}

export function openKnowledgeBase() {
  if (!knowledgeDialog) return;
  renderKnowledgeBase();
  if (typeof knowledgeDialog.showModal === "function") knowledgeDialog.showModal();
  else knowledgeDialog.setAttribute("open", "");
}

function closeKnowledgeBase() {
  if (!knowledgeDialog) return;
  if (typeof knowledgeDialog.close === "function" && knowledgeDialog.open) knowledgeDialog.close();
  else knowledgeDialog.removeAttribute("open");
  focusActiveInput();
}

export function renderKnowledgeBase() {
  const examples = platformExamples(shared.serverPlatform);
  setElementText("knowledge-batch-example", shared.multilineBatch
    ? "create.folder name=demo\ncreate.file name=demo/readme.md\nread.file name=demo/readme.md"
    : "create.folder name=demo && create.file name=demo/readme.md && read.file name=demo/readme.md");
  setElementText("knowledge-wait-example", examples.wait);
  setElementText("knowledge-wait-short-example", "create.file name=ready.txt && wait.time ms=500 && read.file name=ready.txt");
  setElementText("knowledge-native-example", `! ${examples.shell}`);
  setElementText("knowledge-native-quoted-example", `! "${examples.shell}"`);
  setElementText("knowledge-native-shell-example", examples.shell);
  setElementText("knowledge-native-tab-example", examples.shell);
  setElementText("knowledge-package-title", examples.packageTitle);
  setElementText("knowledge-package-examples", examples.packages);
  setElementText("knowledge-package-note", examples.packageNote);
}

function setElementText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}
