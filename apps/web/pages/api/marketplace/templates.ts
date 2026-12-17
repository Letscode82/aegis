/**
 * GET /api/marketplace/templates — the governed agent + workflow catalog (MKT).
 * Read-only; gated admin:agents:manage (same grant that installs them).
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { MARKETPLACE_TEMPLATES } from "../../../lib/marketplace/catalog";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ ok: false, error: "Method not allowed" });
    }
    await assertAndAudit(user, Permission.AdminAgentsManage, { route: "marketplace.templates.list" });
    // Lightweight list — the install route resolves the full spec by key.
    const templates = MARKETPLACE_TEMPLATES.map((t) => ({
      key: t.key, title: t.title, description: t.description, practiceArea: t.practiceArea, kind: t.kind,
      steps: t.kind === "workflow" ? (t.workflow?.steps.length ?? 0) : undefined,
      // The name the install creates — lets the UI mark already-installed items.
      installName: t.kind === "agent" ? t.agent?.name : t.workflow?.name,
    }));
    return res.status(200).json({ ok: true, templates });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
