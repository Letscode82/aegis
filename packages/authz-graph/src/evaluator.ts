/**
 * The resolver: forward `check` ("may this subject do X on this object?") and
 * reverse `listObjects` ("which objects may this subject do X on?") over a
 * declarative Model + a TupleReader. Both mirror the same rewrite operators, so
 * a relation and its reverse stay consistent. Cycle guards + a depth cap keep a
 * malformed model (or a cyclic group graph) from looping forever.
 */
import type { Model, ObjectRef, TupleReader } from "./types";

const MAX_DEPTH = 24;

function keyCheck(o: ObjectRef, rel: string, s: ObjectRef): string {
  return `${o.type}:${o.id}#${rel}@${s.type}:${s.id}`;
}

/** Does `subject` hold `relation` on `object`? */
export async function check(
  model: Model,
  reader: TupleReader,
  object: ObjectRef,
  relation: string,
  subject: ObjectRef,
  visited: Set<string> = new Set(),
  depth = 0,
): Promise<boolean> {
  if (depth > MAX_DEPTH) return false;
  const rewrite = model[object.type]?.[relation];
  if (!rewrite) return false;
  const k = keyCheck(object, relation, subject);
  if (visited.has(k)) return false;
  visited.add(k);

  switch (rewrite.kind) {
    case "this": {
      const subs = await reader.forwardSubjects(object.type, object.id, relation);
      for (const s of subs) {
        if (!s.relation) {
          if (s.type === subject.type && s.id === subject.id) return true;
        } else {
          // userset (e.g. group:eng#member) — recurse into the group
          if (await check(model, reader, { type: s.type, id: s.id }, s.relation, subject, visited, depth + 1)) return true;
        }
      }
      return false;
    }
    case "computedUserset":
      return check(model, reader, object, rewrite.relation, subject, visited, depth + 1);
    case "tupleToUserset": {
      const parents = await reader.forwardSubjects(object.type, object.id, rewrite.tupleset);
      for (const p of parents) {
        if (p.relation) continue; // tupleset points at concrete parent objects
        if (p.type !== rewrite.targetType) continue;
        if (await check(model, reader, { type: rewrite.targetType, id: p.id }, rewrite.computedUserset, subject, visited, depth + 1)) return true;
      }
      return false;
    }
    case "union": {
      for (const child of rewrite.children) {
        // each branch gets a fresh visited path so one branch's miss doesn't
        // poison another; the depth cap still bounds total work.
        if (await evalUnionBranch(model, reader, object, relation, subject, child, visited, depth)) return true;
      }
      return false;
    }
  }
}

// A union child is evaluated as if it were the relation's whole rewrite. We
// inline it by temporarily resolving the child operator against `object`.
async function evalUnionBranch(
  model: Model,
  reader: TupleReader,
  object: ObjectRef,
  relation: string,
  subject: ObjectRef,
  child: Model[string][string],
  visited: Set<string>,
  depth: number,
): Promise<boolean> {
  switch (child.kind) {
    case "this": {
      const subs = await reader.forwardSubjects(object.type, object.id, relation);
      for (const s of subs) {
        if (!s.relation) {
          if (s.type === subject.type && s.id === subject.id) return true;
        } else if (await check(model, reader, { type: s.type, id: s.id }, s.relation, subject, visited, depth + 1)) return true;
      }
      return false;
    }
    case "computedUserset":
      return check(model, reader, object, child.relation, subject, visited, depth + 1);
    case "tupleToUserset": {
      const parents = await reader.forwardSubjects(object.type, object.id, child.tupleset);
      for (const p of parents) {
        if (p.relation || p.type !== child.targetType) continue;
        if (await check(model, reader, { type: child.targetType, id: p.id }, child.computedUserset, subject, visited, depth + 1)) return true;
      }
      return false;
    }
    case "union": {
      for (const c of child.children) if (await evalUnionBranch(model, reader, object, relation, subject, c, visited, depth)) return true;
      return false;
    }
  }
}

/** Which object ids of `objectType` does `subject` hold `relation` on? This is
 *  the pre-retrieval allow-list the search filter consumes. Results are
 *  memoized per (type#relation@subject) within a call: the answer is
 *  context-independent, so sibling branches reuse it (and an in-progress key
 *  returns empty to break any cycle — a correctness-preserving cut, since a
 *  node can't grant access to itself through its own unresolved relation). */
export async function listObjects(
  model: Model,
  reader: TupleReader,
  subject: ObjectRef,
  relation: string,
  objectType: string,
  cache: Map<string, Set<string>> = new Map(),
  inProgress: Set<string> = new Set(),
  depth = 0,
): Promise<Set<string>> {
  if (depth > MAX_DEPTH) return new Set();
  const rewrite = model[objectType]?.[relation];
  if (!rewrite) return new Set();
  const key = `${objectType}#${relation}@${subject.type}:${subject.id}`;
  const cached = cache.get(key);
  if (cached) return cached;
  if (inProgress.has(key)) return new Set();
  inProgress.add(key);
  const out = new Set<string>();
  await evalReverse(model, reader, subject, relation, objectType, rewrite, out, cache, inProgress, depth);
  inProgress.delete(key);
  cache.set(key, out);
  return out;
}

async function evalReverse(
  model: Model,
  reader: TupleReader,
  subject: ObjectRef,
  relation: string,
  objectType: string,
  rewrite: Model[string][string],
  out: Set<string>,
  cache: Map<string, Set<string>>,
  inProgress: Set<string>,
  depth: number,
): Promise<void> {
  switch (rewrite.kind) {
    case "this": {
      for (const id of await reader.reverseObjects(objectType, relation, subject)) out.add(id);
      // group grants: a tuple (objectType, relation) → group:G#member; include
      // the object when the subject is (transitively) in that group.
      const grants = await reader.usersetGrants(objectType, relation);
      for (const g of grants) {
        if (!g.subjectRelation) continue;
        if (await check(model, reader, { type: g.subjectType, id: g.subjectId }, g.subjectRelation, subject)) out.add(g.objectId);
      }
      return;
    }
    case "computedUserset": {
      for (const id of await listObjects(model, reader, subject, rewrite.relation, objectType, cache, inProgress, depth + 1)) out.add(id);
      return;
    }
    case "tupleToUserset": {
      const parentIds = [...(await listObjects(model, reader, subject, rewrite.computedUserset, rewrite.targetType, cache, inProgress, depth + 1))];
      if (parentIds.length === 0) return;
      for (const id of await reader.childrenByTupleset(objectType, rewrite.tupleset, rewrite.targetType, parentIds)) out.add(id);
      return;
    }
    case "union": {
      for (const child of rewrite.children) await evalReverse(model, reader, subject, relation, objectType, child, out, cache, inProgress, depth);
      return;
    }
  }
}
