// Which AI commands may run without asking. Nothing here touches the page.

const RISKS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

export const defaultApprovalPatterns = "list.*\nshow.*\nexplain.*\ncheck.*";

/**
 * Whether the user's rules { enabled, patterns, maxRisk } allow a waiting
 * request. The empty text means that a person has to decide; otherwise the
 * answer says why it is allowed.
 */
export function autoApproval(request, rules) {
  if (!rules.enabled || notApprovable(request)) return "";
  const risk = riskOf(request);
  const maxRisk = rules.maxRisk === "MEDIUM" ? "MEDIUM" : "LOW";
  if (RISKS.indexOf(risk) > RISKS.indexOf(maxRisk)) return "";
  const command = request.command.trim();
  const id = command.replace(/^idel>\s*/i, "").split(/\s+/, 1)[0];
  const pattern = patternList(rules.patterns).find((glob) => globRegex(glob).test(id) || globRegex(glob).test(command));
  return pattern ? `${pattern}, ${risk}` : "";
}

/** Why this exact command cannot become a rule, or the empty text if it can. */
export function ruleProblem(request) {
  const problem = notApprovable(request);
  if (problem) return problem;
  const risk = riskOf(request);
  return risk === "LOW" ? "" : `only LOW risk commands can be added here; this is ${risk}`;
}

/** The rule that allows one exact command. */
export function ruleFor(command) {
  return command.replace(/\s+/g, " ").trim();
}

/** The pattern text with one more rule, or the same text if it has that rule. */
export function addRule(patterns, rule) {
  const known = patternList(patterns).some((item) => item.toLowerCase() === rule.toLowerCase());
  return known ? patterns : `${patterns.trimEnd()}\n${rule}`.trimStart();
}

function notApprovable(request) {
  if (!request?.approvalId || !String(request.command ?? "").trim()) return "missing approval request";
  const result = String(request.outcome?.record?.result ?? "").toLowerCase();
  const action = String(request.outcome?.decision?.action ?? "").toLowerCase();
  if (action === "block" || result === "blocked_before_execution") return "blocked by policy";
  if (result !== "dry_run") return "needs a clean dry-run first";
  return RISKS.includes(riskOf(request)) ? "" : "unknown risk";
}

function riskOf(request) {
  return String(request.outcome?.risk?.level ?? "").toUpperCase();
}

function patternList(patterns) {
  return String(patterns ?? "").split(/[\n,]+/).map((item) => item.trim()).filter((item) => item && !item.startsWith("#"));
}

function globRegex(glob) {
  const body = glob.replace(/[\\^$+.()|{}[\]]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".");
  return new RegExp(`^${body}$`, "i");
}
