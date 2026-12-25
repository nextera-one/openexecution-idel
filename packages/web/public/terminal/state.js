// Values that more than one module reads or changes. Anything used by one module
// alone stays a private variable there.

import { normalizeApiBase } from "../api-client.js";
import { API_BASE_KEY, storageGet } from "./storage.js";

export const shared = {
  mode: location.hash === "#ask" ? "ask" : "idel",
  completions: [],
  compSel: -1,
  nextTabId: 1,
  commandBusy: false,
  pendingCommandApprovalCount: 0,
  pendingAgentApprovalCount: 0,
  agentAvailable: true,
  activeAiProvider: "",
  dictionaryEntries: [],
  dictionaryLoaded: false,
  serverPlatform: "",
  serverAdapter: "posix",
  multilineBatch: false,
  registryCommandCount: 0,
  serverOnline: false,
  nativeAvailable: true,
  remoteApiAuthToken: "",
  apiBaseUrl: normalizeApiBase(storageGet(API_BASE_KEY)) ?? "",
  askTranscript: [],
  aiPromptBusy: false,
  nativeAuditFailures: 0,
};
