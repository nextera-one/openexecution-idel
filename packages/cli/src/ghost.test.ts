import { describe, expect, it } from "vitest";

import { ghostFor } from "./ghost.js";

describe("ghostFor", () => {
  it("continues the line, and accepting types only the rest", () => {
    expect(ghostFor("create.fi", "create.file name=a", 40)).toEqual({ text: "le name=a", accept: "le name=a" });
  });

  it("shows an expansion beside the line and leaves accepting it to TAB", () => {
    expect(ghostFor("touch a", "create.file name=a", 40)).toEqual({ text: "  ⇥ create.file name=a", accept: "" });
  });

  it("never wraps, but still accepts the full command", () => {
    expect(ghostFor("", "create.file name=long-name", 12)).toEqual({
      text: "create.file…",
      accept: "create.file name=long-name",
    });
    expect(ghostFor("", "read.file name=文件文件", 18).text).toBe("read.file name=文…");
    expect(ghostFor("", "create.file name=a", 3).text).toBe("");
  });

  it("shows nothing for control characters or an unchanged line", () => {
    expect(ghostFor("", "read.file name=\u001b[2J", 80).text).toBe("");
    expect(ghostFor("pwd", "pwd", 80).text).toBe("");
    expect(ghostFor("pwd", undefined, 80).text).toBe("");
  });
});
