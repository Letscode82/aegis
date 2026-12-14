-- G1: user-authored ONE Legal workflows.
CREATE TABLE "OneLegalWorkflow" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "triggerKeywords" TEXT[],
    "stepsJson" JSONB NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OneLegalWorkflow_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OneLegalWorkflow_organizationId_isActive_idx" ON "OneLegalWorkflow"("organizationId", "isActive");
CREATE INDEX "OneLegalWorkflow_organizationId_updatedAt_idx" ON "OneLegalWorkflow"("organizationId", "updatedAt");
