// Ask AI: streaming answers and approving real runs.

import { askClaudeUnavailable, openClaudeSetupDialog, setAgentAvailability } from "./ai-setup.js";
import { postSse } from "./api.js";
import {
  appendAskTurnAnswer,
  appendAskTurnEvent,
  askContextTurnsForRequest,
  beginAskTranscriptTurn,
  buildAskIntentWithContext,
} from "./ask-context.js";
import { refreshLogs } from "./audit-log.js";
import {
  appendAutoApproveRule,
  autoApproveRuleDecision,
  maybeAutoApproveAgentRequest,
  sendAgentApproval,
} from "./auto-approve.js";
import { setAiPromptProgress, updateAiPromptProgress } from "./input.js";
import { renderOutcome } from "./outcome.js";
import { html, line, markdownLine } from "./output.js";
import { shared } from "./state.js";
import { activeOutput } from "./tabs.js";

const AGENT_PROGRESS_STEPS = [
  "Reading request",
  "Preparing context",
  "Checking safe actions",
  "Waiting for response",
];

function startAgentProgress() {
  const output = activeOutput();
  const row = document.createElement("div");
  row.className = "line ai-progress";
  row.setAttribute("role", "status");
  row.setAttribute("aria-live", "polite");

  const head = document.createElement("span");
  head.className = "ai-progress-head";
  head.textContent = "Asking AI";

  const dots = document.createElement("span");
  dots.className = "ai-progress-dots";
  dots.setAttribute("aria-hidden", "true");
  dots.textContent = "...";

  const detail = document.createElement("span");
  detail.className = "ai-progress-detail";
  detail.textContent = AGENT_PROGRESS_STEPS[0];

  const meter = document.createElement("span");
  meter.className = "ai-progress-meter";
  meter.setAttribute("aria-hidden", "true");
  const fill = document.createElement("span");
  meter.appendChild(fill);

  row.append(head, dots, detail, meter);
  output.appendChild(row);
  output.scrollTop = output.scrollHeight;

  let step = 0;
  let customDetail = "";
  const timer = window.setInterval(() => {
    step = (step + 1) % AGENT_PROGRESS_STEPS.length;
    detail.textContent = customDetail || AGENT_PROGRESS_STEPS[step];
    output.scrollTop = output.scrollHeight;
  }, 1400);

  return {
    setDetail(text) {
      customDetail = text || "";
      detail.textContent = customDetail || AGENT_PROGRESS_STEPS[step];
      output.scrollTop = output.scrollHeight;
    },
    stop() {
      window.clearInterval(timer);
      row.remove();
    },
  };
}

export async function runAsk(intent, displayLine) {
  const userIntent = String(intent ?? "").trim();
  if (askClaudeUnavailable()) {
    line(displayLine ?? "? " + userIntent, displayLine ? "cmd" : "ask");
    line("Ask AI is not set up. Opened setup guide.", "err");
    openClaudeSetupDialog({ switchToAsk: true });
    return;
  }
  setAiPromptProgress(true, "Asking AI");
  const contextTurns = askContextTurnsForRequest(userIntent);
  const requestIntent = buildAskIntentWithContext(userIntent, contextTurns);
  const askTurn = beginAskTranscriptTurn(userIntent);
  line(displayLine ?? "? " + userIntent, displayLine ? "cmd" : "ask");
  if (contextTurns.length) {
    appendAskTurnEvent(askTurn, `Context sent: ${contextTurns.length} prior turn(s).`);
    line(`↳ context: ${contextTurns.length} prior turn(s) sent`, "muted");
  }
  let sawAgent = false;
  const progress = startAgentProgress();
  let progressVisible = true;
  const finishProgress = () => {
    if (!progressVisible) return;
    progressVisible = false;
    progress.stop();
  };
  // allowReal:true lets the agent request a REAL run. Each request still parks
  // server-side until this client posts either a manual or user-configured
  // automatic approval decision.
  try {
    await postSse("/api/agent/stream", {
      intent: requestIntent,
      allowReal: true,
      ...(shared.activeAiProvider ? { provider: shared.activeAiProvider } : {}),
    }, (event, data) => {
      sawAgent = true;
      switch (event) {
        case "text":
          if (data.text?.trim()) {
            updateAiPromptProgress("Receiving answer");
            finishProgress();
            const text = data.text.replace(/\n+$/, "");
            markdownLine(text, "text");
            appendAskTurnAnswer(askTurn, text);
          }
          break;
        case "proposed":
          updateAiPromptProgress(data.dryRun ? "Reviewing proposal" : "Running command");
          finishProgress();
          line(data.dryRun ? "↳ proposed (dry-run): " + data.command : "↳ ran: " + data.command, "muted");
          appendAskTurnEvent(askTurn, (data.dryRun ? "Proposed dry-run: " : "Ran: ") + data.command);
          renderOutcome(data.outcome);
          break;
        case "blocked":
          updateAiPromptProgress("Blocked by policy");
          finishProgress();
          line("↳ BLOCKED: " + data.command, "err");
          appendAskTurnEvent(askTurn, "Blocked: " + data.command);
          renderOutcome(data.outcome);
          break;
        case "approval_request":
          // The agent is parked server-side awaiting our decision. Auto-approval
          // can resolve the parked request only after the dry-run matches the
          // user's local rules; otherwise the manual buttons remain the gate.
          if (maybeAutoApproveAgentRequest(data, askTurn, {
            onFailure: () => {
              updateAiPromptProgress("Waiting for approval");
              finishProgress();
            },
          })) {
            updateAiPromptProgress("Auto approved; waiting for result");
            progress.setDetail("Auto-approved; waiting for result");
            break;
          }
          updateAiPromptProgress("Waiting for approval");
          finishProgress();
          renderApprovalPrompt(data, askTurn);
          appendAskTurnEvent(askTurn, "Approval requested: " + data.command);
          break;
        case "needs_approval":
          updateAiPromptProgress("Approval declined");
          finishProgress();
          line("↳ declined: " + data.command + " (dry-run result stands)", "muted");
          appendAskTurnEvent(askTurn, "Approval declined: " + data.command);
          break;
        case "tool_error":
          updateAiPromptProgress("Tool error");
          finishProgress();
          line(`↳ tool error (${data.tool}): ${data.message}`, "err");
          appendAskTurnEvent(askTurn, `Tool error (${data.tool}): ${data.message}`);
          break;
        case "error":
          updateAiPromptProgress("Agent error");
          finishProgress();
          if (String(data.error ?? "").includes("agent not configured")) {
            setAgentAvailability(false);
            openClaudeSetupDialog({ switchToAsk: true, message: data.error });
          }
          line("Agent error: " + (data.error ?? "unknown"), "err");
          appendAskTurnEvent(askTurn, "Agent error: " + (data.error ?? "unknown"));
          break;
        case "done":
          finishProgress();
          break;
      }
    });
  } catch (err) {
    finishProgress();
    sawAgent = true;
    line("Agent error: " + (err instanceof Error ? err.message : "request failed"), "err");
    appendAskTurnEvent(askTurn, "Agent error: " + (err instanceof Error ? err.message : "request failed"));
  } finally {
    finishProgress();
    setAiPromptProgress(false);
  }
  if (!sawAgent) {
    line(
      "(no response — configure an Ask AI provider on the server)",
      "muted",
    );
    appendAskTurnEvent(askTurn, "No response from agent.");
  }
  void refreshLogs();
}

/** Render a real-run approval card with Approve / Auto approve / Decline buttons. */
export function renderApprovalPrompt(data, askTurn = null) {
  line("↳ wants to run for REAL: " + data.command, "ask");
  if (data.outcome) renderOutcome(data.outcome);

  const card = document.createElement("div");
  shared.pendingAgentApprovalCount += 1;
  card.className = "line approval";
  const q = document.createElement("span");
  q.textContent = "Run this for real? ";
  const yes = document.createElement("button");
  yes.className = "appr-btn yes";
  yes.textContent = "Approve";
  const auto = document.createElement("button");
  const autoRule = autoApproveRuleDecision(data);
  auto.className = "appr-btn auto";
  auto.textContent = "Auto approve";
  auto.title = autoRule.allowed
    ? "Approve this run and add this exact command to auto approve rules"
    : `Auto approve unavailable: ${autoRule.reason}`;
  auto.disabled = !autoRule.allowed;
  const no = document.createElement("button");
  no.className = "appr-btn no";
  no.textContent = "Decline";

  let settled = false;
  const decide = async (approve, options = {}) => {
    if (settled) return;
    settled = true;
    shared.pendingAgentApprovalCount = Math.max(0, shared.pendingAgentApprovalCount - 1);
    yes.disabled = auto.disabled = no.disabled = true;
    card.classList.add("decided");
    if (options.autoApproveRule && autoRule.allowed) {
      const saved = appendAutoApproveRule(autoRule.pattern);
      const verb = saved.added ? "saved" : "already saved";
      q.textContent = `Auto-approved — ${verb}; running… `;
      line(`↳ auto-approve rule ${verb}: ${saved.pattern}`, "ok");
      appendAskTurnEvent(askTurn, `Auto-approve rule ${verb}: ${saved.pattern}`);
      updateAiPromptProgress("Auto approved; waiting for result");
    } else {
      q.textContent = approve ? "Approved — running… " : "Declined. ";
      updateAiPromptProgress(approve ? "Approved; waiting for result" : "Approval declined");
    }
    try {
      await sendAgentApproval(data, approve);
    } catch {
      line("(failed to send approval — the agent may have timed out)", "err");
    }
  };
  yes.addEventListener("click", () => decide(true));
  auto.addEventListener("click", () => decide(true, { autoApproveRule: true }));
  no.addEventListener("click", () => decide(false));
  card.append(q, yes, auto, no);
  html(card);
}
