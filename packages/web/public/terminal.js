// IDEL web terminal — talks to the local `idel serve` HTTP+SSE API. No build
// step, no framework: these files are served verbatim by `idel serve --static`.
//
// Two modes share one input box:
//   IDEL   — type `verb.scope param=value`; POST /api/run/stream (SSE).
//   Ask AI — natural language; POST /api/agent/stream (SSE). Each command the
//            AI proposes is run through the same pipeline server-side.
// Both render into the same scrollback. The runtime, not this page, is the
// enforcement boundary — the UI only displays what the server decided.
//
// This file only starts things. Features live in ./terminal/, one per module.
// They import each other freely, so nothing there may run while loading; put
// start-up work in an init function and call it here.

import { initClaudeSetupDialog } from "./terminal/ai-setup.js";
import { initAuditLog, refreshLogs } from "./terminal/audit-log.js";
import { initConnectDialog } from "./terminal/connect.js";
import { initDictionary } from "./terminal/dictionary.js";
import { $ } from "./terminal/dom.js";
import { refreshServerHealth } from "./terminal/health.js";
import { initInput, initWelcomeActions, setMode, setMultilineBatch } from "./terminal/input.js";
import { initKnowledgeBase } from "./terminal/knowledge.js";
import { initNativeSessionsDialog } from "./terminal/native-sessions.js";
import { line } from "./terminal/output.js";
import { initCommandPalette } from "./terminal/palette.js";
import { setServerPlatform } from "./terminal/platform.js";
import { initPolicyStudio } from "./terminal/policy-studio.js";
import { initPreferences } from "./terminal/preferences.js";
import { initQuestions } from "./terminal/question.js";
import { initPageRefreshGuard } from "./terminal/reload-guard.js";
import { initScreenshotActions } from "./terminal/screenshot.js";
import { initAdvancedSearch } from "./terminal/search.js";
import { SETUP_DISMISSED_KEY, initSetupChecklist, openSetupChecklist } from "./terminal/setup.js";
import { shared } from "./terminal/state.js";
import { storageGet } from "./terminal/storage.js";
import { initSuggestions } from "./terminal/suggestions.js";
import { initWorkspace } from "./terminal/tabs.js";
import { initWorkflowDialog } from "./terminal/workflows.js";

const desktopWorkspace = $("desktop-workspace");

if (desktopWorkspace && typeof window.idelDesktop?.chooseWorkspace === "function") {
  desktopWorkspace.hidden = false;
  desktopWorkspace.addEventListener("click", async () => {
    desktopWorkspace.disabled = true;
    try { await window.idelDesktop.chooseWorkspace(); }
    catch { line("Could not open workspace selection. Restart IDEL and try again.", "err"); }
    finally { desktopWorkspace.disabled = false; }
  });
}

async function boot() {
  await refreshServerHealth().catch(() => undefined);
  setMode(shared.mode, { suppressSetup: true });
  void refreshLogs();
  if (!storageGet(SETUP_DISMISSED_KEY)) {
    window.setTimeout(() => void openSetupChecklist(), 450);
  }
}

initInput();
initSuggestions();
initAuditLog();
initPreferences();
initConnectDialog();
initPolicyStudio();
initClaudeSetupDialog();
initDictionary();
initKnowledgeBase();
initAdvancedSearch();
initCommandPalette();
initWorkflowDialog();
initNativeSessionsDialog();
initSetupChecklist();
initScreenshotActions();
initWorkspace();
initWelcomeActions();
initPageRefreshGuard();
initQuestions();
setServerPlatform("");
setMultilineBatch(false);
void boot();
