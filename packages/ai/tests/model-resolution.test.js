import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resolveModelId, CLAUDE_MODEL, DEAD_MODELS } from "../src/claude.js";
import { callAnthropicMessages } from "../src/server.js";

function resp(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}
const OK = { content: [{ type: "text", text: "hi" }] };

describe("resolveModelId (one source of truth for proxy + server)", () => {
  const orig = process.env.ANTHROPIC_MODEL;
  afterEach(() => {
    if (orig === undefined) delete process.env.ANTHROPIC_MODEL;
    else process.env.ANTHROPIC_MODEL = orig;
  });

  it("forwards a valid requested model unchanged", () => {
    delete process.env.ANTHROPIC_MODEL;
    expect(resolveModelId("claude-opus-4-8")).toBe("claude-opus-4-8");
  });

  it("falls back to CLAUDE_MODEL for a missing or dead model", () => {
    delete process.env.ANTHROPIC_MODEL;
    expect(resolveModelId(undefined)).toBe(CLAUDE_MODEL);
    expect(resolveModelId("")).toBe(CLAUDE_MODEL);
    for (const dead of DEAD_MODELS) expect(resolveModelId(dead)).toBe(CLAUDE_MODEL);
  });

  it("ANTHROPIC_MODEL always wins (the per-deployment escape hatch)", () => {
    process.env.ANTHROPIC_MODEL = "claude-sonnet-5-5";
    expect(resolveModelId("claude-opus-4-8")).toBe("claude-sonnet-5-5");
    expect(resolveModelId(undefined)).toBe("claude-sonnet-5-5");
  });
});

describe("callAnthropicMessages applies resolveModelId (server path no longer bypasses it)", () => {
  const origKey = process.env.ANTHROPIC_API_KEY;
  const origModel = process.env.ANTHROPIC_MODEL;
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    delete process.env.ANTHROPIC_MODEL;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    if (origKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = origKey;
    if (origModel === undefined) delete process.env.ANTHROPIC_MODEL; else process.env.ANTHROPIC_MODEL = origModel;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("rewrites a dead model id before sending", async () => {
    const fetchMock = vi.fn().mockResolvedValue(resp(200, OK));
    vi.stubGlobal("fetch", fetchMock);
    await callAnthropicMessages({ model: "claude-sonnet-4-6", messages: [] });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.model).toBe(CLAUDE_MODEL);
  });

  it("honors ANTHROPIC_MODEL on the direct server path", async () => {
    process.env.ANTHROPIC_MODEL = "claude-opus-4-8";
    const fetchMock = vi.fn().mockResolvedValue(resp(200, OK));
    vi.stubGlobal("fetch", fetchMock);
    await callAnthropicMessages({ model: "claude-sonnet-5", messages: [] });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.model).toBe("claude-opus-4-8");
  });
});
