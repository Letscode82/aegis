-- O3: group Recent by workflow run id.
ALTER TABLE "LegalTask" ADD COLUMN "workflowRunId" TEXT;
CREATE INDEX "LegalTask_sessionId_workflowRunId_idx" ON "LegalTask"("sessionId", "workflowRunId");
