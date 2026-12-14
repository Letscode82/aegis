/**
 * Secure Project / data-room glue (SP1c). Composition-root service that ties a
 * Vault to the ReBAC permission graph (@aegis/authz-graph) and the ACL-filtered
 * retrieval (@aegis/search). A secure Vault's id IS its `project` id in the
 * graph.
 *
 * Every access change is chain-sealed via logAudit — "who could see what, when"
 * is on the ledger (SP1d reads it). Non-secure vaults are untouched: these
 * helpers only run on the secure path.
 */
import { prisma, logAudit } from "@aegis/db";
import {
  grant,
  revoke,
  projectRoleTuple,
  documentParentTuple,
  canAccessProject,
  listAccessibleDocuments,
  check,
  DATA_ROOM_MODEL,
  PrismaTupleReader,
} from "@aegis/authz-graph";

export type VaultRole = "owner" | "member" | "reviewer";
const ROLES: VaultRole[] = ["owner", "member", "reviewer"];
export const isVaultRole = (r: unknown): r is VaultRole => typeof r === "string" && (ROLES as string[]).includes(r);

/** Grant a user a role in a secure vault (chain-sealed). */
export async function grantVaultAccess(organizationId: string, vaultId: string, userId: string, role: VaultRole, actorId: string): Promise<void> {
  await grant(organizationId, [projectRoleTuple(vaultId, role, { userId })], actorId);
  await logAudit({
    organizationId, actorId, actorType: "USER",
    action: "vault.access.granted", resourceType: "Vault", resourceId: vaultId,
    afterJson: { userId, role } as never, metadata: { source: "secure-vault" } as never,
  });
}

/** Revoke a user's role in a secure vault (chain-sealed). */
export async function revokeVaultAccess(organizationId: string, vaultId: string, userId: string, role: VaultRole, actorId: string): Promise<void> {
  await revoke(organizationId, [projectRoleTuple(vaultId, role, { userId })]);
  await logAudit({
    organizationId, actorId, actorType: "USER",
    action: "vault.access.revoked", resourceType: "Vault", resourceId: vaultId,
    beforeJson: { userId, role } as never, metadata: { source: "secure-vault" } as never,
  });
}

/** Link a document into a secure vault so members inherit view access. */
export async function linkDocumentToVault(organizationId: string, vaultId: string, documentId: string): Promise<void> {
  await grant(organizationId, [documentParentTuple(documentId, { projectId: vaultId })]);
}

/** May this user enter the room? (secure vaults only — callers check isSecure). */
export async function canAccessVault(organizationId: string, userId: string, vaultId: string): Promise<boolean> {
  return canAccessProject(organizationId, userId, vaultId);
}

/** Is this user an owner of the room? Owners manage membership. */
export async function isVaultOwner(organizationId: string, userId: string, vaultId: string): Promise<boolean> {
  return check(DATA_ROOM_MODEL, new PrismaTupleReader(organizationId), { type: "project", id: vaultId }, "owner", { type: "user", id: userId });
}

/** Of a vault's document ids, the subset this user is authorized to see — the
 *  ACL trim for the room's cited Q&A. */
export async function accessibleVaultDocIds(organizationId: string, userId: string, vaultDocIds: string[]): Promise<string[]> {
  if (vaultDocIds.length === 0) return [];
  const accessible = new Set(await listAccessibleDocuments(organizationId, userId));
  return vaultDocIds.filter((id) => accessible.has(id));
}

/**
 * SP1d — access defensibility export. "Who could see what, when" for a secure
 * room: the current membership, the document roster, and the full chain-sealed
 * grant/revoke timeline with actor + subject names resolved. The underlying
 * AuditLog is cryptographically chained (D11), so this history is tamper-evident.
 */
export interface VaultAccessReport {
  $schema: "aegis.secure-project.access-report.v1";
  generatedAt: string;
  chainSealed: true;
  vault: { id: string; name: string; isSecure: boolean; matterId: string | null; createdAt: string };
  members: Array<{ userId: string; name: string | null; email: string | null; role: VaultRole }>;
  documents: Array<{ id: string; name: string; uploadedAt: string }>;
  accessHistory: Array<{ at: string; action: string; actorId: string | null; actorName: string | null; subjectUserId: string | null; subjectName: string | null; role: string | null; detail: string | null }>;
}

export async function exportVaultAccessReport(organizationId: string, vaultId: string): Promise<VaultAccessReport | null> {
  const vault = await prisma.vault.findFirst({ where: { id: vaultId, organizationId }, select: { id: true, name: true, isSecure: true, matterId: true, createdAt: true } });
  if (!vault) return null;

  const [members, documents, vaultRows, docRows] = await Promise.all([
    listVaultMembers(organizationId, vaultId),
    prisma.document.findMany({ where: { organizationId, ownerType: "VAULT", ownerId: vaultId }, orderBy: { uploadedAt: "desc" }, select: { id: true, name: true, uploadedAt: true } }),
    // grants / revokes / room creation (resourceType=Vault)
    prisma.auditLog.findMany({ where: { organizationId, resourceType: "Vault", resourceId: vaultId }, orderBy: { timestamp: "asc" }, select: { action: true, actorId: true, beforeJson: true, afterJson: true, timestamp: true } }),
    // documents added to this room
    prisma.auditLog.findMany({ where: { organizationId, action: "vault.document.added", afterJson: { path: ["vaultId"], equals: vaultId } }, orderBy: { timestamp: "asc" }, select: { action: true, actorId: true, afterJson: true, timestamp: true } }),
  ]);

  // Resolve actor + subject names in one round-trip.
  const ids = new Set<string>();
  for (const m of members) ids.add(m.userId);
  const subjectOf = (j: unknown): { userId: string | null; role: string | null } => {
    const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
    return { userId: typeof o.userId === "string" ? o.userId : null, role: typeof o.role === "string" ? o.role : null };
  };
  for (const r of vaultRows) { if (r.actorId) ids.add(r.actorId); const s = subjectOf(r.afterJson ?? r.beforeJson); if (s.userId) ids.add(s.userId); }
  for (const r of docRows) { if (r.actorId) ids.add(r.actorId); }
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } });
  const nameOf = new Map(users.map((u) => [u.id, u.name]));

  const history = [
    ...vaultRows.map((r) => {
      const s = subjectOf(r.action === "vault.access.revoked" ? r.beforeJson : r.afterJson);
      const detail = r.action === "vault.created" ? "Room created" : null;
      return { at: new Date(r.timestamp).toISOString(), action: r.action, actorId: r.actorId, actorName: r.actorId ? nameOf.get(r.actorId) ?? null : null, subjectUserId: s.userId, subjectName: s.userId ? nameOf.get(s.userId) ?? null : null, role: s.role, detail };
    }),
    ...docRows.map((r) => {
      const o = (r.afterJson && typeof r.afterJson === "object" ? r.afterJson : {}) as Record<string, unknown>;
      return { at: new Date(r.timestamp).toISOString(), action: r.action, actorId: r.actorId, actorName: r.actorId ? nameOf.get(r.actorId) ?? null : null, subjectUserId: null, subjectName: null, role: null, detail: typeof o.name === "string" ? `Document added: ${o.name}` : "Document added" };
    }),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return {
    $schema: "aegis.secure-project.access-report.v1",
    generatedAt: new Date().toISOString(),
    chainSealed: true,
    vault: { id: vault.id, name: vault.name, isSecure: vault.isSecure, matterId: vault.matterId, createdAt: new Date(vault.createdAt).toISOString() },
    members,
    documents: documents.map((d) => ({ id: d.id, name: d.name, uploadedAt: new Date(d.uploadedAt).toISOString() })),
    accessHistory: history,
  };
}

/** The members of a secure vault, resolved to User rows for display. Reads the
 *  project-role tuples directly (owner/member/reviewer). */
export async function listVaultMembers(organizationId: string, vaultId: string): Promise<Array<{ userId: string; name: string | null; email: string | null; role: VaultRole }>> {
  const tuples = await prisma.relationTuple.findMany({
    where: { organizationId, objectType: "project", objectId: vaultId, relation: { in: ROLES }, subjectType: "user", subjectRelation: "" },
    select: { relation: true, subjectId: true },
  });
  if (tuples.length === 0) return [];
  const users = await prisma.user.findMany({ where: { id: { in: tuples.map((t) => t.subjectId) } }, select: { id: true, name: true, email: true } });
  const umap = new Map(users.map((u) => [u.id, u]));
  return tuples.map((t) => ({ userId: t.subjectId, role: t.relation as VaultRole, name: umap.get(t.subjectId)?.name ?? null, email: umap.get(t.subjectId)?.email ?? null }));
}
