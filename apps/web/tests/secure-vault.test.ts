import { describe, it, expect, vi, beforeEach } from "vitest";

const listAccessibleDocuments = vi.fn();
vi.mock("@aegis/authz-graph", () => ({
  grant: vi.fn(),
  revoke: vi.fn(),
  projectRoleTuple: vi.fn(),
  documentParentTuple: vi.fn(),
  canAccessProject: vi.fn(),
  check: vi.fn(),
  DATA_ROOM_MODEL: {},
  PrismaTupleReader: class {},
  listAccessibleDocuments: (...a: unknown[]) => listAccessibleDocuments(...a),
}));
vi.mock("@aegis/db", () => ({ prisma: {}, logAudit: vi.fn() }));

import { accessibleVaultDocIds, isVaultRole } from "../lib/secure-vault";

beforeEach(() => listAccessibleDocuments.mockReset());

describe("secure-vault — ACL trim", () => {
  it("accessibleVaultDocIds keeps only the user's authorized documents", async () => {
    listAccessibleDocuments.mockResolvedValue(["docA", "docC", "docZ"]);
    expect(await accessibleVaultDocIds("org", "user", ["docA", "docB", "docC"])).toEqual(["docA", "docC"]);
  });

  it("returns [] for an empty vault without touching the graph", async () => {
    expect(await accessibleVaultDocIds("org", "user", [])).toEqual([]);
    expect(listAccessibleDocuments).not.toHaveBeenCalled();
  });

  it("returns [] when the user is authorized for none of the vault's docs", async () => {
    listAccessibleDocuments.mockResolvedValue(["docX"]);
    expect(await accessibleVaultDocIds("org", "user", ["docA", "docB"])).toEqual([]);
  });

  it("isVaultRole accepts the three roles and rejects others", () => {
    expect(isVaultRole("owner")).toBe(true);
    expect(isVaultRole("member")).toBe(true);
    expect(isVaultRole("reviewer")).toBe(true);
    expect(isVaultRole("admin")).toBe(false);
    expect(isVaultRole(123)).toBe(false);
  });
});
