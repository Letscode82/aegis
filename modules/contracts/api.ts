/**
 * @aegis/contracts — Contract Lifecycle Management (CLM).
 *
 * PUBLIC SURFACE. The only file other modules and the app may import
 * from. Internal read/mutation services and UI live under `src/internal`
 * / `src/ui` and are private (module-isolation rule).
 *
 * Scope (one of the 11 locked modules — see docs/contracts-module-plan.md):
 * the system of record for contracts. Firm/counterparty = `Counterparty`,
 * signatories = `Person`, the paper = `Document`, commitments = the SHARED
 * `Obligation` entity (sourceType = CONTRACT), approval flow = the reused
 * workflow ladder. Never a `ContractParty` table.
 *
 * CTR-1 ships the repository (reads), obligation management, and clause
 * persistence — all chain-sealed. CTR-2 wires the intake CLM ladder to
 * spawn a Contract and runs the shared contract agent to extract clauses
 * + obligations, feeding Company Brain.
 */
// Live contract approval ladder (CTR-8) — drives the shared @aegis/workflow
// governance ladder (request-driven: NDA fast-track vs the full
// `clm_contract_approval` ladder) and gates IN_REVIEW → APPROVED.
export {
  submitContractForApproval,
  getContractApprovalState,
  actOnContractApproval,
  runContractApprovalAgent,
  selectApprovalLadder,
  DEFAULT_CONTRACT_LADDER,
  type ContractApprovalStateDTO,
  type ApprovalStepDTO,
  type ApprovalStepFindingsDTO,
  type ContractApprovalActor,
  type LadderSelection,
} from "./src/internal/approval";

// Configurable approval routing (redesign PR 5) — admin-set rules mapping a
// contract condition (type / perspective / value range) to the ladder to run.
export {
  listContractRoutingRules,
  createContractRoutingRule,
  updateContractRoutingRule,
  deleteContractRoutingRule,
  setContractRoutingRuleEnabled,
  matchContractRoutingRule,
  ruleMatchesContract,
  ContractRoutingRuleNotFoundError,
  ContractRoutingRuleValidationError,
  type ContractRoutingRuleDTO,
  type ContractRoutingRuleInput,
  type ContractMatchInput,
} from "./src/internal/routing-rules";

// Deterministic clause-derived contract risk score (Phase 3c).
export {
  scoreContractClauses,
  bandForScore,
  type ClauseRiskScore,
  type RiskScoreDriver,
  type RiskBand,
} from "./src/internal/risk-score";

// Renewals command center (Obligations & Renewals, Phase 1) — auto-renewal-trap
// prevention: the renewal pipeline, the GC's explicit decision, notice
// tracking, and the auto-created notice-obligation sweep.
export {
  getRenewalPipeline,
  recordRenewalDecision,
  markRenewalNoticeSent,
  ensureRenewalNoticeObligations,
  classifyRenewalUrgency,
  inferRenewalTermMonths,
  RENEWAL_URGENCY_RANK,
  type RenewalPipeline,
  type RenewalPipelineRow,
  type RenewalUrgency,
  type RenewalUrgencyInput,
  type RenewalUrgencyResult,
  type RecordRenewalDecisionInput,
  type EnsureNoticeObligationsResult,
} from "./src/internal/renewals";

// Recurrence math for recurring obligations (Phase 1) — the next-cycle
// computation the obligation completion path uses.
export {
  nextOccurrence,
  parseRecurrence,
  recurrenceLabel,
  type ParsedRecurrence,
  type RecurrenceFreq,
} from "./src/internal/recurrence";

// Key-dates calendar + ICS export (Obligations & Renewals, Phase 2).
export {
  getKeyDates,
  buildKeyDatesICS,
  escapeICSText,
  type KeyDate,
  type KeyDateKind,
  type KeyDateSeverity,
  type KeyDatesResult,
} from "./src/internal/key-dates";

// Contract Word (.docx) generation (CTR-11) — a real downloadable document.
// Plus the version-redline export (CLM Stage 3) — a tracked-changes .docx.
export { generateContractDocx, generateContractRedlineDocx, generateReviewRedlineDocx } from "./src/internal/document";

// Third-party paper review workflow (CTR-12) — intake inbound counterparty
// paper straight into the governance review + signing ladder.
export {
  reviewThirdPartyContract,
  type ReviewThirdPartyInput,
  type ReviewThirdPartyResult,
} from "./src/internal/third-party";

// Graded redline on their paper (PR C — the flagship). Grade each clause
// against the Playbook (Standard/Fallback/Escalate/MISSING), draft our-position
// replacement/insertion language, persist findings + the three-field gap card,
// gate each on a PENDING AgentDecision, and apply accepted findings into a new
// chain-sealed version. Pure grading core is unit-tested.
export {
  // pure core
  buildReviewFindings,
  buildDeltaReviewFindings,
  summarizeFindings,
  // DB service
  startContractReview,
  getContractReview,
  listContractReviews,
  decideFinding,
  applyContractReview,
  type BuiltFinding,
  type ReviewSummary,
  type ReviewClauseInput,
  type BaselineClauseInput,
  type ReviewFindingDTO,
  type ContractReviewDTO,
  type ReviewGradeT,
  type EditKindT,
  type DecisionT,
} from "./src/internal/review";

// Contract execution guide (CTR-17) — a live "what to do next to execute" checklist.
export {
  getContractGuide,
  type ContractGuide,
  type GuideStep,
  type GuideStepState,
} from "./src/internal/contract-guide";

// Native e-signature (CTR-15) — tokenised signing links, real signing ceremony,
// content-hash-bound signatures, auto-execute on completion.
export {
  requestSignature,
  resolveSignatureRequest,
  submitSignature,
  declineSignature,
  listSignatureRequests,
  revokeSignatureRequest,
  type SignatureRequestInput,
  type SignatureRequestDTO,
  type MintedSignatureRequest,
  type SigningContext,
} from "./src/internal/signature-request";

// Certificate of Completion (CLM Phase 5e) — court-grade execution evidence
// assembled deterministically from the native signing ceremony + the sealed
// audit chain. Read-only; no external provider.
export {
  getSigningCertificateService,
  buildSigningCertificate,
  renderSigningCertificateText,
  SIGNING_CERTIFICATE_SCHEMA,
  type SigningCertificate,
  type CertificateSigner,
} from "./src/internal/signing-certificate";

// AI contract drafting (CTR-14) — draft a full contract from a plain-language
// brief; degrades to a deterministic skeleton offline.
export {
  draftContractWithAI,
  draftFromPrecedent,
  type AiDraftInput,
  type AiDraftResult,
  type DraftFromPrecedentInput,
  type DraftFromPrecedentResult,
} from "./src/internal/ai-draft";

// AI clause redline (C-1) — the Word add-in's brain: rewrite a clause per a
// plain-language instruction and return word-level track-changes segments.
export {
  redlineClause,
  RedlineValidationError,
  type RedlineClauseInput,
  type RedlineResult,
  type RedlineRunner,
} from "./src/internal/redline";

// Word add-in surface (PR E) — the stateless API an Office.js task pane calls
// to bring Review + Negotiate into Word: grade selected document text against
// the playbook and redline one clause per instruction. Wraps existing
// services; pure composition (buildAddinReview) is unit-tested.
export {
  buildAddinReview,
  reviewDocumentForAddin,
  redlineForAddin,
  type AddinReview,
  type AddinReviewItem,
} from "./src/internal/addin";

// Third-party review assessment (CTR-13) — "what to sign / which clauses are we
// not comfortable with", deterministic baseline + robust AI deep read.
export {
  assessContractDeterministic,
  assessContractWithAI,
  type ContractAssessmentDTO,
  type AssessmentIssue,
  type AssessmentVerdict,
  type ClausePosition,
} from "./src/internal/assessment";

// Contract collaboration / comments (CTR-10) — threaded business ↔ legal
// (INTERNAL) and internal ↔ counterparty (SHARED) discussion.
export {
  addContractComment,
  addExternalContractComment,
  listContractComments,
  setContractCommentResolved,
  type ContractCommentDTO,
  type CommentVisibility,
  type CommentAudience,
  type AddCommentInput,
} from "./src/internal/comments";

// Contract amendments (CTR-9b) — the sanctioned path to change locked terms.
export {
  openContractAmendment,
  ContractNotAmendableError,
  AMENDABLE_STATUSES,
} from "./src/internal/amendments";

// Proactive digest (Phase 3) — one push-ready summary of the week's actions.
export {
  getContractDigest,
  summarizeDigest,
  type ContractDigest,
  type DigestCounts,
  type DigestItem,
} from "./src/internal/digest";

// Contract integrity / tamper-evidence (CTR-9) — executed-contract lock +
// terms fingerprint + portfolio integrity monitor.
export {
  computeContractTermsHash,
  contractTermsCanonical,
  checkContractIntegrity,
  getContractIntegrityReport,
  sealContractTerms,
  ContractLockedError,
  MATERIAL_TERM_FIELDS,
  LOCKED_STATUSES,
  type ContractTermsInput,
  type IntegrityStatus,
  type ContractIntegrityResult,
  type ContractIntegrityReport,
  type ContractIntegrityReportRow,
} from "./src/internal/integrity";

export {
  getContractsOverview,
  getContractDetail,
  listObligations,
  listDataProcessingAgreements,
  listCounterpartiesForPicker,
  type CounterpartyOption,
  type ContractsOverview,
  type ContractSummary,
  type ContractDetail,
  type ContractClauseDTO,
  type ContractObligationDTO,
  type ObligationRow,
  type ObligationQueue,
  type ObligationFilter,
  type DpaSummary,
} from "./src/internal/reads";

// Contract portfolio analytics (Phase 10) — read-only aggregation surface for
// the GC analytics dashboard. Pure aggregators + one scalar-read service.
export {
  getContractAnalyticsService,
  assembleContractAnalytics,
  type ContractAnalytics,
  type PortfolioTotals,
  type DistributionBucket,
  type CycleTimeStats,
  type ValueAtRisk,
  type RenewalForecast,
  type RenewalBucket,
  type ObligationCompliance,
  type ClauseDeviationStat,
  type CounterpartyConcentration,
} from "./src/internal/analytics";

// Obligation lifecycle state machine (Phase 2) — the guard + allowed
// transitions the obligation routes and dashboard use.
export {
  canTransitionObligation,
  assertObligationTransition,
  allowedObligationTransitions,
  IllegalObligationTransitionError,
} from "./src/internal/obligation-state-machine";

// Obligation reminder / escalation engine (Phase 2c) — the pg-boss-ready
// overdue → BREACHED sweep + its escalation-tier helper. C-9 adds the
// proactive upcoming-due reminder pass (paired with the breach sweep).
export {
  evaluateObligationBreaches,
  escalationTierForOverdue,
  remindUpcomingObligations,
  DEFAULT_REMINDER_WINDOW_DAYS,
  type ObligationBreachResult,
  type EscalationTier,
  type ObligationReminderResult,
} from "./src/internal/obligation-jobs";

// Post-signature obligation finalization + owner assignment (C-9) — on
// execution, reconcile the obligation ledger to the executed terms and assign
// each commitment an owner (the matter lead). Deterministic, chain-sealed.
export {
  finalizeContractObligations,
  resolveContractObligationOwner,
  normalizeObligationDescription,
  selectNewObligations,
  type FinalizeObligationsResult,
} from "./src/internal/obligation-finalize";

export {
  getContractAlerts,
  type ContractAlerts,
  type ContractAlert,
  type AlertKind,
  type AlertSeverity,
} from "./src/internal/alerts";

// Scheduled worker (CTR-20) — cron entry points that sweep / digest across
// every org. Behind /api/cron/*; pg-boss-ready.
export {
  runContractSweepsForOrg,
  runAllOrgContractSweeps,
  runContractDigestForOrg,
  runAllOrgContractDigests,
  runAllOrgObligationReminders,
  resolveDigestRecipients,
  parseDigestRecipients,
  mergeRecipients,
  DIGEST_ROLE_NAMES,
  type OrgSweepResult,
  type OrgDigestResult,
  type OrgReminderResult,
  type AllOrgResult,
} from "./src/internal/worker";

export {
  listClauseLibrary,
  getClauseLibraryByType,
  getContractPlaybookText,
  upsertClauseLibraryEntry,
  deleteClauseLibraryEntry,
  type ClauseLibraryEntryDTO,
  type UpsertClauseLibraryInput,
} from "./src/internal/clause-library";

// Structured contract Playbook (PR B) — typed, versioned Preferred / Fallback
// / Walk-away positions. The gradeable position store (replaces free-form
// clause-library dataJson for grading); seeds Create defaults + powers Review
// grading + Negotiate counters. generate-from-precedent is human-gated via
// AgentDecision. Pure grading helpers are unit-tested.
export {
  // pure helpers
  gradeClauseAgainstRule,
  proposeRulesFromClauses,
  textSimilarity,
  tokenize,
  containsRequiredLanguage,
  STANDARD_THRESHOLD,
  FALLBACK_THRESHOLD,
  // CRUD + lifecycle
  listPlaybooks,
  getPlaybook,
  getPlaybookForContract,
  createPlaybook,
  upsertPlaybookRule,
  deletePlaybookRule,
  publishPlaybook,
  ensureDefaultPlaybook,
  // generate-from-precedent (human-gated)
  generatePlaybookFromPrecedent,
  listGeneratedRuleDecisions,
  resolveGeneratedRule,
  type ClauseGrade,
  type GradeResult,
  type PlaybookRuleDTO,
  type ContractPlaybookDTO,
  type ProposedRule,
  type PrecedentRef,
  type CreatePlaybookInput,
  type UpsertPlaybookRuleInput,
  type GeneratedRuleDecisionDTO,
} from "./src/internal/playbook";

export {
  listTemplates,
  getTemplateByKey,
  getDefaultTemplateForKind,
  upsertTemplate,
  deleteTemplate,
  type TemplateDTO,
  type UpsertTemplateInput,
} from "./src/internal/templates";

export {
  seedSampleTemplates,
  SAMPLE_CONTRACT_TEMPLATES,
  type SampleTemplateSpec,
} from "./src/internal/sample-templates";

export {
  buildTemplateSkeleton,
  type TemplateSkeletonInput,
} from "./src/internal/template-skeleton";

export {
  snapshotContractVersion,
  listContractVersions,
  diffContractVersions,
  diffClauseSets,
  diffCounts,
  applyVersionRedlineReview,
  type ContractVersionSummary,
  type ContractVersionDetail,
  type ContractDiff,
  type ClauseChange,
  type SnapshotClause,
  type ApplyRedlineReviewResult,
} from "./src/internal/versions";

// Governed redline review (CLM Stage 2) — inline accept/reject over a version
// diff, resolved into a merged clause set. Pure model; safe for UI + server.
export {
  groupSegments,
  buildRedline,
  applyRedline,
  countChanges,
  resolveRedlineReview,
  type RedlineOp,
  type RedlineDecision,
  type ClauseReviewDecision,
  type RedlineReviewDecisions,
  type ReviewClause,
} from "./src/internal/redline-review";

// Word-level track-changes diff (CTR-16) — intra-clause insertions/deletions.
export {
  diffWords,
  wordDiffStats,
  type WordDiffSegment,
  type WordDiffType,
} from "./src/internal/word-diff";

// Contract editing (Phase 5c) — metadata patch + scope/draft body editor.
export {
  updateContract,
  updateContractDraft,
  type UpdateContractInput,
  type UpdateDraftResult,
} from "./src/internal/edit";

// Execution & signatures (Phase 5d) — record signatures; both sides + APPROVED
// auto-executes.
export {
  getContractSignatures,
  recordSignature,
  removeSignature,
  type SignatureState,
  type SignatureDTO,
  type RecordSignatureInput,
} from "./src/internal/signatures";

export {
  createContract,
  transitionContractStatus,
  updateContractStatus,
  addClause,
  createObligation,
  updateObligationStatus,
  updateObligationDetails,
  deleteObligation,
  completeObligation,
  type CreateContractInput,
  type CreateClauseInput,
  type CreateObligationInput,
  type UpdateObligationDetailsInput,
} from "./src/internal/service";

// CLM lifecycle state machine (Phase 1) — the guard + allowed-transitions
// helper the routes and UI use.
export {
  canTransitionContract,
  assertContractTransition,
  allowedContractTransitions,
  IllegalContractTransitionError,
} from "./src/internal/contract-state-machine";

export {
  extractContractKnowledge,
  type ExtractedKnowledge,
  type ExtractedClause,
  type ExtractedObligation,
} from "./src/internal/extract";

export {
  spawnContractFromIntake,
  extractAndPersistContractKnowledge,
  type SpawnContractFromIntakeInput,
  type SpawnContractResult,
  type ContractExtractionResult,
} from "./src/internal/intake-spawn";

// Contract authoring — draft-from-template (Phase 4a). The originate-inside-
// Contracts entry point, parallel to intake-spawn.
export {
  authorContractFromTemplate,
  renderTemplateBody,
  type AuthorContractInput,
  type AuthorContractResult,
} from "./src/internal/author";

// Bulk legacy contract import + auto-abstraction (CLM onboarding).
export {
  importLegacyContract,
  abstractContractMetadata,
  type AbstractedContractMeta,
  type ImportContractInput,
  type ImportContractResult,
} from "./src/internal/import";

// Template placeholder helpers (guided fill) — pure, also used by the author UI.
export {
  extractTemplatePlaceholders,
  humanizePlaceholder,
  inferTemplateFieldSpec,
  inferTemplateFields,
  resolveTemplateFields,
  isTemplateFieldVisible,
  AUTO_FILLED_PLACEHOLDERS,
  CURRENCY_OPTIONS,
  type TemplateFieldType,
  type TemplateFieldSpec,
  type TemplateFieldDef,
  type TemplateFieldShowIf,
  type ResolvedTemplateField,
} from "./src/internal/template-vars";

// Dynamic clause insertion (C-7) — assemble a draft body from a template +
// the org clause library ({{clause:CODE}} markers + author-selected clauses).
// Pure; the authored body flows through the same extract path.
export {
  assembleContractBody,
  type ClauseVariant,
  type ClauseSelection,
  type InsertedClause,
  type LibraryClause,
  type AssembleResult,
} from "./src/internal/clause-insertion";

// Turn-based negotiation (Phase 4b). Applying a counterparty turn re-extracts
// the draft into a new COUNTERPARTY version; turns derive from that history.
export {
  getNegotiationState,
  applyCounterpartyTurn,
  type NegotiationState,
  type NegotiationTurnSummary,
  type ApplyTurnResult,
} from "./src/internal/negotiation";

// Negotiation intelligence (C-8) — deterministic playbook posture (accept /
// counter-with-fallback / escalate) across every clause + a redline summary of
// the latest revision. Reads the clause library + version diff; no AI, no new
// persistence.
export {
  getNegotiationIntelligence,
  classifyPlaybookStatus,
  recommendationFor,
  buildPosition,
  summarizeRedlineChange,
  redlineHeadline,
  type NegotiationIntelligence,
  type PlaybookPosition,
  type PlaybookStatus,
  type RedlineItem,
  type NegotiationRedline,
  type CurrentClause,
} from "./src/internal/negotiation-intelligence";

// Playbook-driven Negotiate (PR D) — per-clause counters off the preferred →
// fallback → walk-away ladder, trajectory across counterparty turns (toward /
// away / stalled), and advisory human-gated flags for stalled contested
// clauses. Deterministic; pure core unit-tested.
export {
  // pure core
  positionLadder,
  buildCounterProposal,
  describeMovement,
  movedHeadline,
  // DB service
  getNegotiationPlan,
  resolveNegotiationFlag,
  type NegotiationPlan,
  type CounterProposal,
  type CounterAction,
  type LadderRung,
  type ClauseMovement,
  type MovementDir,
  type NegotiationFlagDTO,
} from "./src/internal/negotiate";

// Human-owned clause editing (Phase 6c) — add / edit / delete clauses by hand.
export {
  addClauseManual,
  updateClause,
  deleteClause,
  type ManualClauseInput,
  type UpdateClauseInput,
} from "./src/internal/clause-edit";

// AI clause remediation (Phase 5b) — suggest a fix for a deviating clause
// from playbook + agreeable precedent + AI, human-gated via AgentDecision.
export {
  suggestClauseRemediation,
  resolveClauseRemediation,
  getClauseRemediation,
  buildRemediationPrompt,
  type ClauseRemediationDTO,
  type RemediationOption,
  type RemediationBasis,
  type RemediationStatus,
} from "./src/internal/clause-remediation";

// Live re-extraction on amendment (Phase 3a) — re-runs the deterministic
// extractor over amended text, replaces the clause set, and snapshots a new
// EXTRACTION version so the redline shows exactly what the amendment changed.
export {
  reExtractContractClauses,
  type ReExtractResult,
} from "./src/internal/reextract";

// AI change-narrative on a version redline (Phase 3b) — the first live
// @aegis/ai call in Contracts, human-gated through the AgentDecision
// lifecycle. Generate writes a PENDING decision; approve/reject is the only
// path off PENDING and is chain-sealed.
export {
  generateChangeNarrative,
  resolveChangeNarrative,
  getChangeNarrative,
  // pure helpers (unit-tested)
  summarizeDiff,
  assessRisk,
  deterministicNarrative,
  buildNarrativePrompt,
  type ChangeNarrativeDTO,
  type NarrativeRisk,
  type NarrativeStatus,
  type DiffSummary,
} from "./src/internal/narrative";

// Counterparty contacts (Phase 5a) — create the COUNTERPARTY_CONTACT Person
// the review round-trip invites.
export {
  createCounterpartyContact,
  type CounterpartyContactDTO,
  type CreateCounterpartyContactInput,
} from "./src/internal/contacts";

export {
  mintContractReviewToken,
  resolveContractReviewToken,
  recordReviewConsent,
  submitReviewResponse,
  submitReviewComment,
  listReviewComments,
  revokeContractReviewToken,
  getContractReviewActivity,
  // pure helpers (also unit-tested)
  decisionToAction,
  isFinalDecision,
  tokenUsable,
  hashToken,
  generateRawToken,
  reviewUrl,
  type ReviewDecision,
  type MintedReviewToken,
  type ReviewTokenContext,
  type ReviewActivity,
  type ReviewActivityEvent,
} from "./src/internal/review-token";
