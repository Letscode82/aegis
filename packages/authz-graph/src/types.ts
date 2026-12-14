/**
 * Core ReBAC types — a small subset of the Zanzibar model, enough for Secure
 * Projects / data rooms. A relation is defined by a *rewrite* that computes the
 * set of subjects holding that relation on an object. We support the three
 * operators the data-room model needs — direct tuples (`this`), same-object
 * union (`computedUserset`), and parent inheritance (`tupleToUserset`) — plus
 * `union`. Intersection / exclusion are intentionally omitted until a model
 * needs them (they are the risky part to get right; add when required).
 */

/** A subject is a user, or a *userset* (e.g. group:eng#member) when `relation`
 *  is set — "every subject that has `relation` on this object". */
export interface SubjectRef {
  type: string;
  id: string;
  /** Present → this is a userset (an indirect group of subjects). */
  relation?: string;
}

export interface ObjectRef {
  type: string;
  id: string;
}

/** One stored relationship: `object#relation@subject`. */
export interface RelationTuple {
  objectType: string;
  objectId: string;
  relation: string;
  subjectType: string;
  subjectId: string;
  /** Non-null → the subject is a userset (group:eng#member). */
  subjectRelation: string | null;
}

export type Rewrite =
  /** The relation's own directly-written tuples. */
  | { kind: "this" }
  /** Union in every subject that has `relation` on the SAME object. */
  | { kind: "computedUserset"; relation: string }
  /** Inherit: follow `tupleset` tuples to parent objects of `targetType`, and
   *  union in every subject that has `computedUserset` on each parent. */
  | { kind: "tupleToUserset"; tupleset: string; targetType: string; computedUserset: string }
  | { kind: "union"; children: Rewrite[] };

/** type → relation → rewrite. */
export type Model = Record<string, Record<string, Rewrite>>;

/** Read side a resolver needs. Implementations: in-memory (tests) + Postgres. */
export interface TupleReader {
  /** Subjects directly tupled to (objectType, objectId, relation). */
  forwardSubjects(objectType: string, objectId: string, relation: string): Promise<SubjectRef[]>;
  /** Object ids of `objectType` directly tupled to a plain-user subject. */
  reverseObjects(objectType: string, relation: string, subject: ObjectRef): Promise<string[]>;
  /** Tuples for (objectType, relation) whose subject is a userset (a group
   *  grant), so reverse resolution can expand group membership. */
  usersetGrants(objectType: string, relation: string): Promise<RelationTuple[]>;
  /** Object ids of `objectType` whose `tupleset` tuple points at one of
   *  `parentIds` (of `parentType`) — the children of accessible parents. */
  childrenByTupleset(objectType: string, tupleset: string, parentType: string, parentIds: string[]): Promise<string[]>;
}
