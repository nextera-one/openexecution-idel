// The knowledge base dialog.

import { $ } from "./dom.js";
import { focusActiveInput } from "./input.js";
import { serverPlatformKind } from "./platform.js";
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
  const kind = serverPlatformKind();
  const data =
    kind === "windows"
      ? {
          native: "! winget install --id Git.Git -e",
          nativeShell: "winget install --id Git.Git -e",
          packages: "search.winget.package query=Git\nshow.winget.package id=Git.Git\ninstall.winget.package id=Git.Git",
          packageTitle: "Elevation And Windows Packages",
          packageNote:
            "Some installers open UAC or interactive prompts. Use curated IDEL package commands when possible; use a sh tab when an installer needs native interaction.",
          wait:
            "run.script path=./scripts/start.ps1 shell=powershell && wait.time seconds=2 && tail.file file=app.log lines=40",
        }
      : kind === "macos"
        ? {
            native: "! brew install git",
            nativeShell: "brew install git",
            packages: "search.brew.package query=git\nshow.brew.package name=git\ninstall.brew.package name=git",
            packageTitle: "Elevation And macOS Packages",
            packageNote:
              "Homebrew usually does not need sudo. If a command asks for elevation or opens an interactive prompt, run it from a sh tab.",
            wait:
              "run.script path=./scripts/start.sh shell=bash && wait.time seconds=2 && tail.file file=app.log lines=40",
          }
        : {
            native: "! sudo apt install git",
            nativeShell: "sudo apt install git",
            packages: "search.apt.package query=git\nshow.apt.package name=git\ninstall.apt.package name=git",
            packageTitle: "Sudo And Apt",
            packageNote:
              "Use curated IDEL apt commands for structured installs and audit decisions. Use a sh tab for interactive sudo password prompts or package prompts.",
            wait:
              "run.script path=./scripts/start.sh shell=bash && wait.time seconds=2 && tail.file file=app.log lines=40",
          };

  setElementText("knowledge-batch-example", shared.multilineBatch
    ? "create.folder name=demo\ncreate.file name=demo/readme.md\nread.file name=demo/readme.md"
    : "create.folder name=demo && create.file name=demo/readme.md && read.file name=demo/readme.md");
  setElementText("knowledge-wait-example", data.wait);
  setElementText("knowledge-wait-short-example", "create.file name=ready.txt && wait.time ms=500 && read.file name=ready.txt");
  setElementText("knowledge-native-example", data.native);
  setElementText("knowledge-native-quoted-example", `! "${data.nativeShell}"`);
  setElementText("knowledge-native-shell-example", data.nativeShell);
  setElementText("knowledge-native-tab-example", data.nativeShell);
  setElementText("knowledge-package-title", data.packageTitle);
  setElementText("knowledge-package-examples", data.packages);
  setElementText("knowledge-package-note", data.packageNote);
}

function setElementText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}
