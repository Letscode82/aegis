/**
 * GET /api/vault/[id]/access-report — SP1d access defensibility export.
 *
 * "Who could see what, when" for a secure data room: current membership, the
 * document roster, and the full chain-sealed grant/revoke timeline. Owner-gated
 * (room owners + the audit-read grant); only meaningful for a secure vault.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../../lib/authz";
import { prisma } from "@aegis/db";
import { exportVaultAccessReport, isVaultOwner } from "../../../../lib/secure-vault";

export const config = { maxDuration: 30 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  try {
    await assertAndAudit(user, Permission.KnowledgeReadAll, { route: "vault.access-report" });
    const vaultId = typeof req.query.id === "string" ? req.query.id : "";
    const vault = await prisma.vault.findFirst({ where: { id: vaultId, organizationId: user.organizationId }, select: { id: true, isSecure: true } });
    if (!vault) return res.status(404).json({ ok: false, error: "Vault not found." });
    if (!vault.isSecure) return res.status(400).json({ ok: false, error: "Access reports are only available for secure data rooms." });
    if (!(await isVaultOwner(user.organizationId, user.id, vaultId))) return res.status(403).json({ ok: false, error: "Only a room owner can export the access report." });

    const report = await exportVaultAccessReport(user.organizationId, vaultId);
    if (!report) return res.status(404).json({ ok: false, error: "Vault not found." });
    return res.status(200).json({ ok: true, report });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
