// Requests to the IDEL server, and server-sent events over POST.

import { apiUrl as resolveApiUrl, authorizedRequestOptions, readBootstrapApiToken } from "../api-client.js";
import { shared } from "./state.js";

const bootstrapApiAuthToken = readBootstrapApiToken();

function apiUrl(path) {
  return resolveApiUrl(shared.apiBaseUrl, path);
}

export function apiFetch(path, options) {
  const token = shared.apiBaseUrl ? shared.remoteApiAuthToken : bootstrapApiAuthToken;
  return fetch(apiUrl(path), authorizedRequestOptions(path, token, options));
}

export function currentApiLabel() {
  return shared.apiBaseUrl || location.origin;
}

export async function postSse(path, body, onEvent) {
  const res = await apiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const txt = await res.text().catch(() => "");
    onEvent("error", { error: `HTTP ${res.status}${txt ? ": " + txt : ""}` });
    onEvent("done", {});
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    // Parse complete SSE frames (separated by a blank line).
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = "message";
      let data = "";
      for (const l of frame.split("\n")) {
        if (l.startsWith("event:")) event = l.slice(6).trim();
        else if (l.startsWith("data:")) data += l.slice(5).trim();
      }
      let parsed = {};
      try {
        parsed = data ? JSON.parse(data) : {};
      } catch {
        /* ignore malformed frame */
      }
      onEvent(event, parsed);
    }
  }
}
