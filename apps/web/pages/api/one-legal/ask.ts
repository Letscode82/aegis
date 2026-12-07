/**
 * POST /api/one-legal/ask — cited Q&A over the org's own documents (K1.3).
 *
 * The visible payoff of the K1 semantic layer: ONE Legal answers a question by
 * retrieving from @aegis/search (semantic when pgvector + a provider are
 * configured, keyword otherwise), grounding a Claude answer in those excerpts,
 * and returning the sources it drew on so every claim is traceable.
 *
 * Degrades at every layer so the console never stalls:
 *   - no retrieval hits    → answer generally (same posture as before K1.3),
 *                            sources: [], grounded: false
 *   - Claude unavailable   → deterministic extractive answer from the top
 *                            excerpts (grounded) or a friendly error (ungrounded)
 *
 * Server-side only (reads privileged text; the Anthropic key stays server-side).
 * Gated intake:create_ticket — same as the other ONE Legal console routes.
 */
import type { NextApiRequest, NextApiResponse } from "next";
import { Permission, AccessDeniedError } from "@aegis/auth";
import { getResolvedUser } from "@aegis/auth/server";
import { assertAndAudit } from "../../../lib/authz";
import { callClaude, enforceCitations } from "@aegis/ai";
import { ensureServerClaudeTransport } from "@aegis/ai/server";
import { semanticSearch } from "@aegis/search";
import { prisma } from "@aegis/db";
import { recordSpan } from "@aegis/observability";
import { getOrgSnapshot, looksOperational, operationalNav } from "../../../lib/one-legal/org-snapshot";
import { getEntityCrossLink, looksLikeEntityLookup } from "../../../lib/one-legal/entity-lookup";

const ENTITY_SYSTEM =
  "You are OneLegal, an in-house legal-operations assistant. Answer USING ONLY the ENTITY RECORD below — the counterparty and its " +
  "linked matters and contracts across the platform. Be specific and organize by module. If the record doesn't cover something " +
  "the question asks, say so rather than guessing. Never invent records. Keep it tight.";

const OPERATIONAL_SYSTEM =
  "You are OneLegal, an in-house legal-operations assistant. Answer the question USING ONLY the ORG SNAPSHOT below — live counts " +
  "and lists across the platform's modules (intake, matters, legal holds, contracts, spend, privacy). Be specific with the " +
  "numbers and cross-link across modules where the question asks. If a figure isn't in the snapshot, say it isn't available " +
  "rather than guessing. Never invent numbers. Keep it tight — a direct answer plus a short breakdown.";

const MAX_SOURCES = 6;

const GENERAL_SYSTEM =
  "You are OneLegal, an in-house legal-operations assistant for a corporate General Counsel team. " +
  "Answer the user's question concisely and practically — 2-4 short paragraphs or a tight bulleted list. " +
  "You help file and route legal requests (NDAs, contracts, legal holds, DSARs, vendor/sanctions checks, matters) " +
  "and can explain the platform and general legal-ops process. Do not give definitive legal advice; note when a " +
  "qualified lawyer should review. Never invent specific case facts, names, or numbers.";

const GROUNDED_SYSTEM =
  "You are OneLegal, an in-house legal-operations assistant for a corporate General Counsel team. " +
  "Answer the question USING ONLY the numbered context excerpts, which come from the organization's own documents. " +
  "Cite sources inline as [n] matching the excerpts you actually used. If the excerpts do not contain the answer, " +
  "say so plainly and suggest what to look for — do NOT invent facts, names, or numbers. " +
  "2-4 short paragraphs or a tight bulleted list. This is not definitive legal advice; note when a qualified lawyer should review.";

// Hybrid grounding (default for a plain question). The excerpts are retrieved
// by relevance but may only incidentally share a word with the question, so the
// model USES them where they genuinely support the answer (citing [n]) and
// otherwise answers from its own legal / legal-ops knowledge. Crucially it must
// NOT refuse or call the excerpts "unrelated" — a General Counsel asking "what's
// the SEBI LODR Reg 30 materiality threshold" wants the answer, grounded where
// the org's own policy covers it and general otherwise. The caller then keeps
// only the sources actually cited, so incidental matches never surface.
const HYBRID_SYSTEM =
  "You are OneLegal, an in-house legal-operations assistant for a corporate General Counsel team. " +
  "Answer the user's question directly, specifically, and practically. You are given numbered context excerpts " +
  "from the organization's own documents. Where an excerpt genuinely supports your answer, use it and cite inline as [n]. " +
  "Where the excerpts do not address the question, simply answer from your own legal and legal-operations knowledge — " +
  "briefly note it is general guidance to confirm against the company's own board-approved policies. " +
  "Do NOT cite excerpts that don't actually support a point, and do NOT tell the user the excerpts are unrelated or that you " +
  "lack information — give the best substantive answer you can. For a question about a law, regulation, or standard (e.g. SEBI " +
  "LODR, GDPR, Ind AS), state the actual rule and the relevant thresholds/timelines. Never invent specific facts, names, " +
  "numbers, or matters about THIS company. 2-5 short paragraphs or a tight bulleted list. " +
  "This is not definitive legal advice; note when a qualified lawyer should review.";

/** Map a Document's ownerType to the console's module view for "open source". */
function navigateForOwner(ownerType: string | null): string | null {
  switch ((ownerType || "").toUpperCase()) {
    case "INTAKE":
      return "intake";
    case "MATTER":
      return "matters";
    case "CONTRACT":
      return "contracts";
    default:
      return null;
  }
}

// Give the model call room past Vercel's short default function limit (same
// reason as the skill-review route; the callClaude timeout still aborts first).
export const config = { maxDuration: 60 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }
  const user = await getResolvedUser(req, res);
  if (!user) return res.status(401).json({ ok: false, error: "Not authenticated" });

  try {
    await assertAndAudit(user, Permission.IntakeCreateTicket, { route: "one-legal.ask" });
    const t0 = Date.now();
    const question = String((req.body || {}).text || "").trim();
    if (question.length < 3) return res.status(400).json({ ok: false, error: "Ask a question in a few words." });
    const activeDocumentId = String((req.body || {}).documentId || "").trim();

    // Conversation so far (the console sends it so a follow-up is answered in
    // context — e.g. "what are the two findings" after a deep review). Bounded
    // defensively: at most 12 turns, each clipped, total capped, roles coerced.
    const rawConvo = Array.isArray((req.body || {}).conversation) ? (req.body as { conversation: unknown[] }).conversation : [];
    const convoTurns = rawConvo
      .slice(-12)
      .map((m) => {
        const role = (m as { role?: unknown })?.role === "assistant" ? "Assistant" : "User";
        const text = String((m as { text?: unknown })?.text || "").trim().slice(0, 3000);
        return text ? `${role}: ${text}` : "";
      })
      .filter(Boolean);
    const convoBlock = convoTurns.length ? `Conversation so far:\n${convoTurns.join("\n\n").slice(0, 9000)}\n\n` : "";

    // 0) Active-document follow-up. When the console passes the id of the
    // document the conversation is centred on (the user just uploaded /
    // analysed / deep-reviewed it), ground the answer on its WHOLE extracted
    // text. This is the correct context for "what are the two findings"-style
    // follow-ups — far better than the keyword path, which returns a ~320-char
    // excerpt per Document row and fans a re-uploaded file out into several
    // near-identical preamble snippets. Bounded so a huge contract still fits
    // the model window; degrades to the normal retrieval path on any miss.
    if (activeDocumentId) {
      const doc = await prisma.document.findFirst({
        where: { id: activeDocumentId, organizationId: user.organizationId },
        select: { id: true, name: true, ownerType: true, ownerId: true, extractedText: true },
      });
      const fullText = (doc?.extractedText || "").trim();
      if (doc && fullText) {
        const MAX_DOC_CHARS = 16000;
        const bounded = fullText.length > MAX_DOC_CHARS ? fullText.slice(0, MAX_DOC_CHARS) + "\n\n…[document truncated for length]…" : fullText;
        const source = {
          n: 1,
          documentId: doc.id,
          name: doc.name || "Document",
          ownerType: String(doc.ownerType),
          ownerId: doc.ownerId,
          snippet: fullText.slice(0, 500).trim(),
          score: 1,
          retrieval: "active-document",
          navigate: navigateForOwner(String(doc.ownerType)),
        };
        let answer = "";
        let degraded = false;
        try {
          ensureServerClaudeTransport();
          answer = ((await callClaude(`${convoBlock}Question: ${question}\n\nContext:\n[1] ${doc.name}\n${bounded}`, { system: GROUNDED_SYSTEM, maxTokens: 1500, timeout: 40000 })) || "").trim();
          if (!answer) throw new Error("empty response from model");
        } catch (e) {
          degraded = true;
          answer =
            `From "${doc.name}":\n\n` +
            fullText.slice(0, 600).trim() +
            (fullText.length > 600 ? "…" : "") +
            "\n\n(AI summarization is offline; showing the opening of the document. A qualified lawyer should review.)";
          console.error("[one-legal:ask] active-document answer failed:", (e as { status?: number })?.status ?? "", (e as Error)?.message || e);
        }
        recordSpan("one_legal.ask", Date.now() - t0, { mode: "active-document", degraded, docChars: fullText.length });
        return res.status(200).json({ ok: true, answer, grounded: true, degraded, sources: [source], mode: "active-document" });
      }
      // No such document (or no extracted text) → fall through to normal paths.
    }

    // K3 — entity cross-linking: "everything about <counterparty>", "contracts
    // with <company>". Answer from the resolved counterparty's linked records
    // across modules. Only fires when a named entity actually resolves.
    if (looksLikeEntityLookup(question)) {
      const entity = await getEntityCrossLink(user, question);
      if (entity) {
        let answer = "";
        let degraded = false;
        try {
          ensureServerClaudeTransport();
          answer = ((await callClaude(`Question: ${question}\n\nENTITY RECORD:\n${entity.text}`, { system: ENTITY_SYSTEM, maxTokens: 600, timeout: 20000 })) || "").trim();
          if (!answer) throw new Error("empty");
        } catch {
          degraded = true;
          answer = `Here's what's linked to ${entity.matched}:\n\n${entity.text}`;
        }
        recordSpan("one_legal.ask", Date.now() - t0, { mode: "entity", degraded });
        return res.status(200).json({ ok: true, answer, grounded: true, degraded, sources: [], mode: "entity", nav: entity.nav });
      }
      // No entity resolved → fall through to operational / document paths.
    }

    // K2 — operational / cross-module questions ("how many intake tickets?",
    // "which matters have legal holds?", "what contracts are open?") answer from
    // live module figures, not documents. Build a permission-scoped snapshot and
    // ground Claude in it; degrade to returning the snapshot digest itself.
    if (looksOperational(question)) {
      const snap = await getOrgSnapshot(user);
      if (snap.text) {
        let answer = "";
        let degraded = false;
        try {
          ensureServerClaudeTransport();
          answer = ((await callClaude(`Question: ${question}\n\nORG SNAPSHOT:\n${snap.text}`, { system: OPERATIONAL_SYSTEM, maxTokens: 600, timeout: 20000 })) || "").trim();
          if (!answer) throw new Error("empty");
        } catch {
          degraded = true;
          answer = `Here are the current figures across your modules:\n\n${snap.text}`;
        }
        recordSpan("one_legal.ask", Date.now() - t0, { mode: "operational", sections: snap.sections.length, degraded });
        return res.status(200).json({ ok: true, answer, grounded: true, degraded, sources: [], mode: "operational", nav: operationalNav(question) });
      }
      // No readable sections for this user → fall through to the document path.
    }

    // 1) Retrieve (semantic when available, else keyword — never throws to the caller).
    let hits: Array<{ ownerType: string; ownerId: string; documentId: string | null; content: string; score: number; source: string }> = [];
    try {
      hits = await semanticSearch({ organizationId: user.organizationId, query: question, ownerTypes: ["DOCUMENT"], limit: MAX_SOURCES * 2 });
    } catch {
      hits = [];
    }

    // 2) Resolve document metadata for citations.
    const docIds = Array.from(new Set(hits.map((h) => h.documentId).filter((v): v is string => !!v)));
    const docs = docIds.length
      ? await prisma.document.findMany({
          where: { id: { in: docIds }, organizationId: user.organizationId },
          select: { id: true, name: true, ownerType: true, ownerId: true },
        })
      : [];
    const docMap = new Map(docs.map((d) => [d.id, d]));

    // Dedupe to one candidate source per document, best-scoring hit first. These
    // are only *candidates*: after the model answers we keep the ones it actually
    // cited (see below), so a doc that merely shares a word with the question
    // never shows up as a "source".
    const candidates: Array<{ n: number; documentId: string | null; name: string; ownerType: string; ownerId: string; snippet: string; score: number; retrieval: string; navigate: string | null }> = [];
    const seen = new Set<string>();
    for (const h of hits) {
      const key = h.documentId || `${h.ownerType}:${h.ownerId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const meta = h.documentId ? docMap.get(h.documentId) : undefined;
      const ownerType = meta?.ownerType != null ? String(meta.ownerType) : h.ownerType;
      // Skip CONSOLE scratch uploads (files dropped into the console for one-off
      // analysis, not attached to a matter/contract). A general question should
      // ground on real org documents, never on a scratch upload that merely
      // shares a keyword — the "ask about THIS document" path (activeDocumentId,
      // handled above) and "Research across your documents" still reach them.
      if (ownerType.toUpperCase() === "CONSOLE") continue;
      candidates.push({
        n: candidates.length + 1,
        documentId: h.documentId,
        name: meta?.name || (h.content.slice(0, 60).trim() || "Document"),
        ownerType,
        ownerId: meta?.ownerId || h.ownerId,
        snippet: h.content.slice(0, 500).trim(),
        score: Math.round((h.score || 0) * 1000) / 1000,
        retrieval: h.source,
        navigate: navigateForOwner(ownerType),
      });
      if (candidates.length >= MAX_SOURCES) break;
    }
    const hadCandidates = candidates.length > 0;

    // 3) Compose the answer. Hybrid: when we have candidate excerpts, let the
    // model use+cite the ones that genuinely help and otherwise answer from
    // general knowledge (HYBRID_SYSTEM) — never refuse because the org's docs
    // don't happen to cover a statute. With no candidates at all, pure general.
    let answer = "";
    let degraded = false;
    let sources = candidates;
    let grounded = false;
    let citations: { cited: number[]; dropped: number; warnings: string[] } | undefined;
    try {
      ensureServerClaudeTransport();
      if (hadCandidates) {
        const context = candidates.map((s) => `[${s.n}] ${s.name}\n${s.snippet}`).join("\n\n");
        answer = ((await callClaude(`${convoBlock}Question: ${question}\n\nContext:\n${context}`, { system: HYBRID_SYSTEM, maxTokens: 900, timeout: 30000 })) || "").trim();
      } else {
        answer = ((await callClaude(`${convoBlock}Question: ${question}`, { system: GENERAL_SYSTEM, maxTokens: 900, timeout: 30000 })) || "").trim();
      }
      if (!answer) throw new Error("empty response from model");
    } catch (e) {
      if (hadCandidates) {
        // Deterministic extractive fallback so an answer still lands.
        degraded = true;
        grounded = true;
        sources = candidates.slice(0, 3);
        answer =
          "Based on your documents:\n\n" +
          sources
            .map((s) => `• ${s.name} [${s.n}]: ${s.snippet.slice(0, 220)}${s.snippet.length > 220 ? "…" : ""}`)
            .join("\n\n") +
          "\n\n(AI summarization is offline; showing the most relevant excerpts. A qualified lawyer should review.)";
      } else {
        return res.status(200).json({ ok: true, answer: "", grounded: false, sources: [], error: String((e as Error).message || e) });
      }
    }

    // C-13 — keep only the sources the answer actually cited. If it cited none,
    // it answered from general knowledge: present a clean general answer (no
    // stray "sources", no "untraceable" warning), not a failed grounded one.
    if (hadCandidates && !degraded) {
      const checked = enforceCitations(answer, candidates);
      answer = checked.text;
      const citedSet = new Set(checked.citedIndices);
      const cited = candidates.filter((s) => citedSet.has(s.n));
      if (cited.length > 0) {
        sources = cited;
        grounded = true;
        // Drop the "no-citations" flag — answering from general knowledge is
        // intentional here, not an untraceable failure.
        citations = { cited: checked.citedIndices, dropped: checked.droppedCitations, warnings: checked.warnings.filter((w) => w !== "no-citations") };
      } else {
        sources = [];
        grounded = false;
        citations = undefined;
      }
    }

    recordSpan("one_legal.ask", Date.now() - t0, {
      grounded,
      sources: sources.length,
      degraded,
      hadCandidates,
      citationsDropped: citations?.dropped ?? 0,
      citationWarnings: citations?.warnings.join(",") || "",
    });
    return res.status(200).json({ ok: true, answer, grounded, degraded, sources, citations, mode: hadCandidates ? (grounded ? "grounded" : "general-hybrid") : "general" });
  } catch (err) {
    if (err instanceof AccessDeniedError) return res.status(403).json({ ok: false, error: err.decision.message });
    return res.status(400).json({ ok: false, error: String((err as Error).message || err) });
  }
}
