/**
 * The Secure Project / data-room authorization model.
 *
 *   group    — a set of users (members may themselves be groups → nesting)
 *   project  — the data room (one per M&A matter); owner / member / reviewer
 *   folder   — a section of a room; inherits viewers from its project
 *   document — a file; inherits viewers from its parent folder or project,
 *              and may carry its own direct grants + per-doc overrides
 *
 * Inheritance is expressed with tupleToUserset (follow `parent` → check
 * `viewer`/`member` on the parent). `can_view` is the relation the retrieval
 * filter asks for: "which documents may this user see?".
 */
import type { Model } from "./types";

export const DATA_ROOM_MODEL: Model = {
  group: {
    // group members are direct users or nested groups (group:x#member)
    member: { kind: "this" },
  },
  project: {
    owner: { kind: "this" },
    reviewer: { kind: "this" },
    // a member is anyone directly added, or an owner
    member: {
      kind: "union",
      children: [{ kind: "this" }, { kind: "computedUserset", relation: "owner" }],
    },
    // anyone who may view the room: members + reviewers
    can_view: {
      kind: "union",
      children: [
        { kind: "computedUserset", relation: "member" },
        { kind: "computedUserset", relation: "reviewer" },
      ],
    },
  },
  folder: {
    // folder → project link
    parent: { kind: "this" },
    can_view: {
      kind: "union",
      children: [
        { kind: "this" }, // direct folder grants
        { kind: "tupleToUserset", tupleset: "parent", targetType: "project", computedUserset: "can_view" },
      ],
    },
  },
  document: {
    owner: { kind: "this" },
    // explicit per-document viewers (restrict/override for sensitive files)
    viewer: { kind: "this" },
    // document → folder or document → project link (one of the two is set)
    parentFolder: { kind: "this" },
    parentProject: { kind: "this" },
    can_view: {
      kind: "union",
      children: [
        { kind: "computedUserset", relation: "owner" },
        { kind: "computedUserset", relation: "viewer" },
        { kind: "tupleToUserset", tupleset: "parentFolder", targetType: "folder", computedUserset: "can_view" },
        { kind: "tupleToUserset", tupleset: "parentProject", targetType: "project", computedUserset: "can_view" },
      ],
    },
    can_edit: {
      kind: "union",
      children: [
        { kind: "computedUserset", relation: "owner" },
        { kind: "tupleToUserset", tupleset: "parentProject", targetType: "project", computedUserset: "owner" },
      ],
    },
  },
};

/** Relations the app asks for by name (avoid stringly-typed call-sites). */
export const REL = {
  canView: "can_view",
  canEdit: "can_edit",
  member: "member",
  owner: "owner",
  reviewer: "reviewer",
} as const;
