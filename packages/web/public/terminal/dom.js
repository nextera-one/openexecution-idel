// Page elements that more than one module uses.

export const $ = (id) => document.getElementById(id);
export const input = $("input");
export const form = $("form");
export const completionsEl = $("completions");
export const modeAskBtn = $("mode-ask");
export const newNativeTerminalBtn = $("new-native-terminal");
export const workflowName = $("workflow-name");
export const workflowCommand = $("workflow-command");
export const nativeSessionsOpen = $("native-sessions-open");
export const dictionaryDialog = $("dictionary-dialog");
export const askContextModeButtons = Array.from(document.querySelectorAll("[data-ask-context-mode]"));
export const askContextPick = $("ask-context-pick");
export const autoApproveInput = $("pref-auto-approve");
export const autoApprovePatternInput = $("pref-auto-approve-patterns");
export const autoApproveRiskButtons = Array.from(document.querySelectorAll("[data-auto-approve-risk]"));
export const askContextDialog = $("ask-context-dialog");
export const pasteConfirmDialog = $("paste-confirm-dialog");
export const pasteConfirmRun = $("paste-confirm-run");
