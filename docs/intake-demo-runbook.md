# Intake demo runbook — the single legal front door

A click-by-click script for demoing the AEGIS intake spine: **one request →
triaged → AI delivers the work product → human signs off**, with completeness
enforced the whole way.

## 0. One-time: activate the structured forms (production)

The typed request forms are inert until the production (Neon) database carries
the request-type rows. Run the idempotent seed **once**:

```bash
DATABASE_URL="<neon-prod-url>" \
SEED_ADMIN_EMAIL="<the admin's real Auth0 email>" \
SEED_ADMIN_NAME="<the admin's real display name>" \
  pnpm --filter @aegis/db run db:seed
```

Re-running only updates field sets — it never duplicates rows or disturbs
tickets. See [`intake-request-types.md`](./intake-request-types.md) for the full
field spec.

## 1. The happy path — AI drafts an NDA

1. **New Request → NDA Request.** The structured fields appear (counterparty,
   direction, purpose, jurisdiction, whose-paper, term).
2. Type into **Describe your request**: *"Mutual NDA with Acme Corp, 2-year
   term, Delaware law, to evaluate a partnership."*
3. Click **✨ Auto-fill from description** → counterparty, direction, and
   jurisdiction pre-fill. Confirm/correct, pick **Whose paper? → Our paper**,
   add a one-line purpose. Submit.
4. Go to **Triage Cockpit**, open the ticket, **dispatch** it onto the *NDA
   fast-track* ladder.
5. The ladder reaches **AI Template Review** → the agent drafts the NDA and the
   deliverable appears in the review panel. **Approve** → it advances to Legal
   Sign-off. (Nothing is sent; every step is chain-sealed and human-gated.)

## 2. The "ask for more info" loop (completeness)

1. **New Request → NDA Request** (or the command bar). Describe only: *"I need
   an NDA"* — no counterparty.
2. Dispatch it. The AI can't draft without the party, so it **parks the request
   and asks**: the Cockpit shows **"PARKED — AWAITING INFO"** with the question.
3. As the requester, open **My Requests** → the ticket shows a mini-form asking
   for the counterparty → fill it → submit.
4. The agent **auto-resumes** and the draft appears for approval. The round-trip
   is chain-sealed (`rfi_sent` → `rfi_answered`).

## 3. Progressive disclosure (conditional fields)

1. **New Request → Contract Review** (or Vendor Due Diligence).
2. Toggle **Involves personal data? → Yes** → a required **"What personal data
   is involved?"** field appears; submit stays blocked until it's filled.
   Toggle back to No → the field disappears and no longer blocks.

## 4. The third-party redline

1. **New Request → Contract Review**, **Whose paper? → Their paper**, attach the
   counterparty's draft (or paste it).
2. On approval the ticket spawns a contract and runs the **AI redline** → open
   the two-pane review workspace to walk the suggested changes with grounding.

## 5. Time & Motion (the GC view)

Intake window → **Time & Motion** tab:
- Cycle time, bottlenecks, **wait-vs-work** ("most of a request's life is
  queue time").
- **Workload** per assignee (capacity, not a speed ranking).
- **Department coaching scorecard** incl. a "needed-more-info" rate — export
  **CSV / JSON** for an offline coaching deck.

## Talking points
- **One brain**: the same request becomes a Matter / Contract via shared
  entities — no re-keying.
- **Conservative AI governance**: every AI action is a PENDING decision a human
  approves; every state change is chain-sealed in the audit ledger.
- **Completeness is the contract**: a request is a typed object with a schema,
  and that schema gates every handoff — nothing moves half-specified.
