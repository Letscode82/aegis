/**
 * GET /api/one-legal/targets?kind=matter — options for a tool that acts on an
 * existing resource (OL-2). Powers the console's target picker (e.g. choosing
 * which matter a legal hold attaches to). Read-only, permission-gated.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { listMattersByOrganization } from "@aegis/matter";
import { getSpendOverview } from "@aegis/spend";
import { getContractsOverview } from "@aegis/contracts";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  try {
    const kind = String(req.query.kind || "matter");
    if (kind === "matter") {
      await assertAndAudit(user, Permission.MatterReadAll, { route: "one-legal.targets" });
      const page = await listMattersByOrganization(user.organizationId, {});
      const items = (page.rows || []).map((m) => ({ id: m.id, label: `${m.matterNumber ? m.matterNumber + " · " : ""}${m.title}` }));
      return res.status(200).json({ ok: true, items });
    }
    if (kind === "invoice") {
      await assertAndAudit(user, Permission.SpendReadAll, { route: "one-legal.targets" });
      const overview = await getSpendOverview(user.organizationId);
      const items = (overview.invoices || []).map((i) => ({ id: i.id, label: `${i.vendorName} · ${i.currency} ${i.amount} · ${i.status}` }));
      return res.status(200).json({ ok: true, items });
    }
    if (kind === "contract") {
      await assertAndAudit(user, Permission.ContractsReadAll, { route: "one-legal.targets" });
      const overview = await getContractsOverview(user.organizationId);
      const items = (overview.contracts || []).map((c) => ({
        id: c.id,
        label: `${c.title}${c.counterpartyName ? " · " + c.counterpartyName : ""} · ${c.type} · ${c.status}`,
      }));
      return res.status(200).json({ ok: true, items });
    }
    return res.status(400).json({ ok: false, error: `Unknown target kind: ${kind}` });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
