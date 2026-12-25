// Earlier questions and answers that go along with a new one. Nothing here touches the page.
//
// A turn is { id, createdAt, question, answer, events }.

const TURNS = 20;
const AUTO_TURNS = 8;
const FOLLOW_UP_TURNS = 4;
const CONTEXT_LENGTH = 24000;
const ANSWER_LENGTH = 5000;
const QUESTION_LENGTH = 1600;
const EVENT_LENGTH = 900;
const EVENTS = 10;
const WEEK = 7 * 24 * 36e5;
const COMMON_WORDS = new Set(
  ("about after again also and answer because before continue could from have into last make more need please prev " +
    "previous question that the then there this use what when with would write you").split(" "),
);

export function newTurn(question) {
  const now = Date.now();
  const id = `ask-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return { id, createdAt: now, question: clip(question, QUESTION_LENGTH), answer: "", events: [] };
}

export function withAnswer(turn, text) {
  return { ...turn, answer: clip([turn.answer, text.trim()].filter(Boolean).join("\n\n"), ANSWER_LENGTH) };
}

export function withEvent(turn, text) {
  return { ...turn, events: [...turn.events, clip(text, EVENT_LENGTH)].slice(-EVENTS) };
}

/** The turns in saved JSON text, without anything unusable. */
export function readTurns(json) {
  let saved = [];
  try {
    saved = JSON.parse(json || "[]");
  } catch {
    /* nothing usable was saved */
  }
  return keepTurns(Array.isArray(saved) ? saved : []);
}

/** The ids in saved JSON text that belong to one of the turns. */
export function readPicks(json, turns) {
  let saved = [];
  try {
    saved = JSON.parse(json || "[]");
  } catch {
    /* nothing usable was saved */
  }
  return turns.map(({ id }) => id).filter((id) => Array.isArray(saved) && saved.includes(id));
}

export function keepTurns(turns) {
  return turns
    .filter((turn) => turn && turn.id && String(turn.question ?? "").trim())
    .map((turn) => ({
      id: String(turn.id),
      createdAt: Number(turn.createdAt) || Date.now(),
      question: clip(turn.question, QUESTION_LENGTH),
      answer: clip(turn.answer, ANSWER_LENGTH),
      events: (Array.isArray(turn.events) ? turn.events : []).map((text) => clip(text, EVENT_LENGTH)).filter(Boolean).slice(-EVENTS),
    }))
    .slice(-TURNS);
}

/** The turns to send with a request. The mode is none, auto, all or selected. */
export function turnsToSend(turns, mode, selectedIds, request) {
  const recent = turns.slice(-TURNS);
  if (mode === "all") return recent;
  if (mode === "selected") return recent.filter((turn) => selectedIds.includes(turn.id));
  return mode === "auto" ? relatedTurns(recent, request) : [];
}

/** The request with those turns in front of it. */
export function requestWithTurns(request, turns) {
  const blocks = [];
  let length = 0;
  for (const turn of turns.toReversed()) {
    const block = turnText(turn);
    length += block.length;
    if (length > CONTEXT_LENGTH) break;
    blocks.unshift(block);
  }
  if (!blocks.length) return request;
  return [
    "You are continuing an Ask AI conversation in the IDEL web terminal.",
    "Use the prior conversation only when it is relevant. The latest user request appears after END PRIOR CONVERSATION.",
    "PRIOR CONVERSATION",
    ...blocks,
    "END PRIOR CONVERSATION",
    "Latest user request:",
    request,
  ].join("\n\n");
}

export function turnSummary(turn) {
  return clip(turn.answer || turn.events.join("\n") || "(no answer captured yet)", 260);
}

export function turnTime(turn) {
  return new Date(turn.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Turns that share words with the request, or the last few when it reads like a follow-up. */
function relatedTurns(turns, request) {
  const wanted = keywords(request);
  const best = turns
    .map((turn, index) => {
      const words = keywords([turn.question, turn.answer, ...turn.events].join("\n"));
      const shared = [...wanted].filter((word) => words.has(word)).length;
      const freshness = Math.max(0, 1 - (Date.now() - turn.createdAt) / WEEK);
      return { index, turn, shared, score: shared * 10 + freshness + index / 1000 };
    })
    .filter(({ shared }) => shared > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, AUTO_TURNS)
    .sort((a, b) => a.index - b.index)
    .map(({ turn }) => turn);
  if (best.length) return best;
  const followsUp = /\b(continue|again|previous|prior|last|same|that|this|it|answer|above)\b/i.test(request);
  return followsUp ? turns.slice(-FOLLOW_UP_TURNS) : [];
}

function keywords(text) {
  const words = text.toLowerCase().match(/[a-z0-9_.-]{3,}/g) ?? [];
  return new Set(words.map((word) => word.replace(/^[_.-]+|[_.-]+$/g, "")).filter((word) => word && !COMMON_WORDS.has(word)));
}

function turnText(turn) {
  const parts = [`User: ${turn.question}`];
  if (turn.answer) parts.push(`Assistant: ${turn.answer}`);
  if (turn.events.length) parts.push(`Runtime events:\n${turn.events.map((text) => `- ${text}`).join("\n")}`);
  return parts.join("\n");
}

function clip(value, limit) {
  const text = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 80).trimEnd()}\n... clipped ${text.length - limit + 80} character(s)`;
}
