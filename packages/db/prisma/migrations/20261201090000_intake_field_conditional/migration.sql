-- Conditional request-type fields (progressive disclosure on the intake form).
-- A field with a showWhen condition appears only when another field's value
-- matches; a hidden field is never required. Additive + nullable — every
-- existing field keeps showing unconditionally.

-- AddColumn
ALTER TABLE "IntakeRequestField" ADD COLUMN "showWhenJson" JSONB;
