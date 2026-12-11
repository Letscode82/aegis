/**
 * POST /api/privacy/dsar/[id]/review/run — run the AI relevance pass over all
 * pending items (degrades to the deterministic screen). privacy:dsar:fulfill.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, assertUserCanDo, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { runRelevanceReview } from "@aegis/privacy";

// The AI relevance pass can run close to a minute (it degrades to the
// deterministic screen on timeout); give the serverless function the full
// window so the platform doesn't kill it before the call's own 60s abort.
export const config = { maxDuration: 60 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ ok: false, error: "Method not allowed" }); }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    assertUserCanDo(user, Permission.PrivacyDsarFulfill);
    const result = await runRelevanceReview(user.organizationId, String(req.query.id || ""), { id: user.id, type: "USER" });
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
