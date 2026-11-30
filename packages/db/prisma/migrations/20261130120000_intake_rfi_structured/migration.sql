-- Structured completeness RFI (intake stage-one gate round-trip).
-- Extends IntakeRfi so a Request-For-Information can carry a structured
-- field request (the missing required inputs) and a structured answer that
-- merges back into IntakeTicket.requestFieldValuesJson, and so the ledger can
-- tell who raised it (reviewer / AI agent / completeness gate). All additive
-- and nullable (askedByType defaults 'USER') — every pre-existing free-text
-- RFI keeps working with no backfill.

-- AddColumn
ALTER TABLE "IntakeRfi" ADD COLUMN "askedByType" TEXT NOT NULL DEFAULT 'USER';
ALTER TABLE "IntakeRfi" ADD COLUMN "requestedFieldsJson" JSONB;
ALTER TABLE "IntakeRfi" ADD COLUMN "answerValuesJson" JSONB;
