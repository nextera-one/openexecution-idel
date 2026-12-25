// Saved workflows.

import { clearTerminalLines } from "./clear.js";
import { isSingleLocalClearCommand, multilineCommands, parseIdelLine } from "../text/command-line.js";
import { $, input, workflowCommand, workflowName } from "./dom.js";
import { focusActiveInput, resizeCommandInput } from "./input.js";
import { line } from "./output.js";
import { closeCommandPalette, renderCommandPalette } from "./palette.js";
import { runIdel, runMultilineBatch } from "./run.js";
import { activeTerminalTab, switchTab } from "./tabs.js";

const workflowDialog = $("workflow-dialog");
const workflowOpen = $("workflow-open");
const workflowClose = $("workflow-close");
const workflowSave = $("workflow-save");
const workflowFillCurrent = $("workflow-fill-current");
const workflowList = $("workflow-list");
const workflowEmpty = $("workflow-empty");
const WORKFLOW_KEY = "idel.workflows";

export function initWorkflowDialog() {
  workflowOpen?.addEventListener("click", openWorkflowDialog);
  workflowClose?.addEventListener("click", closeWorkflowDialog);
  workflowDialog?.addEventListener("click", (e) => {
    if (e.target === workflowDialog) closeWorkflowDialog();
  });
  workflowFillCurrent?.addEventListener("click", () => {
    workflowCommand.value = input.value.trim();
    workflowCommand.focus();
  });
  workflowSave?.addEventListener("click", () => {
    const name = workflowName.value.trim();
    const command = workflowCommand.value.trim();
    if (!name || !command) {
      line("Workflow save requires name and commands.", "err");
      return;
    }
    saveWorkflow({ name, command });
    workflowName.value = "";
    workflowCommand.value = "";
    renderWorkflowList();
    renderCommandPalette();
    line(`saved workflow: ${name}`, "ok");
  });
}

export function openWorkflowDialog() {
  if (!workflowDialog) return;
  renderWorkflowList();
  if (typeof workflowDialog.showModal === "function") workflowDialog.showModal();
  else workflowDialog.setAttribute("open", "");
}

function closeWorkflowDialog() {
  if (!workflowDialog) return;
  if (typeof workflowDialog.close === "function" && workflowDialog.open) workflowDialog.close();
  else workflowDialog.removeAttribute("open");
  focusActiveInput();
}

export function readWorkflows() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WORKFLOW_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.name === "string" && typeof item.command === "string")
      .map((item) => ({
        name: item.name,
        command: item.command,
        createdAt: item.createdAt || new Date().toISOString(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function writeWorkflows(workflows) {
  try {
    localStorage.setItem(WORKFLOW_KEY, JSON.stringify(workflows, null, 2));
  } catch {
    line("Could not persist workflows in local storage.", "err");
  }
}

function saveWorkflow(workflow) {
  const workflows = readWorkflows().filter((item) => item.name !== workflow.name);
  workflows.push({ ...workflow, createdAt: new Date().toISOString() });
  writeWorkflows(workflows);
}

function deleteWorkflow(name) {
  writeWorkflows(readWorkflows().filter((workflow) => workflow.name !== name));
  renderWorkflowList();
  renderCommandPalette();
}

function renderWorkflowList() {
  if (!workflowList || !workflowEmpty) return;
  const workflows = readWorkflows();
  workflowList.innerHTML = "";
  for (const workflow of workflows) {
    const item = document.createElement("article");
    item.className = "workflow-item";
    const title = document.createElement("div");
    title.className = "workflow-title";
    const name = document.createElement("span");
    name.textContent = workflow.name;
    const created = document.createElement("span");
    created.className = "palette-kind";
    created.textContent = "saved";
    title.append(name, created);
    const command = document.createElement("div");
    command.className = "workflow-command";
    command.textContent = workflow.command;
    const actions = document.createElement("div");
    actions.className = "workflow-actions";
    const run = workflowButton("Run", () => void runSavedWorkflow(workflow));
    const insert = workflowButton("Insert", () => {
      switchTab(activeTerminalTab().id);
      input.value = workflow.command;
      resizeCommandInput();
      closeWorkflowDialog();
      input.focus();
    });
    const remove = workflowButton("Delete", () => deleteWorkflow(workflow.name));
    actions.append(run, insert, remove);
    item.append(title, command, actions);
    workflowList.appendChild(item);
  }
  workflowEmpty.hidden = workflows.length > 0;
}

export function workflowButton(label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "editor-btn";
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function workflowByName(name) {
  return readWorkflows().find((workflow) => workflow.name === name);
}

export function isWorkflowCommand(command) {
  return new Set(["save.workflow", "list.workflows", "run.workflow", "remove.workflow", "open.workflows"]).has(parseIdelLine(command).command);
}

export async function handleWorkflowCommand(command) {
  const parsed = parseIdelLine(command);
  switch (parsed.command) {
    case "open.workflows":
      line("idel> " + command, "cmd");
      openWorkflowDialog();
      return true;
    case "list.workflows": {
      line("idel> " + command, "cmd");
      const workflows = readWorkflows();
      line(workflows.length ? workflows.map((workflow) => `${workflow.name}: ${workflow.command}`).join("\n") : "(no workflows)", "text");
      return true;
    }
    case "save.workflow": {
      line("idel> " + command, "cmd");
      const name = String(parsed.params.name ?? parsed.params.title ?? "").trim();
      const body = String(parsed.params.command ?? parsed.params.steps ?? parsed.args.join(" ")).trim();
      if (!name || !body) {
        line('Usage: save.workflow name=<name> command="<cmd.one && cmd.two>"', "err");
        return false;
      }
      saveWorkflow({ name, command: body });
      line(`saved workflow: ${name}`, "ok");
      return true;
    }
    case "run.workflow": {
      line("idel> " + command, "cmd");
      const name = String(parsed.params.name ?? parsed.args[0] ?? "").trim();
      const workflow = workflowByName(name);
      if (!workflow) {
        line(`No workflow named ${name || "(missing)"}.`, "err");
        return false;
      }
      return await runSavedWorkflow(workflow, { echo: false });
    }
    case "remove.workflow": {
      line("idel> " + command, "cmd");
      const name = String(parsed.params.name ?? parsed.args[0] ?? "").trim();
      if (!name || !workflowByName(name)) {
        line(`No workflow named ${name || "(missing)"}.`, "err");
        return false;
      }
      deleteWorkflow(name);
      line(`removed workflow: ${name}`, "ok");
      return true;
    }
    default:
      return false;
  }
}

export async function runSavedWorkflow(workflow, options = {}) {
  closeWorkflowDialog();
  closeCommandPalette();
  if (options.echo !== false) line(`workflow> ${workflow.name}`, "cmd");
  const command = workflow.command.trim();
  if (!command) return false;
  if (multilineCommands(command).length > 1) {
    await runMultilineBatch(command);
    return true;
  }
  if (isSingleLocalClearCommand(command)) return clearTerminalLines(command);
  if (isWorkflowCommand(command)) return await handleWorkflowCommand(command);
  await runIdel(command);
  return true;
}
