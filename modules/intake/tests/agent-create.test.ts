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

const defDelete = vi.fn();
const packDeleteMany = vi.fn();

vi.mock("@aegis/db", () => ({
  prisma: {
    agentDefinition: { findUnique: defFindUnique, upsert: defUpsert, delete: defDelete },
    agentDefinitionVersion: { create: versionCreate },
    knowledgePack: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn().mockResolvedValue({ id: "pack-1" }), deleteMany: packDeleteMany },
    knowledgeItem: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn().mockResolvedValue({}), deleteMany: vi.fn().mockResolvedValue({}) },
    knowledgeCohort: { upsert: vi.fn().mockResolvedValue({}) },
  },
  logAudit: logAuditMock,
  sha256Hex: (s: string) => `hash-${String(s).length}`,
}));

const { createAgentDefinition, deleteAgentDefinition } = await import("../src/internal/agents/okf/store");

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

  it("seeds an agent from an AI-authored spec (AG2): routing, prompt, knowledge", async () => {
    defFindUnique.mockResolvedValueOnce(null).mockResolvedValue({ id: "def-3", versions: [] });
    const r = await createAgentDefinition("org-1", {
      name: "Export Controls",
      authored: {
        name: "Export Controls",
        icon: "🚢",
        description: "Screens requests for export-control exposure.",
        routing: { matchKeyword: ["export", "ITAR", "EAR"], matchType: [], matchCategory: [] },
        systemTemplate: "You screen for export-control risk. {{ticket.desc}} {{knowledge}}",
        risks: ["May miss dual-use items", "Jurisdiction varies"],
        knowledge: [{ title: "ITAR basics", body: "Defense articles need a license." }],
      },
    }, { id: "u-1" });
    expect(r.agentKey).toBe("export-controls");
    const upsertArg = defUpsert.mock.calls[0][0];
    expect(upsertArg.create.executionMode).toBe("okf");
    expect(upsertArg.create.productionReady).toBe(false);
    expect(upsertArg.create.routingJson.matchKeyword).toEqual(["export", "ITAR", "EAR"]);
    expect(upsertArg.create.promptJson.systemTemplate).toContain("export-control");
    // The authored knowledge item was written to a pack.
    const itemUpsert = (await import("@aegis/db")).prisma.knowledgeItem.upsert as unknown as { mock: { calls: unknown[][] } };
    expect(itemUpsert.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});

describe("deleteAgentDefinition (AG5)", () => {
  beforeEach(() => { defFindUnique.mockReset(); defDelete.mockReset().mockResolvedValue({}); packDeleteMany.mockReset().mockResolvedValue({}); logAuditMock.mockReset().mockResolvedValue(undefined); });

  it("refuses to delete a built-in agent (has a static def)", async () => {
    await expect(deleteAgentDefinition("org-1", "nda-agent", { id: "u-1" })).rejects.toThrow(/built-in/i);
    expect(defDelete).not.toHaveBeenCalled();
  });

  it("deletes a custom agent: packs + definition + chain-sealed audit", async () => {
    defFindUnique.mockResolvedValue({ id: "def-9", name: "Export Controls" });
    await deleteAgentDefinition("org-1", "export-controls", { id: "u-1" });
    expect(packDeleteMany).toHaveBeenCalledWith({ where: { organizationId: "org-1", agentKey: "export-controls" } });
    expect(defDelete).toHaveBeenCalledWith({ where: { id: "def-9" } });
    expect(logAuditMock).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.definition.deleted" }));
  });

  it("throws when the agent doesn't exist", async () => {
    defFindUnique.mockResolvedValue(null);
    await expect(deleteAgentDefinition("org-1", "ghost-agent", { id: "u-1" })).rejects.toThrow(/not found/i);
  });
});
