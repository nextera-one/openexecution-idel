// Writing lines into the scrollback.

import { askClaudeUnavailable, openClaudeSetupDialog } from "./ai-setup.js";
import { runAsk } from "./ask.js";
import { copyLineText } from "./clipboard.js";
import { quoteDictionaryValue } from "../text/command-line.js";
import { $, input, workflowCommand, workflowName } from "./dom.js";
import { resizeCommandInput, submitCommandInput } from "./input.js";
import { renderMarkdown } from "./markdown.js";
import { openScreenshotDialog } from "./screenshot.js";
import { activeOutput } from "./tabs.js";
import { openWorkflowDialog } from "./workflows.js";

const terminalAnnouncer = $("terminal-announcer");

export function lineNode(text, cls = "") {
  const div = document.createElement("div");
  div.className = "line " + cls;
  const body = document.createElement("span");
  body.className = "line-body";
  body.textContent = text;
  div.appendChild(body);
  attachLineActions(div, body.textContent, cls);
  return div;
}

export function paneLine(tab, text, cls = "") {
  const div = lineNode(text, cls);
  tab.pane.appendChild(div);
  tab.pane.scrollTop = tab.pane.scrollHeight;
  return div;
}

function attachLineActions(lineEl, text, cls = "") {
  if (!shouldAddLineActions(cls, text)) return;
  lineEl.classList.add("has-actions");
  const actions = document.createElement("span");
  actions.className = "line-actions";
  actions.setAttribute("aria-label", "Line actions");
  const classes = new Set(String(cls).split(/\s+/).filter(Boolean));

  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "line-action";
  copy.textContent = "Copy";
  copy.title = cls.includes("cmd") || cls.includes("ask") ? "Copy command" : "Copy output";
  copy.addEventListener("click", () => void copyLineText(text, copy));

  const shot = document.createElement("button");
  shot.type = "button";
  shot.className = "line-action";
  shot.textContent = "Shot";
  shot.title = "Screenshot terminal";
  shot.addEventListener("click", () => openScreenshotDialog(lineEl.closest(".term-output")));

  actions.append(copy);
  if (classes.has("cmd")) {
    const command = commandFromLineText(text);
    if (command) {
      const rerun = document.createElement("button");
      rerun.type = "button";
      rerun.className = "line-action";
      rerun.textContent = "Run";
      rerun.title = "Run this command again";
      rerun.addEventListener("click", () => {
        input.value = command;
        resizeCommandInput();
        submitCommandInput();
      });
      const save = document.createElement("button");
      save.type = "button";
      save.className = "line-action";
      save.textContent = "Save";
      save.title = "Save as workflow";
      save.addEventListener("click", () => {
        workflowCommand.value = command;
        openWorkflowDialog();
        workflowName?.focus();
      });
      actions.append(rerun, save);
    }
  }
  if (classes.has("err")) {
    const explain = document.createElement("button");
    explain.type = "button";
    explain.className = "line-action";
    explain.textContent = "Explain";
    explain.title = "Ask AI to explain this error";
    explain.addEventListener("click", () => explainErrorText(text));
    actions.append(explain);
  }
  actions.append(shot);
  lineEl.appendChild(actions);
}

function shouldAddLineActions(cls, text) {
  if (!String(text ?? "").trim()) return false;
  const classes = new Set(String(cls).split(/\s+/).filter(Boolean));
  return ["cmd", "ask", "text", "err", "ok"].some((name) => classes.has(name));
}

export function commandFromLineText(text) {
  const value = String(text ?? "").trim();
  if (value.startsWith("idel> ")) return value.slice("idel> ".length).trim();
  if (value.startsWith("batch ") && value.includes("> ")) return value.slice(value.indexOf("> ") + 2).trim();
  return "";
}

function explainErrorText(text) {
  const prompt = `Explain this IDEL terminal error and suggest the safest fix:\n${String(text ?? "").trim()}`;
  if (askClaudeUnavailable()) {
    input.value = `ask.ai prompt=${quoteDictionaryValue(prompt)}`;
    resizeCommandInput();
    openClaudeSetupDialog({ switchToAsk: false });
    line("Ask AI is not set up. Opened setup guide.", "err");
    return;
  }
  void runAsk(prompt, "? explain error");
}

export function line(text, cls = "") {
  const output = activeOutput();
  const div = lineNode(text, cls);
  output.appendChild(div);
  output.scrollTop = output.scrollHeight;
  announceTerminal(text);
  return div;
}

export function markdownLine(markdown, cls = "text") {
  const output = activeOutput();
  const raw = String(markdown ?? "");
  const div = document.createElement("div");
  div.className = `line ${cls} markdown-line`;
  const body = document.createElement("div");
  body.className = "line-body markdown-body";
  renderMarkdown(body, raw);
  div.appendChild(body);
  attachLineActions(div, raw, cls);
  output.appendChild(div);
  output.scrollTop = output.scrollHeight;
  announceTerminal(raw);
  return div;
}

export function announceTerminal(value) {
  if (!terminalAnnouncer) return;
  terminalAnnouncer.textContent = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
}

export function html(node) {
  const output = activeOutput();
  output.appendChild(node);
  output.scrollTop = output.scrollHeight;
}

export function terminalLines(output = activeOutput()) {
  return Array.from(output?.children ?? []).filter((node) => node.classList?.contains("line"));
}
