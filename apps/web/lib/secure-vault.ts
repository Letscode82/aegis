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
