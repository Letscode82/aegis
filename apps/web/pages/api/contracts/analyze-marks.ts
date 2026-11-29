/**
 * POST /api/contracts/analyze-marks — parse a counterparty's tracked changes
 * and comments out of an uploaded .docx. Body { filename, dataBase64 }.
 * Returns the accept-all ("clean") and reject-all ("original") views plus the
 * structured list of their insertions/deletions/comments, so the reviewer can
 * see exactly what the other side changed before importing or reviewing.
 * Gated contracts:read_all. No persistence — pure analysis.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, assertUserCanDo, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { detectFormat, extractDocxRevisions, UnsupportedDocumentFormatError, DocumentParseError } from "@aegis/documents";

export const config = { api: { bodyParser: { sizeLimit: "30mb" } } };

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
    assertUserCanDo(user, Permission.ContractsReadAll);

    let format: string;
    try {
      format = detectFormat(filename, b.mimeType);
    } catch (e) {
      if (e instanceof UnsupportedDocumentFormatError) return res.status(400).json({ ok: false, error: e.message, filename });
      throw e;
    }
    if (format !== "docx") {
      return res.status(200).json({ ok: true, filename, format, hasMarks: false, revisions: [], comments: [], note: "Tracked changes & comments are only carried by Word (.docx) files." });
    }

    const buf = Buffer.from(dataBase64, "base64");
    let marks;
    try {
      marks = extractDocxRevisions(buf);
    } catch (e) {
      if (e instanceof DocumentParseError) return res.status(400).json({ ok: false, error: e.message, filename });
      throw e;
    }

    const insertions = marks.revisions.filter((r) => r.type === "insert").length;
    const deletions = marks.revisions.filter((r) => r.type === "delete").length;
    return res.status(200).json({
      ok: true,
      filename,
      format,
      hasMarks: marks.hasMarks,
      counts: { insertions, deletions, comments: marks.comments.length },
      revisions: marks.revisions,
      comments: marks.comments,
      clean: marks.clean,
      original: marks.original,
    });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err), filename });
  }
}
