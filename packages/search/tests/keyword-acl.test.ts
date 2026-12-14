import { describe, it, expect, vi, beforeEach } from "vitest";

const findMany = vi.fn();
vi.mock("@aegis/db", () => ({ prisma: { document: { findMany: (...a: unknown[]) => findMany(...a) } } }));

import { keywordSearch } from "../src/keyword";

beforeEach(() => findMany.mockReset());

describe("keyword ACL filter (SP1b)", () => {
  it("an empty allow-list yields no results and runs no query (secure default)", async () => {
    const r = await keywordSearch({ organizationId: "o", query: "merger agreement", allowedDocumentIds: [] });
    expect(r).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("constrains the query to the allowed document ids", async () => {
    findMany.mockResolvedValue([
      { id: "docA", name: "Merger", extractedText: "merger agreement terms", ownerType: "MATTER", ownerId: "m1" },
    ]);
    const r = await keywordSearch({ organizationId: "o", query: "merger agreement", allowedDocumentIds: ["docA", "docB"] });
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ id: { in: ["docA", "docB"] } });
    expect(r.map((h) => h.documentId)).toEqual(["docA"]);
  });

  it("ANDs the ACL allow-list with a collection scope (ownerIds)", async () => {
    findMany.mockResolvedValue([]);
    await keywordSearch({ organizationId: "o", query: "merger agreement", ownerIds: ["docA", "docB", "docC"], allowedDocumentIds: ["docA", "docB"] });
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual({ id: { in: ["docA", "docB", "docC"] } });
    expect(where.AND).toContainEqual({ id: { in: ["docA", "docB"] } });
  });

  it("an unscoped query carries no id constraint", async () => {
    findMany.mockResolvedValue([]);
    await keywordSearch({ organizationId: "o", query: "merger agreement" });
    const where = findMany.mock.calls[0][0].where;
    expect(where.AND).toBeUndefined();
  });
});
