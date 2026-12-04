/**
 * POST /api/intake/email-webhook
 *
 * Inbound email → IntakeTicket (Intake P4a, stub-first). Accepts a plain
 * JSON body so the channel is demoable with curl, with no Microsoft Graph
 * dependency:
 *
 *   curl -X POST http://localhost:5173/api/intake/email-webhook \
 *     -H 'content-type: application/json' \
 *     -d '{"from":"Dana Lee","fromEmail":"dana@acme.com",
 *          "subject":"NDA for Acme Robotics",
 *          "body":"We need a mutual NDA with Acme Robotics before the pilot."}'
 *
 * The ticket is classified + routed + audited synchronously; it appears
 * in the Triage Cockpit as AWAITING_TRIAGE and the client-side agents
 * draft a recommendation on first view (see modules/intake/src/email/
 * server.ts for the P4a boundary).
 *
 * Auth: this endpoint is intentionally NOT behind the Auth0 session gate
 * — a mail gateway has no session. It authenticates with the shared
 * secret AEGIS_EMAIL_WEBHOOK_SECRET in `x-aegis-webhook-secret` (or
 * `?secret=`), compared in constant time. It is **fail-closed in
 * production**: with no secret configured it returns 503 (never an open
 * ingest endpoint). In dev (no secret) it stays open for curl demos.
 * Idempotent on `messageId` — a redelivery resolves to the existing
 * ticket. The ticket is created by the SYSTEM actor on the chain-sealed
 * audit ledger.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { withRequestLog } from "@aegis/observability";
import {
  ingestInboundEmail,
  EmailIngestValidationError,
  checkWebhookAuth,
  createRateLimiter,
} from "@aegis/intake/email";
import { serverTriageRunner } from "@aegis/intake/agent-run";

// Runs an intake agent inline (can take ~a minute on the model) — long ceiling so the draft isn't cut off.
export const config = { maxDuration: 60 };


// Per-instance sliding-window limiter (resets on cold start). 60 inbound
// messages/min/IP is generous for a real mail gateway and caps abuse.
const limiter = createRateLimiter({ windowMs: 60_000, max: 60 });

function clientIp(req: NextApiRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.length) return (fwd.split(",")[0] ?? fwd).trim();
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.length) return real.trim();
  return "unknown";
}

async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const rl = limiter.check(clientIp(req));
  if (!rl.ok) {
    if (rl.retryAfterSec) res.setHeader("Retry-After", String(rl.retryAfterSec));
    return res.status(429).json({ ok: false, error: "Rate limit exceeded" });
  }

  const header = req.headers["x-aegis-webhook-secret"];
  const provided = Array.isArray(header) ? header[0] : header;
  const auth = checkWebhookAuth({
    configuredSecret: process.env.AEGIS_EMAIL_WEBHOOK_SECRET,
    provided: provided ?? (typeof req.query.secret === "string" ? req.query.secret : null),
    isProduction: process.env.NODE_ENV === "production",
  });
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.reason });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  try {
    const result = await ingestInboundEmail({
      from: typeof body.from === "string" ? body.from : undefined,
      fromEmail: typeof body.fromEmail === "string" ? body.fromEmail : undefined,
      subject: typeof body.subject === "string" ? body.subject : "",
      body: typeof body.body === "string" ? body.body : "",
      threadId: typeof body.threadId === "string" ? body.threadId : undefined,
      messageId: typeof body.messageId === "string" ? body.messageId : undefined,
      department: typeof body.department === "string" ? body.department : undefined,
      attachments: Array.isArray(body.attachments)
        ? (body.attachments as Array<Record<string, unknown>>)
            .map((a) => ({
              filename: typeof a?.filename === "string" ? a.filename : "",
              mimeType: typeof a?.mimeType === "string" ? a.mimeType : undefined,
              sizeBytes: typeof a?.sizeBytes === "number" ? a.sizeBytes : undefined,
            }))
            .filter((a) => a.filename)
        : undefined,
    }, { triage: serverTriageRunner });
    return res.status(201).json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof EmailIngestValidationError) {
      return res.status(400).json({ ok: false, error: err.message });
    }
    console.error("[/api/intake/email-webhook] failed:", err);
    return res.status(500).json({ ok: false, error: "Internal error" });
  }
}

// W4-5 — structured request log + slow-request flag + last-resort catch.
export default withRequestLog(handler, "/api/intake/email-webhook");
