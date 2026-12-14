/**
 * Postgres-backed TupleReader + tuple writes, via @aegis/db (all data access
 * goes through the shared client). Every read is scoped to one organization.
 * The interface uses `subjectRelation: undefined` for a plain subject; the DB
 * stores "" for the same, so the unique index dedupes cleanly (Postgres treats
 * NULLs as distinct — "" does not).
 */
import { prisma } from "@aegis/db";
import type { ObjectRef, RelationTuple, SubjectRef, TupleReader } from "./types";

/** A tuple to write / delete — `subjectRelation` omitted for a plain subject. */
export interface TupleInput {
  objectType: string;
  objectId: string;
  relation: string;
  subjectType: string;
  subjectId: string;
  subjectRelation?: string | null;
}

export class PrismaTupleReader implements TupleReader {
  constructor(private readonly organizationId: string) {}

  async forwardSubjects(objectType: string, objectId: string, relation: string): Promise<SubjectRef[]> {
    const rows = await prisma.relationTuple.findMany({
      where: { organizationId: this.organizationId, objectType, objectId, relation },
      select: { subjectType: true, subjectId: true, subjectRelation: true },
    });
    return rows.map((r) => ({ type: r.subjectType, id: r.subjectId, relation: r.subjectRelation || undefined }));
  }

  async reverseObjects(objectType: string, relation: string, subject: ObjectRef): Promise<string[]> {
    const rows = await prisma.relationTuple.findMany({
      where: { organizationId: this.organizationId, objectType, relation, subjectType: subject.type, subjectId: subject.id, subjectRelation: "" },
      select: { objectId: true },
    });
    return rows.map((r) => r.objectId);
  }

  async usersetGrants(objectType: string, relation: string): Promise<RelationTuple[]> {
    const rows = await prisma.relationTuple.findMany({
      where: { organizationId: this.organizationId, objectType, relation, NOT: { subjectRelation: "" } },
      select: { objectType: true, objectId: true, relation: true, subjectType: true, subjectId: true, subjectRelation: true },
    });
    return rows.map((r) => ({ ...r, subjectRelation: r.subjectRelation || null }));
  }

  async childrenByTupleset(objectType: string, tupleset: string, parentType: string, parentIds: string[]): Promise<string[]> {
    if (parentIds.length === 0) return [];
    const rows = await prisma.relationTuple.findMany({
      where: { organizationId: this.organizationId, objectType, relation: tupleset, subjectType: parentType, subjectId: { in: parentIds } },
      select: { objectId: true },
    });
    return rows.map((r) => r.objectId);
  }
}

/** Write tuples (idempotent — duplicates are skipped). */
export async function writeTuples(organizationId: string, tuples: TupleInput[], createdById?: string | null): Promise<number> {
  if (tuples.length === 0) return 0;
  const res = await prisma.relationTuple.createMany({
    data: tuples.map((t) => ({
      organizationId,
      objectType: t.objectType,
      objectId: t.objectId,
      relation: t.relation,
      subjectType: t.subjectType,
      subjectId: t.subjectId,
      subjectRelation: t.subjectRelation ?? "",
      createdById: createdById ?? null,
    })),
    skipDuplicates: true,
  });
  return res.count;
}

/** Remove tuples. Matches on the full tuple identity. */
export async function deleteTuples(organizationId: string, tuples: TupleInput[]): Promise<number> {
  let n = 0;
  for (const t of tuples) {
    const res = await prisma.relationTuple.deleteMany({
      where: {
        organizationId,
        objectType: t.objectType,
        objectId: t.objectId,
        relation: t.relation,
        subjectType: t.subjectType,
        subjectId: t.subjectId,
        subjectRelation: t.subjectRelation ?? "",
      },
    });
    n += res.count;
  }
  return n;
}
