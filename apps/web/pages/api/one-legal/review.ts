/**
 * GET  /api/one-legal/review?reviewId=…  — list a playbook review's actionable
 *      findings (off-market / missing / fallback clauses) so ONE Legal can show
 *      the redlines inline for the reviewer to act on before sign-off.
 * POST /api/one-legal/review  { reviewId, findingId, verdict }  — accept / reject
 *      one finding. Accept applies the suggested language and flips the finding's
 *      AgentDecision gate to APPROVED; reject records the rejection. Chain-sealed
 *      inside the module service (decideFinding).
 *
 * Gated on contracts:approve (the reviewer grant). This is the in-window twin of
 * the Contracts graded-review panel — same service, same audit.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, assertUserCanDo, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { getContractReview, decideFinding } from "@aegis/contracts";

export const config = { maxDuration: 30 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  try {
    assertUserCanDo(user, Permission.ContractsApprove);

    if (req.method === "GET") {
      const reviewId = typeof req.query.reviewId === "string" ? req.query.reviewId : "";
      if (!reviewId) return res.status(400).json({ ok: false, error: "reviewId is required" });
      const review = await getContractReview(user.organizationId, reviewId);
      if (!review) return res.status(404).json({ ok: false, error: "Review not found" });
      // Only the actionable findings — STANDARD clauses have no decision.
      const findings = (review.findings ?? [])
        .filter((f) => f.grade !== "STANDARD")
        .map((f) => ({
          id: f.id,
          clauseType: f.clauseType,
          grade: f.grade,
          ourPosition: f.ourPosition,
          theirPosition: f.theirPosition,
          rationale: f.rationale,
          suggestedText: f.suggestedText,
          decision: f.decision,
        }));
      const pending = findings.filter((f) => f.decision === "PENDING").length;
      return res.status(200).json({
        ok: true,
        reviewId,
        verdict: review.verdict,
        riskBand: review.riskBand,
        status: review.status,
        pending,
        findings,
      });
    }

    if (req.method === "POST") {
      const body = (req.body || {}) as { findingId?: string; verdict?: string; editedText?: string | null };
      const findingId = typeof body.findingId === "string" ? body.findingId : "";
      const verdict = body.verdict === "reject" ? "reject" : body.verdict === "edit" ? "edit" : "accept";
      if (!findingId) return res.status(400).json({ ok: false, error: "findingId is required" });
      const updated = await decideFinding(user.organizationId, findingId, verdict, { id: user.id, type: "USER" }, { editedText: body.editedText ?? null });
      return res.status(200).json({ ok: true, finding: { id: updated.id, decision: updated.decision } });
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
