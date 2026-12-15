/**
 * GET /api/one-legal/spine-recipes — the built-in ONE Legal workflows.
 *
 * Read-only catalog the Workflow Builder's "Built-in workflows" section reads,
 * so an author sees what already ships (and fires automatically on a matching
 * request) rather than recreating it. Gated admin:agents:manage, same as the
 * Workflow Builder itself.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { listSpineRecipes } from "../../../lib/one-legal/spine";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ ok: false, error: "Method not allowed" });
    }
    await assertAndAudit(user, Permission.AdminAgentsManage, { route: "one-legal.spine-recipes.list" });
    return res.status(200).json({ ok: true, recipes: listSpineRecipes() });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
