# Intake request types — seeded field sets (demo)

This is the structured-form contract for the New Request screen. Each **Fast
Path** tile whose name matches a seeded `IntakeRequestType` renders that type's
fields; **required** fields block submit (client-side) **and** are re-checked by
the server-side completeness gate before the request advances to an agent or a
reviewer.

Seeded by `packages/db/prisma/seed.ts` → `REQUEST_TYPE_SEED`. Admin can edit
these live at **Workflows → Request types** (no code). The required/optional
split below is a **sensible default — tune it to taste.**

> Field keys are deliberately aligned with the deterministic `clarify`
> extractors (`counterpartyName`, `jurisdiction`, `direction`, `requestType`,
> `dataSubjectName`) so (a) the completeness gate can credit a value stated in
> prose, and (b) the AI extract-and-confirm pre-fill resolves them.

## NDA Request  (`nda-request`)
| Field | Key | Kind | Required |
|---|---|---|---|
| Counterparty (full legal name) | `counterpartyName` | text | ✅ |
| Direction | `direction` | select (Mutual / One-way we disclose / One-way they disclose) | ✅ |
| Purpose — what will be shared | `purpose` | textarea | ✅ |
| Governing-law jurisdiction | `jurisdiction` | select | ✅ |
| Whose paper? | `paperSide` | select (our-paper / their-paper) | ✅ |
| Term (months) | `termMonths` | number | — |
| Target effective date | `effectiveDate` | date | — |

`paperSide` drives the spawn: **our-paper → AI drafts from template**;
**their-paper → AI redlines theirs**.

## Contract Review  (`contract-review`)
| Field | Key | Kind | Required |
|---|---|---|---|
| Counterparty | `counterpartyName` | text | ✅ |
| Contract type | `contractKind` | select (MSA / SOW / License / DPA / Reseller / Other) | ✅ |
| What is this contract for? | `purpose` | textarea | ✅ |
| Governing-law jurisdiction | `jurisdiction` | select | ✅ |
| Whose paper? | `paperSide` | select | ✅ |
| Estimated value (USD) | `contractValue` | number | — |
| Involves personal data? | `involvesPersonalData` | boolean | — |

## Vendor Due Diligence  (`vendor-due-diligence`)
| Field | Key | Kind | Required |
|---|---|---|---|
| Vendor | `counterpartyName` | text | ✅ |
| What will the vendor provide? | `service` | textarea | ✅ |
| Annual spend | `spendBand` | select (<50k / 50k-250k / 250k-1m / >1m) | ✅ |
| Will they process personal data? | `involvesPersonalData` | boolean | — |
| Jurisdiction | `jurisdiction` | select | — |

## Privacy Question  (`privacy-question`)
| Field | Key | Kind | Required |
|---|---|---|---|
| Kind of privacy request | `requestType` | select (Access / Erasure / Rectification / Portability / Objection / General) | ✅ |
| Data subject (if specific) | `dataSubjectName` | text | — |
| Applicable regime | `regime` | select (GDPR / UK-GDPR / CCPA / Other) | — |
| Describe the request | `purpose` | textarea | ✅ |
| Jurisdiction | `jurisdiction` | select | — |

## IP Question  (`ip-question`)
| Field | Key | Kind | Required |
|---|---|---|---|
| Kind of IP | `ipType` | select (Trademark / Patent / Copyright / Trade secret / Other) | ✅ |
| Mark / title / subject | `subject` | text | ✅ |
| What do you need? | `purpose` | textarea | ✅ |
| Jurisdiction(s) | `jurisdiction` | select | — |

## How completeness is enforced
1. **Client** — the New Request form hides submit until every required field for
   the selected type is filled (`missingRequiredFields`).
2. **Server (typed tickets)** — the completeness gate parks a request-type
   ticket that is missing **any** required field (e.g. one arriving by email),
   opens a structured RFI for the gaps, and auto-resumes when answered.
3. **Server (free-text tickets with no type)** — parks only when the **one
   critical fact** (counterparty / party / data subject) is missing; everything
   else the agent drafts with defaults and flags for the reviewer.

## To activate on production
The structured forms are inert until the production (Neon) database carries
these rows. Run the seed once against prod:

```bash
DATABASE_URL="<neon-prod-url>" SEED_ADMIN_EMAIL="<admin email>" \
  SEED_ADMIN_NAME="<admin name>" pnpm --filter @aegis/db run db:seed
```

The seed is idempotent (upsert by `(organizationId, key)`), so re-running only
updates the field sets — it never duplicates rows or disturbs existing tickets.
