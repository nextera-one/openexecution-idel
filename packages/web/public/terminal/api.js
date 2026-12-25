// Requests to the IDEL server, and server-sent events over POST.

import { apiUrl as resolveApiUrl, authorizedRequestOptions, readBootstrapApiToken, readServerEvents } from "../api-client.js";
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
  await readServerEvents(res.body, onEvent);
}
