# Litigation & Notice Management for an Indian GC — research + feature roadmap

**Audience:** AEGIS / ONE Legal product. **Scope:** what the General Counsel of
a large, listed, **consumer-facing** Indian company needs to never lose a
notice, never miss a court date, stay on top of every matter, and hold external
law firms accountable against internal stakeholders — and the features AEGIS
should build to own this.

> Research note: the market scan below is grounded in current public sources
> (vendor pages, SEBI/LODR commentary, legal blogs). Vendor feature claims are
> positioning, not independent proof — treat accordingly. Sources at the end.

---

## 1. The GC's job-to-be-done

A listed consumer-company GC in India is not managing *a* case — they are
managing a **high-volume portfolio** across dozens of forums, where the failure
modes are brutal and personal:

1. **Miss a date → lose by default.** An ex-parte order, a dismissed appeal, a
   missed limitation period. Hearing dates change at short notice and cause
   lists publish the *evening before*, so manual tracking fails at scale.
2. **Miss an inbound notice → lose the window to respond.** A statutory /
   regulatory / legal notice with a hard reply-by date sits in a mailroom, an
   RPAD envelope, or a branch manager's inbox and surfaces too late.
3. **Can't see the portfolio → can't govern it.** No single view of "every live
   matter, its next date, its exposure, who owns it, which firm is on it."
4. **Can't hold the firm accountable → fly blind.** The in-house team learns the
   hearing outcome only when outside counsel calls. Single-point-of-failure.
5. **Can't disclose correctly → regulatory risk.** SEBI LODR Reg 30 requires
   timely disclosure of *material* litigation; the materiality (incl.
   aggregation of related small cases) must be tracked continuously.

The product promise AEGIS should make: **"Nothing with a deadline is ever
untracked, unassigned, or unseen — not a hearing, not a notice, not a filing."**

---

## 2. The India litigation landscape (what the portfolio actually looks like)

A consumer-facing listed entity's matter mix is dominated by **volume**
litigation, plus a tail of high-value / bet-the-company matters:

| Matter family | Forum(s) | Why it's high-volume for a consumer co |
|---|---|---|
| **Consumer complaints** | District / State / National Consumer Commissions (NCDRC) | Product/service complaints at scale |
| **Cheque bounce (S.138 NI Act)** | Magistrate courts | Dealer/distributor/payment disputes |
| **Labour & employment** | Labour Courts, Industrial Tribunals | Large workforce / contract labour |
| **Tax** | ITAT, GST Appellate, CESTAT, High Courts | Indirect-tax notices at every state |
| **Regulatory / competition** | SEBI/SAT, CCI, sectoral regulators | Listed + consumer-facing scrutiny |
| **Commercial / recovery** | Commercial Courts, DRT | Vendor, channel, lease disputes |
| **IBC / insolvency** | NCLT / NCLAT | Counterparty defaults; **S.61 appeal limitation is a trap** |
| **Writs / PIL** | High Courts, Supreme Court | Policy, pricing, advertising, environmental |
| **IP / advertising** | High Courts, ASCI | Brand, trademark, misleading-ad claims |
| **Criminal (vicarious)** | Magistrate / Sessions | Food safety, weights & measures, director liability |

**The data layer that makes tracking possible:**
- **CNR number** (Case Number Record) is the stable unique ID for a case across
  the **e-Courts** ecosystem; portfolio tracking should key off CNR, not party
  name (name-matching produces false hits, esp. at NCLT).
- **e-Courts** publishes **daily cause lists** for district courts; **NJDG**
  gives case status at High Courts and the Supreme Court; tribunals (NCLT, SAT,
  ITAT, etc.) each have their own portals/cause lists.
- Court data is available via **commercial APIs / aggregators** (the official
  portals + scrapers). Accuracy, refresh frequency, and forum coverage vary —
  this is a **buy-vs-build** decision, not a weekend scrape.

---

## 3. Inbound notice management (the mailroom-to-matter pipeline)

This is the half most litigation tools under-serve, and the sharpest deadline
risk for a consumer company. A "notice" arrives through many channels and each
carries a **hard, statutory reply-by clock**:

**Notice types to capture:**
- Court **summons / notice of a filed case** (you're now a defendant).
- **Legal / demand notices** (pre-litigation — e.g., a S.138 demand: 15-day pay
  window; a consumer notice; a contractual breach notice).
- **Regulatory / statutory notices** — SEBI, CCI, FSSAI, Legal Metrology,
  pollution boards, labour inspectors, sectoral regulators.
- **Tax notices** — income-tax (s.143/148 etc.), **GST** (state-by-state, high
  volume for a consumer co), customs.
- **Arbitration notices**, invocation letters, s.21 notices.

**The lifecycle AEGIS must own (this IS the intake front door):**
1. **Capture** — email/webhook, mailroom scan-and-upload, branch/RPAD intake,
   e-filing portals. OCR + AI extract: issuer, matter, forum, **reply-by date**,
   amount/exposure, which entity/plant/branch.
2. **Classify & deduplicate** — notice type, severity, business unit, is this
   *new* or linked to an existing matter?
3. **Deadline compute** — derive the response deadline from the notice type
   (statutory clocks: S.138 = 15 days; income-tax/GST per section; limitation
   per the Limitation Act). Surface it as a hard SLA.
4. **Route** — to the **internal stakeholder** (business owner / plant head /
   finance) *and* the **external counsel** on record, with the clock visible to
   both. No single inbox dependency.
5. **Respond & track** — draft reply (AI-assisted), approval ladder, dispatch,
   and record proof of response before the deadline.
6. **Escalate** — colour-coded countdown; auto-escalate as the deadline nears.
7. **Promote to litigation** — if the notice becomes a filed case, it spawns a
   tracked **Matter** with the CNR, carrying the full notice history forward.

> This is exactly the AEGIS intake→matter spine, specialised: **a notice is an
> intake ticket with a statutory SLA and a mandatory route to counsel.**

---

## 4. What's out there (market scan)

**India-focused litigation/legal-ops platforms** (consumer/corporate):
- **Provakil** — court-data integration across ~10k–19k forums, notice
  management, compliance calendars; positions for Indian enterprises.
- **Zelican** — CaseTracker syncs SC/HC/district/tribunals; legal-notice module
  with workflow; customised cause-list board.
- **Legistify, Lexplosion, Lawrbit (LMMS), MyKase (Manupatra), Legasis,
  Lexshastra, VakeelPro, Votum** — varying mixes of e-Courts/CNR sync, cause-list
  alerts, notice tracking, matter + spend.
- **eCourts/aggregator APIs** — Case Search, CNR Lookup, Case Status, Cause
  List, Orders, Hearing History as building blocks.

**Global Enterprise Legal Management (ELM)** — the enterprise bar for matter +
spend + outside-counsel:
- **LexisNexis CounselLink+**, **Mitratech TeamConnect** — matter management,
  e-billing, outside-counsel scorecards, security for internal/external
  contributors. **Gap: no native Indian court-data link, no India notice clocks.**

**The whitespace AEGIS can own:**
- Most India tools are **court-data sync + calendar**; most global ELMs are
  **matter + spend** with *no India court integration*. **Few do both well, and
  almost none unify inbound-notice intake + litigation + outside-counsel
  accountability + SEBI-materiality disclosure on one chain-sealed system.**
- AEGIS's differentiators already fit: **one brain** (intake↔matter↔counterparty
  on shared entities), **chain-sealed audit** (a defensible record of every
  date, notice, and decision), **conservative AI** (human-gated drafting), and
  **intake-as-front-door** (notices are just a high-SLA intake channel).

---

## 5. The India-listed compliance layer (don't skip this)

- **SEBI LODR Reg 30** — a listed entity must disclose **material** pending
  litigation/disputes/regulatory actions to the exchanges within tight windows,
  per a **board-approved materiality policy** (Reg 30(4)).
- **Aggregation ambiguity** — a single small case may be immaterial while the
  *group of related cases* crosses the threshold. The system must support
  **materiality scoring + aggregation across related matters** and flag when the
  portfolio crosses a disclosure trigger.
- **Litigation note for annual report / DRHP** — the GC must produce an
  accurate, current schedule of material litigation on demand.
- Implication: every matter needs **exposure value + materiality flags +
  related-matter grouping**, and the dashboard needs a **"disclosure radar."**

---

## 6. Feature list for AEGIS (prioritized)

Mapped to existing AEGIS modules where possible (intake, matter, legal-hold,
audit-chain, dashboard). **P0 = demo-critical / core promise; P1 = competitive
parity; P2 = differentiating / advanced.**

### A. Court-date & hearing management ("never miss a date")
- **P0** CNR-keyed matter records; import a case by CNR; one matter = one CNR.
- **P0** Daily **cause-list sync** + **hearing-date alerts** (push/email/SMS/
  WhatsApp), with the evening-before cause list reconciled against the portfolio.
- **P0** **Next-date** field on every matter + a portfolio **hearing calendar**
  (day/week view, filter by forum/city/owner/firm).
- **P0** **Limitation & deadline engine** — appeal/filing/limitation clocks tied
  to the *matter record* (not one person's calendar), with escalating alerts
  (e.g., IBC S.61, appeal windows, condonation risk).
- **P1** Auto-pull **orders/judgments** after each hearing; AI summary of the
  order + "what's the next action + by when."
- **P1** Adjournment/listing-change detection with re-alert.
- **P2** Predicted next-date / delay analytics per court.

### B. Inbound notice management ("never lose a notice")
- **P0** **Notice intake** channels: email/webhook, scan-and-upload (mailroom),
  branch/RPAD entry, e-filing/portal capture. (Extends the intake email channel.)
- **P0** **AI extraction** of issuer, type, forum, **reply-by date**, exposure,
  affected entity/branch — with human confirm (the extract-and-confirm pattern).
- **P0** **Statutory deadline compute** per notice type (S.138 15-day, tax/GST
  per section, Limitation Act) → hard SLA + countdown.
- **P0** **Mandatory dual routing**: internal stakeholder **and** external
  counsel, deadline visible to both; no single-inbox failure.
- **P1** **Response tracker** — draft reply (AI-assisted) → approval ladder →
  dispatch → proof-of-response recorded before the deadline.
- **P1** **Notice → matter promotion** when a notice becomes a filed case
  (carries history + CNR forward).
- **P2** Notice pattern analytics (which products/branches/regulators generate
  the most notices → root-cause for the business).

### C. Matter / case management (portfolio control)
- **P0** Single **portfolio view**: every live matter, next date, stage,
  exposure, owner, firm, forum, status — filter/segment any way.
- **P0** Matter record: parties, forum, CNR, stage, documents, timeline,
  exposure, reserves/provisioning flag, business unit.
- **P1** **Case strategy & stage workflow** (filed → evidence → arguments →
  judgment → appeal), tasks, and document/evidence vault.
- **P1** **Provisioning / exposure** tracking for finance (Ind AS 37 contingent
  liability inputs) + quarterly movement.
- **P2** Similar-matter / precedent surfacing (AEGIS already has the pattern).

### D. External counsel accountability ("hold the firm to it")
- **P0** **Firm ↔ internal-stakeholder mapping**: every matter has an assigned
  firm, a responsible partner, and the internal business owner — on record.
- **P0** **Counsel portal / updates**: firms post hearing outcomes, next dates,
  and uploads; the in-house team is not waiting for a phone call.
- **P1** **Outside-counsel scorecards**: responsiveness (did they report the
  date?), win/loss, cost per matter, SLA adherence, turnaround.
- **P1** **e-Billing + budget** per matter, invoice approval ladder (AEGIS Spend
  module), rate cards, accruals.
- **P2** Panel management (empanelment, conflicts, allocation rules by
  matter type/geography/value).

### E. Governance, disclosure & dashboards (the GC's cockpit)
- **P0** **GC dashboard**: upcoming hearings, notices due, limitation at-risk,
  matters by exposure, by business unit, by firm.
- **P0** **Disclosure radar (SEBI LODR Reg 30)**: materiality scoring + related-
  matter **aggregation**, flag when the portfolio crosses a disclosure trigger,
  one-click material-litigation schedule.
- **P1** **Board / audit-committee pack**: contingent-liability summary, top
  exposures, movement since last quarter, settlement pipeline.
- **P1** **Alert policy engine**: who gets alerted, when, how (role + severity +
  channel), with escalation ladders.
- **P2** Time-&-motion / coaching analytics (already built for intake) applied
  to litigation cycle times and firm performance.

### F. Platform (cross-cutting, mostly already in AEGIS)
- **P0** **Chain-sealed audit** of every date, notice, routing, and decision —
  the defensible "we did track it" record (AEGIS already has D11 audit chain).
- **P0** **RBAC + resource scoping** (business unit / entity / region).
- **P1** **Multi-entity / multi-location** (group companies, plants, states).
- **P1** **Document management** with retention + legal hold (AEGIS legal-hold).
- **P2** **Vernacular/OCR** for regional-language notices and scanned orders.

---

## 7. How AEGIS wins (the thesis)

1. **Inbound notice = intake with a statutory clock.** AEGIS already has the
   front door (intake), AI extract-and-confirm, SLA engine, routing rules, and
   approval ladders. Specialising them for notices (statutory deadline compute +
   mandatory counsel routing) is **extension, not rebuild**.
2. **One brain.** A notice → a matter → a counterparty → a spend budget → a
   board disclosure, all on shared entities. Incumbents silo court-sync from
   matter-from-spend-from-disclosure. AEGIS joins them.
3. **Defensible by construction.** The chain-sealed audit makes "every deadline
   was tracked and routed" provable — the GC's personal-liability shield.
4. **Conservative AI.** Drafting notice replies / order summaries is human-gated
   — exactly the governance a listed-co GC must stand behind.
5. **The hard dependency to plan for:** **court-data integration** (CNR, cause
   lists, status, orders across e-Courts/NJDG/tribunals) is the one piece AEGIS
   must **buy or partner** for (commercial aggregator API) rather than build —
   accuracy and forum coverage are the moat and the risk.

---

## 8. Suggested first slice (if we build this)

A credible demo spine, reusing the intake/matter machinery:
1. **Notice intake** (email/upload) → AI extract reply-by date → dual route
   (stakeholder + firm) → countdown + escalation. *(P0 B)*
2. **Matter by CNR** + a **hearing calendar** + limitation alerts, fed by a
   **mocked court-data adapter** behind a `CourtDataClient` interface (same
   pattern as the M365 mock→real factory) so the real aggregator swaps in later.
   *(P0 A/C)*
3. **GC dashboard** + **SEBI disclosure radar** with materiality + aggregation.
   *(P0 E)*
4. **Outside-counsel updates + scorecard**, e-billing via the Spend module.
   *(P1 D)*

---

## Sources
- [Lexshastra](https://lexshastra.in/), [VakeelPro](https://www.vakeelpro.com/), [Votum court litigation](https://www.thevotum.com/use-cases/court-litigation), [MyKase — best case management India](https://www.mykase.in/blog/best-legal-case-management-software-india), [eCourts API (aggregator)](https://ecourtsindia.com/api)
- [Provakil — litigation management](https://provakil.com/enterprise-legal-management/litigation-management), [Provakil case updates](https://provakil.com/legal-case-management/case-updates), [Zelican — legal case management](https://www.zelican.com/legal-case-management-software/)
- [Legistify — litigation tracking](https://legistify.com/blogs/litigation-tracking/), [Legitquest — case management for in-house counsel](https://www.legitquest.com/legal-guide/case-management-tool-for-in-house-counsel-streamlining-legal-operations-in-large-enterprises), [bharat.law — NCLAT/NCLT tracking](https://bharat.law/resources/nclat-nclt-matter-tracking-2026), [Lexplosion — litigation](https://lexplosion.in/products-services/litigation), [Lawrbit LMMS (PDF)](https://www.lawrbit.com/wp-content/uploads/2021/10/lmms-datasheet.pdf)
- [LexisNexis CounselLink+ matter management](https://www.lexisnexis.com/en-us/products/counsellink/matter-management.page), [Mitratech TeamConnect](https://mitratech.com/products/teamconnect/)
- SEBI LODR Reg 30 / material litigation: [Khaitan & Co summary](https://www.khaitanco.com/thought-leaderships/SEBI-enhances-disclosure-and-governance-requirements-of-listed-entities), [KPMG firstnotes (PDF)](https://assets.kpmg.com/content/dam/kpmg/in/pdf/2023/08/firstnotes-sebi-amends-disclosure-requirements-of-material-events-or-information.pdf), [SCC Online — operational challenges under LODR](https://www.scconline.com/blog/post/2024/01/17/operational-challenges-for-disclosures-under-revised-regime-of-sebi-lodr), [LKS — Reg 30 industry-standards note](https://www.lkslaw.com/insights/articles/industry-standards-note-on-regulation-30-of-sebi-lodr-clarification-of-disclosure-norms)
- S.138 NI Act deadlines: [ipleaders — S.138 NI Act](https://blog.ipleaders.in/section-138-of-negotiable-instruments-act-1881/), [legaldev — cheque bounce deadlines](https://legaldev.in/cheque-bounce.aspx)

_Vendor pages are product positioning, not independent verification. Confirm court-data source, refresh frequency, forum coverage, and security directly before relying on any specific claim._
