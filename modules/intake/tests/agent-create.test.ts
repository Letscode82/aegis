/**
 * AG1 — createAgentDefinition: a new agent is a published-v1 oKF agent that runs
 * from its definition (executionMode "okf"), with a unique slug key and a
 * chain-sealed agent.definition.created audit row.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const defFindUnique = vi.fn();
const defUpsert = vi.fn();
const versionCreate = vi.fn();
const logAuditMock = vi.fn();

vi.mock("@aegis/db", () => ({
  prisma: {
    agentDefinition: { findUnique: defFindUnique, upsert: defUpsert },
    agentDefinitionVersion: { create: versionCreate },
    knowledgePack: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn() },
    knowledgeItem: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn(), deleteMany: vi.fn() },
    knowledgeCohort: { upsert: vi.fn() },
  },
  logAudit: logAuditMock,
  sha256Hex: (s: string) => `hash-${String(s).length}`,
}));

const { createAgentDefinition } = await import("../src/internal/agents/okf/store");

describe("createAgentDefinition (AG1)", () => {
  beforeEach(() => { defFindUnique.mockReset(); defUpsert.mockReset().mockResolvedValue({}); versionCreate.mockReset().mockResolvedValue({}); logAuditMock.mockReset().mockResolvedValue(undefined); });

  it("creates a blank okf agent published at v1, slug key, chain-sealed", async () => {
    defFindUnique.mockResolvedValueOnce(null)                               // key "test-agent" free
      .mockResolvedValue({ id: "def-1", versions: [] });                    // reload after upsert
    const r = await createAgentDefinition("org-1", { name: "Test Agent" }, { id: "u-1", type: "USER" });
    expect(r.agentKey).toBe("test-agent");

    const upsertArg = defUpsert.mock.calls[0][0];
    expect(upsertArg.create.executionMode).toBe("okf");
    expect(upsertArg.create.status).toBe("PUBLISHED");
    expect(upsertArg.create.publishedVersion).toBe(1);
    expect(upsertArg.create.productionReady).toBe(false);

    expect(versionCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ version: 1, agentKey: "test-agent" }) }));
    expect(logAuditMock).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.definition.created" }));
  });

  it("de-duplicates the key when the slug is taken", async () => {
    defFindUnique.mockResolvedValueOnce({ id: "x" })                         // "contracts" taken
      .mockResolvedValueOnce(null)                                          // "contracts-2" free
      .mockResolvedValue({ id: "def-2", versions: [] });
    const r = await createAgentDefinition("org-1", { name: "Contracts" }, { id: "u-1" });
    expect(r.agentKey).toBe("contracts-2");
  });

  it("rejects an empty name", async () => {
    await expect(createAgentDefinition("org-1", { name: "   " }, { id: "u-1" })).rejects.toThrow(/name/i);
  });
});
