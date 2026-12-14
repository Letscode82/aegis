/**
 * GET /api/one-legal/deliverable?documentId=… — fetch a governed deliverable's
 * content (e.g. a trademark clearance memo) so the Intake REQ can show it. The
 * deliverable is a Document persisted by the governed step; this returns its
 * title + markdown so the ticket panel can render / download it.
 *
 * Gated intake:read_all_tickets; org-scoped.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, assertUserCanDo, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { prisma } from "@aegis/db";

export const config = { maxDuration: 30 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });
  try {
    assertUserCanDo(user, Permission.IntakeReadAllTickets);
    const documentId = typeof req.query.documentId === "string" ? req.query.documentId : "";
    if (!documentId) return res.status(400).json({ ok: false, error: "documentId is required" });
    const doc = await prisma.document.findFirst({
      where: { id: documentId, organizationId: user.organizationId },
      select: { id: true, name: true, extractedText: true },
    });
    if (!doc) return res.status(404).json({ ok: false, error: "Deliverable not found" });
    return res.status(200).json({ ok: true, documentId: doc.id, title: doc.name, markdown: doc.extractedText || "" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
