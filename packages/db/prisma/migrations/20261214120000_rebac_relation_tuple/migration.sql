-- SP1a: ReBAC relation-tuple store (Zanzibar-style permission graph).
CREATE TABLE "RelationTuple" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "objectType" TEXT NOT NULL,
    "objectId" TEXT NOT NULL,
    "relation" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "subjectRelation" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "RelationTuple_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RelationTuple_organizationId_objectType_objectId_relation_su_key" ON "RelationTuple"("organizationId", "objectType", "objectId", "relation", "subjectType", "subjectId", "subjectRelation");
CREATE INDEX "RelationTuple_organizationId_objectType_objectId_relation_idx" ON "RelationTuple"("organizationId", "objectType", "objectId", "relation");
CREATE INDEX "RelationTuple_organizationId_objectType_relation_subjectType_idx" ON "RelationTuple"("organizationId", "objectType", "relation", "subjectType", "subjectId");
CREATE INDEX "RelationTuple_organizationId_objectType_relation_idx" ON "RelationTuple"("organizationId", "objectType", "relation");
