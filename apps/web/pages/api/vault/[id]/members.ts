/**
 * Secure data-room membership (SP1c).
 *   GET    /api/vault/[id]/members            — list members (any member)
 *   POST   /api/vault/[id]/members {userId,role} — grant a role (owner only)
 *   DELETE /api/vault/[id]/members {userId,role} — revoke a role (owner only)
 *
 * Membership lives in the ReBAC graph; every change is chain-sealed. Only a
 * secure vault has members — a non-secure vault is org-wide (knowledge:read_all).
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../../lib/authz";
import { prisma } from "@aegis/db";
import { grantVaultAccess, revokeVaultAccess, listVaultMembers, canAccessVault, isVaultOwner, isVaultRole } from "../../../../lib/secure-vault";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  try {
    const vaultId = typeof req.query.id === "string" ? req.query.id : "";
    const vault = await prisma.vault.findFirst({ where: { id: vaultId, organizationId: user.organizationId }, select: { id: true, isSecure: true } });
    if (!vault) return res.status(404).json({ ok: false, error: "Vault not found." });
    if (!vault.isSecure) return res.status(400).json({ ok: false, error: "This vault is not a secure data room." });

    if (req.method === "GET") {
      await assertAndAudit(user, Permission.KnowledgeReadAll, { route: "vault.members.list" });
      if (!(await canAccessVault(user.organizationId, user.id, vaultId))) return res.status(403).json({ ok: false, error: "You don't have access to this room." });
      const members = await listVaultMembers(user.organizationId, vaultId);
      return res.status(200).json({ ok: true, members });
    }

    if (req.method === "POST" || req.method === "DELETE") {
      await assertAndAudit(user, Permission.KnowledgeContribute, { resourceType: "Vault", resourceId: vaultId, route: "vault.members.manage" });
      if (!(await isVaultOwner(user.organizationId, user.id, vaultId))) return res.status(403).json({ ok: false, error: "Only a room owner can manage membership." });
      const body = (req.body || {}) as Record<string, unknown>;
      const userId = typeof body.userId === "string" ? body.userId.trim() : "";
      const role = body.role;
      if (!userId || !isVaultRole(role)) return res.status(400).json({ ok: false, error: "userId and a valid role (owner|member|reviewer) are required." });
      // The subject must be a real user in this org.
      const target = await prisma.user.findFirst({ where: { id: userId, organizationId: user.organizationId }, select: { id: true } });
      if (!target) return res.status(400).json({ ok: false, error: "User not found in this organization." });

      if (req.method === "POST") {
        await grantVaultAccess(user.organizationId, vaultId, userId, role, user.id);
      } else {
        await revokeVaultAccess(user.organizationId, vaultId, userId, role, user.id);
      }
      const members = await listVaultMembers(user.organizationId, vaultId);
      return res.status(200).json({ ok: true, members });
    }

    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
