# @aegis/authz-graph — ReBAC permission graph (SP1a)

Relationship-based access control for **Secure Projects / M&A data rooms**. A
Zanzibar-style permission graph: store `object#relation@subject` tuples, then
ask two questions —

- **`check`** — *may this user view this document?* (forward)
- **`listObjects`** — *which documents may this user view?* (reverse) — the
  **pre-retrieval allow-list** that security-trims AI retrieval (SP1b).

## Why this exists

AEGIS's base auth (`@aegis/auth`) is **RBAC** — role → `Permission`, org-scoped.
A data room needs **ReBAC**: per-document, relationship-driven access with
groups and folder/project inheritance, and it must be queryable *in reverse* so
AI retrieval only ever sees docs the user is authorized for. That's this
package.

## The model (`DATA_ROOM_MODEL`)

```
group     member: users or nested groups
project   owner ⊂ member ;  reviewer ;  can_view = member ∪ reviewer
folder    parent → project ;  can_view = own-grants ∪ parent.can_view
document  owner, viewer (explicit) ;  parentFolder|parentProject ;
          can_view = owner ∪ viewer ∪ parentFolder.can_view ∪ parentProject.can_view
          can_edit = owner ∪ parentProject.owner
```

Operators are the Zanzibar core minus intersection/exclusion: `this`,
`computedUserset` (same-object union), `tupleToUserset` (parent inheritance),
`union`. Add the other two when a model needs them.

## Usage

```ts
import { canAccessDocument, listAccessibleDocuments, grant, projectRoleTuple, documentParentTuple } from "@aegis/authz-graph";

// grant: add alice to the deal room, put a doc in it
await grant(orgId, [
  projectRoleTuple("proj1", "member", { userId: "alice" }),
  documentParentTuple("docA", { projectId: "proj1" }),
]);

await canAccessDocument(orgId, "alice", "docA");      // → true
await listAccessibleDocuments(orgId, "alice");        // → ["docA", ...]  (pre-retrieval allow-list)
```

## Engine & swap path

In-process resolver over a Postgres `RelationTuple` table (via `@aegis/db`), so
it deploys on the current Vercel + Neon stack with **zero new infra**. The
`TupleReader` interface + the declarative `Model` are engine-agnostic: a later
move to **OpenFGA** or **SpiceDB** is a new `TupleReader` + model translation
behind this same seam, with no call-site changes.

`listObjects` runs an O(reachable-parents) reverse expansion and memoizes within
a call — fine for data-room sizes. If a room grows to very large document
counts, that's the trigger to delegate to a dedicated engine.

## Tests

`pnpm --filter @aegis/authz-graph test` — the resolver is unit-tested against an
in-memory tuple set (no DB), covering direct/role/group/nested-group/folder
inheritance for both `check` and `listObjects`, and that the two agree.
