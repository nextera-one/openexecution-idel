import { beforeAll, describe, expect, it } from "vitest";

import type Anthropic from "@anthropic-ai/sdk";
import { defaultPolicy } from "@openexecution/policy";
import { Registry } from "@openexecution/registry";
import { Runtime } from "@openexecution/runtime";
import { TerminalService, type AiSuggestContext } from "@openexecution/server";

import { IdelAgent } from "./agent.js";
import { IdelCliAgent } from "./cli-agent.js";
import type { PlanProvider } from "./provider.js";

const context: AiSuggestContext = {
  platform: "linux",
  recent: [{ command: "create.folder name=docs", succeeded: true }],
  typed: "",
};
const reply = JSON.stringify({ commands: [{ command: "create.file name=docs/index.md" }] });
let service: TerminalService;
beforeAll(async () => {
  service = new TerminalService({ runtime: new Runtime({ registry: await Registry.loadCore(), policy: defaultPolicy() }) });
});

describe("AI next-command suggestions", () => {
  function apiAgent(response: object): { agent: IdelAgent; requests: Anthropic.MessageCreateParams[] } {
    const requests: Anthropic.MessageCreateParams[] = [];
    const client = {
      messages: {
        create: async (request: Anthropic.MessageCreateParams) => {
          requests.push(request);
          return response;
        },
      },
    } as unknown as Anthropic;
    return { agent: new IdelAgent({ service, client }), requests };
  }

  it("makes one small request without tools", async () => {
    const { agent, requests } = apiAgent({ stop_reason: "end_turn", content: [{ type: "text", text: reply }] });
    expect(await agent.suggest(context)).toEqual(["create.file name=docs/index.md"]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      output_config: { effort: "low", format: { type: "json_schema" } },
      messages: [{ role: "user", content: JSON.stringify(context) }],
    });
    expect(requests[0]).not.toHaveProperty("tools");
  });

  it.each(["refusal", "max_tokens", "schema_enforcement_failed"])("gives nothing after %s", async (stop_reason) => {
    const { agent } = apiAgent({ stop_reason, content: [{ type: "text", text: reply }] });
    expect(await agent.suggest(context)).toEqual([]);
  });

  it("uses the prediction prompt with every other provider", async () => {
    const systems: (string | undefined)[] = [];
    const provider: PlanProvider = {
      name: "fake",
      next: async (step) => {
        expect(JSON.parse(step.userIntent)).toEqual(context);
        return { text: "", commands: [{ command: "list.folder" }], done: true };
      },
    };
    const agent = new IdelCliAgent({ service, providerFactory: (system) => { systems.push(system); return provider; } });
    expect(await agent.suggest(context)).toEqual(["list.folder"]);
    expect(systems[0]).toContain("You predict the next command");
    expect(systems[0]).toContain("create.folder (LOW)");
  });
});
