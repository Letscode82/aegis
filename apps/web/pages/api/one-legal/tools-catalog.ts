/**
 * GET /api/one-legal/tools-catalog — the governed tools a user-authored
 * workflow can compose (G1), with each tool's guided-input fields. Gated
 * admin:agents:manage (the Workflow Builder surface).
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { toolCatalog } from "../../../lib/one-legal/tools";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    await assertAndAudit(user, Permission.AdminAgentsManage, { route: "one-legal.tools-catalog" });
    return res.status(200).json({ ok: true, tools: toolCatalog() });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
