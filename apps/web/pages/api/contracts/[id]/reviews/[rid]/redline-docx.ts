/**
 * GET /api/contracts/[id]/reviews/[rid]/redline-docx?mode=accepted|all —
 * download the review's proposed redline as a tracked-changes Word (.docx),
 * WITHOUT committing a version. The findings' suggested language is applied
 * onto the contract body and the whole-document diff renders as real
 * <w:ins>/<w:del> revisions a lawyer can send and accept/reject in Word.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, assertUserCanDo, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { generateReviewRedlineDocx } from "@aegis/contracts";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  const rid = String(req.query.rid || "");
  const mode = req.query.mode === "all" ? "all" : "accepted";
  try {
    assertUserCanDo(user, Permission.ContractsReadAll);
    const result = await generateReviewRedlineDocx(user.organizationId, rid, user.name || user.email || null, mode);
    if (!result) return res.status(404).json({ ok: false, error: "Review not found or no document body to redline" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    return res.status(200).send(result.buffer);
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
