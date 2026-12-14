import { describe, it, expect } from "vitest";
import { DATA_ROOM_MODEL, REL } from "../src/model";
import { check, listObjects } from "../src/evaluator";
import { InMemoryTupleReader } from "../src/reader-memory";
import type { RelationTuple } from "../src/types";

// Tuple builders
const t = (objectType: string, objectId: string, relation: string, subjectType: string, subjectId: string, subjectRelation: string | null = null): RelationTuple =>
  ({ objectType, objectId, relation, subjectType, subjectId, subjectRelation });
const userMember = (projectId: string, userId: string) => t("project", projectId, "member", "user", userId);
const userReviewer = (projectId: string, userId: string) => t("project", projectId, "reviewer", "user", userId);
const docInProject = (docId: string, projectId: string) => t("document", docId, "parentProject", "project", projectId);
const docInFolder = (docId: string, folderId: string) => t("document", docId, "parentFolder", "folder", folderId);
const folderInProject = (folderId: string, projectId: string) => t("folder", folderId, "parent", "project", projectId);

const canViewDoc = (reader: InMemoryTupleReader, userId: string, docId: string) =>
  check(DATA_ROOM_MODEL, reader, { type: "document", id: docId }, REL.canView, { type: "user", id: userId });
const docsFor = (reader: InMemoryTupleReader, userId: string) =>
  listObjects(DATA_ROOM_MODEL, reader, { type: "user", id: userId }, REL.canView, "document").then((s) => [...s].sort());

describe("data-room ReBAC — forward check", () => {
  it("a project member can view documents in the project", async () => {
    const r = new InMemoryTupleReader([userMember("proj1", "alice"), docInProject("docA", "proj1")]);
    expect(await canViewDoc(r, "alice", "docA")).toBe(true);
  });

  it("a reviewer can view; a non-member cannot", async () => {
    const r = new InMemoryTupleReader([userReviewer("proj1", "bob"), userMember("proj1", "alice"), docInProject("docA", "proj1")]);
    expect(await canViewDoc(r, "bob", "docA")).toBe(true);
    expect(await canViewDoc(r, "carol", "docA")).toBe(false);
  });

  it("an owner is also a member and can view", async () => {
    const r = new InMemoryTupleReader([t("project", "proj1", "owner", "user", "dana"), docInProject("docA", "proj1")]);
    expect(await canViewDoc(r, "dana", "docA")).toBe(true);
  });

  it("an explicit per-document viewer grant works without project membership", async () => {
    const r = new InMemoryTupleReader([t("document", "docX", "viewer", "user", "ext")]);
    expect(await canViewDoc(r, "ext", "docX")).toBe(true);
    expect(await canViewDoc(r, "nobody", "docX")).toBe(false);
  });

  it("inherits through a folder: doc → folder → project member", async () => {
    const r = new InMemoryTupleReader([userMember("proj1", "alice"), folderInProject("fold1", "proj1"), docInFolder("docF", "fold1")]);
    expect(await canViewDoc(r, "alice", "docF")).toBe(true);
    expect(await canViewDoc(r, "stranger", "docF")).toBe(false);
  });
});

describe("data-room ReBAC — groups", () => {
  it("a user in a group that is a project member can view", async () => {
    const r = new InMemoryTupleReader([
      t("project", "proj1", "member", "group", "deal-team", "member"), // group grant
      t("group", "deal-team", "member", "user", "alice"),
      docInProject("docA", "proj1"),
    ]);
    expect(await canViewDoc(r, "alice", "docA")).toBe(true);
    expect(await canViewDoc(r, "mallory", "docA")).toBe(false);
  });

  it("resolves nested groups", async () => {
    const r = new InMemoryTupleReader([
      t("project", "proj1", "member", "group", "all-counsel", "member"),
      t("group", "all-counsel", "member", "group", "ip-team", "member"), // nested group
      t("group", "ip-team", "member", "user", "ivan"),
      docInProject("docA", "proj1"),
    ]);
    expect(await canViewDoc(r, "ivan", "docA")).toBe(true);
  });
});

describe("data-room ReBAC — reverse listObjects (pre-retrieval allow-list)", () => {
  it("lists direct, folder-inherited, and explicitly-granted docs; excludes others", async () => {
    const r = new InMemoryTupleReader([
      userMember("proj1", "alice"),
      docInProject("docA", "proj1"),
      folderInProject("fold1", "proj1"),
      docInFolder("docB", "fold1"),
      t("document", "docC", "viewer", "user", "alice"), // explicit grant, different project
      // noise alice can't see:
      docInProject("docZ", "proj2"),
      userMember("proj2", "zoe"),
    ]);
    expect(await docsFor(r, "alice")).toEqual(["docA", "docB", "docC"]);
    expect(await docsFor(r, "zoe")).toEqual(["docZ"]);
    expect(await docsFor(r, "ghost")).toEqual([]);
  });

  it("listObjects includes group-granted docs", async () => {
    const r = new InMemoryTupleReader([
      t("project", "proj1", "member", "group", "deal-team", "member"),
      t("group", "deal-team", "member", "user", "alice"),
      docInProject("docA", "proj1"),
      docInProject("docB", "proj1"),
    ]);
    expect(await docsFor(r, "alice")).toEqual(["docA", "docB"]);
  });

  it("forward check and reverse listObjects agree", async () => {
    const r = new InMemoryTupleReader([
      userReviewer("proj1", "bob"),
      folderInProject("fold1", "proj1"),
      docInFolder("docB", "fold1"),
      docInProject("docA", "proj1"),
    ]);
    const list = await docsFor(r, "bob");
    for (const d of ["docA", "docB"]) expect(await canViewDoc(r, "bob", d)).toBe(list.includes(d));
    expect(list).toEqual(["docA", "docB"]);
  });
});
