// The AI providers Ask AI can use. Nothing here touches the page.

const LABELS = {
  cli: "Claude Code subscription",
  api: "Anthropic Claude API",
  openai: "OpenAI API",
  gemini: "Google Gemini API",
};

export function providerLabel(id) {
  return LABELS[id] ?? id;
}

/** The providers a server says it has, without any this page does not know. */
export function knownProviders(ids) {
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && Object.hasOwn(LABELS, id)) : [];
}

/** The provider to use: the one chosen before, or else that of the server, or else the first; "" without any. */
export function pickProvider(ids, ...preferred) {
  return preferred.find((id) => ids.includes(id)) ?? ids[0] ?? "";
}
