/**
 * GET /api/vault/[id] — a vault + its documents (V1). Gated knowledge:read_all.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { prisma } from "@aegis/db";
import { canAccessVault, accessibleVaultDocIds, isVaultOwner } from "../../../lib/secure-vault";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  try {
    await assertAndAudit(user, Permission.KnowledgeReadAll, { route: "vault.get" });
    const id = typeof req.query.id === "string" ? req.query.id : "";
    const vault = await prisma.vault.findFirst({
      where: { id, organizationId: user.organizationId },
      select: { id: true, name: true, description: true, isSecure: true, matterId: true, createdAt: true, updatedAt: true },
    });
    if (!vault) return res.status(404).json({ ok: false, error: "Vault not found." });

    // Secure room: enter only with graph access; surface whether this caller
    // may manage membership (owner).
    let canManage = false;
    if (vault.isSecure) {
      if (!(await canAccessVault(user.organizationId, user.id, id))) return res.status(403).json({ ok: false, error: "You don't have access to this secure data room." });
      canManage = await isVaultOwner(user.organizationId, user.id, id);
    }

    let documents = await prisma.document.findMany({
      where: { organizationId: user.organizationId, ownerType: "VAULT", ownerId: id },
      orderBy: { uploadedAt: "desc" },
      take: 500,
      select: { id: true, name: true, mimeType: true, sizeBytes: true, uploadedAt: true },
    });
    // Secure room: show only the documents THIS user is authorized to see.
    if (vault.isSecure) {
      const allowed = new Set(await accessibleVaultDocIds(user.organizationId, user.id, documents.map((d) => d.id)));
      documents = documents.filter((d) => allowed.has(d.id));
    }
    return res.status(200).json({ ok: true, vault, documents, canManage });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
