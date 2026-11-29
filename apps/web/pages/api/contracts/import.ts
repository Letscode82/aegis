/**
 * POST /api/contracts/import — import ONE legacy contract file and auto-abstract
 * it into the repository. Body JSON { filename, mimeType?, dataBase64, status?,
 * origin? }. The client loops over a folder of files, calling this per file and
 * showing per-file progress. Gated contracts:create; chain-sealed by the import
 * service (writes contract.created + contract.imported).
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, assertUserCanDo, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { importLegacyContract } from "@aegis/contracts";
import { extractDocumentText, UnsupportedDocumentFormatError, DocumentParseError } from "@aegis/documents";

export const config = { api: { bodyParser: { sizeLimit: "30mb" } } };

const STATUSES = new Set(["DRAFT", "EXECUTED", "ACTIVE"]);
const ORIGINS = new Set(["OUR_PAPER", "THIRD_PARTY"]);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  const b = req.body ?? {};
  const filename = String(b.filename ?? "");
  const dataBase64 = typeof b.dataBase64 === "string" ? b.dataBase64 : "";
  if (!filename || !dataBase64) return res.status(400).json({ ok: false, error: "filename and file data are required" });

  try {
    assertUserCanDo(user, Permission.ContractsCreate);

    let text: string;
    try {
      const buf = Buffer.from(dataBase64, "base64");
      text = extractDocumentText(filename, b.mimeType, buf).text;
    } catch (e) {
      if (e instanceof UnsupportedDocumentFormatError || e instanceof DocumentParseError) {
        return res.status(400).json({ ok: false, error: e.message, filename });
      }
      throw e;
    }
    if (!text.trim()) return res.status(400).json({ ok: false, error: "No readable text found in the file.", filename });

    const status = STATUSES.has(String(b.status)) ? b.status : undefined;
    const origin = ORIGINS.has(String(b.origin)) ? b.origin : undefined;
    const result = await importLegacyContract(user.organizationId, { filename, text, status, origin }, { id: user.id, type: "USER" });
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err), filename });
  }
}
