/**
 * @aegis/authz-graph — relationship-based access control (ReBAC).
 *
 * A Zanzibar-style permission graph for Secure Projects / M&A data rooms:
 * store `object#relation@subject` tuples, then ask `check` ("may this user see
 * this doc?") and `listObjects` ("which docs may this user see?"). The latter
 * is the pre-retrieval allow-list the search layer uses to security-trim AI
 * retrieval (SP1b).
 *
 * In-process + Postgres-backed today; the TupleReader interface + the model are
 * engine-agnostic, so a later swap to OpenFGA / SpiceDB is behind this seam.
 */
export type { SubjectRef, ObjectRef, RelationTuple, Rewrite, Model, TupleReader } from "./types";
export { DATA_ROOM_MODEL, REL } from "./model";
export { check, listObjects } from "./evaluator";
export { InMemoryTupleReader } from "./reader-memory";
export { PrismaTupleReader, writeTuples, deleteTuples, type TupleInput } from "./store";

import { DATA_ROOM_MODEL, REL } from "./model";
import { check, listObjects } from "./evaluator";
import { PrismaTupleReader, writeTuples, deleteTuples, type TupleInput } from "./store";

const USER = "user";
const DOC = "document";
const PROJECT = "project";

// ── Authorization queries (org-scoped) ───────────────────────────────

/** May this user view this document? The authoritative access check. */
export async function canAccessDocument(organizationId: string, userId: string, documentId: string): Promise<boolean> {
  return check(DATA_ROOM_MODEL, new PrismaTupleReader(organizationId), { type: DOC, id: documentId }, REL.canView, { type: USER, id: userId });
}

/** The set of document ids this user may view — the pre-retrieval allow-list. */
export async function listAccessibleDocuments(organizationId: string, userId: string): Promise<string[]> {
  const ids = await listObjects(DATA_ROOM_MODEL, new PrismaTupleReader(organizationId), { type: USER, id: userId }, REL.canView, DOC);
  return [...ids];
}

/** May this user view (enter) this data room / project? */
export async function canAccessProject(organizationId: string, userId: string, projectId: string): Promise<boolean> {
  return check(DATA_ROOM_MODEL, new PrismaTupleReader(organizationId), { type: PROJECT, id: projectId }, REL.canView, { type: USER, id: userId });
}

// ── Grant / revoke helpers (the data-room vocabulary) ────────────────
// Thin, typed wrappers over writeTuples so call-sites don't hand-build tuples.

const tupUserSubject = (id: string) => ({ subjectType: USER, subjectId: id });

/** Add a user (or group#member) to a project in a role. */
export function projectRoleTuple(projectId: string, role: "owner" | "member" | "reviewer", subject: { userId?: string; groupId?: string }): TupleInput {
  const base = { objectType: PROJECT, objectId: projectId, relation: role };
  return subject.groupId
    ? { ...base, subjectType: "group", subjectId: subject.groupId, subjectRelation: "member" }
    : { ...base, ...tupUserSubject(subject.userId!) };
}

/** Link a document into a project (or folder) so it inherits access. */
export function documentParentTuple(documentId: string, parent: { projectId?: string; folderId?: string }): TupleInput {
  return parent.folderId
    ? { objectType: DOC, objectId: documentId, relation: "parentFolder", subjectType: "folder", subjectId: parent.folderId }
    : { objectType: DOC, objectId: documentId, relation: "parentProject", subjectType: PROJECT, subjectId: parent.projectId! };
}

/** Grant one user an explicit per-document viewer (or owner) grant. */
export function documentGrantTuple(documentId: string, relation: "viewer" | "owner", userId: string): TupleInput {
  return { objectType: DOC, objectId: documentId, relation, ...tupUserSubject(userId) };
}

/** Add a user (or nested group) to a group. */
export function groupMemberTuple(groupId: string, subject: { userId?: string; groupId?: string }): TupleInput {
  return subject.groupId
    ? { objectType: "group", objectId: groupId, relation: "member", subjectType: "group", subjectId: subject.groupId, subjectRelation: "member" }
    : { objectType: "group", objectId: groupId, relation: "member", ...tupUserSubject(subject.userId!) };
}

export { writeTuples as grant, deleteTuples as revoke };
