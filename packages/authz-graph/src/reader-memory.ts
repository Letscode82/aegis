/**
 * In-memory TupleReader — the reference implementation. Used by the unit tests
 * (so the resolver algorithm is tested with zero DB) and handy for seeding a
 * model in a script. Production uses the Postgres-backed store.
 */
import type { ObjectRef, RelationTuple, SubjectRef, TupleReader } from "./types";

export class InMemoryTupleReader implements TupleReader {
  private tuples: RelationTuple[] = [];

  constructor(tuples: RelationTuple[] = []) {
    this.tuples = [...tuples];
  }

  add(t: RelationTuple): void {
    this.tuples.push(t);
  }

  async forwardSubjects(objectType: string, objectId: string, relation: string): Promise<SubjectRef[]> {
    return this.tuples
      .filter((t) => t.objectType === objectType && t.objectId === objectId && t.relation === relation)
      .map((t) => ({ type: t.subjectType, id: t.subjectId, relation: t.subjectRelation ?? undefined }));
  }

  async reverseObjects(objectType: string, relation: string, subject: ObjectRef): Promise<string[]> {
    return this.tuples
      .filter((t) => t.objectType === objectType && t.relation === relation && t.subjectRelation == null && t.subjectType === subject.type && t.subjectId === subject.id)
      .map((t) => t.objectId);
  }

  async usersetGrants(objectType: string, relation: string): Promise<RelationTuple[]> {
    return this.tuples.filter((t) => t.objectType === objectType && t.relation === relation && t.subjectRelation != null);
  }

  async childrenByTupleset(objectType: string, tupleset: string, parentType: string, parentIds: string[]): Promise<string[]> {
    const set = new Set(parentIds);
    return this.tuples
      .filter((t) => t.objectType === objectType && t.relation === tupleset && t.subjectType === parentType && set.has(t.subjectId))
      .map((t) => t.objectId);
  }
}
